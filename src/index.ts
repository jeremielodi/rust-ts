#!/usr/bin/env node
// rust-ts CLI. `rust-ts app.ts` writes app.rs next to the source file.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { compileProject } from "./compiler.js";
import { CompileError, formatError } from "./diagnostics.js";
import { parse } from "./parser.js";
import { runTests } from "./testRunner.js";

const USAGE = `Usage: rust-ts <file.ts> [-o output.rs] [--ast]
        rust-ts build <file.ts> [-o executable] [--native]
        rust-ts run <file.ts> [-o executable] [--native] [-- arguments...]
        rust-ts verify <file.ts>
        rust-ts test [file.ts | directory] [-- filter or rust test options...]

Options:
  -o <file>     path of the Rust file or of the executable, depending on the command
  --native      optimize the binary for this machine's processor
  --ast         print the syntax tree (AST) as JSON instead of generating Rust

verify proves the contracts (requires/ensures) of pure int/bool functions,
and the absence of division by zero and overflow (Z3 solver).`;

function fail(message: string, hint?: string): never {
  console.error(`error: ${message}`);
  if (hint) console.error(`  = help: ${hint}`);
  process.exit(1);
}

/** Readable JSON for the AST, without positions (`pos`). */
export function astToJson(ast: unknown): string {
  return JSON.stringify(ast, (key, value) => (key === "pos" ? undefined : value), 2);
}

function invoke(command: string, args: string[], hint?: string): number {
  const child = spawnSync(command, args, { stdio: "inherit" });
  if (child.error) fail(`cannot start ${command}: ${child.error.message}`, hint);
  if (child.signal) fail(`${command} interrupted by ${child.signal}`);
  return child.status ?? 1;
}

function sameFile(a: string, b: string): boolean {
  if (a === b) return true;
  if (!existsSync(a) || !existsSync(b)) return false;
  const x = statSync(a, { bigint: true });
  const y = statSync(b, { bigint: true });
  return x.dev === y.dev && x.ino === y.ino;
}

function build(rs: string, exe: string, native: boolean): void {
  const flags = ["opt-level=3", "codegen-units=1", "lto=fat", "panic=abort"];
  if (native) flags.push("target-cpu=native");
  // An explicit crate name also accepts input paths containing spaces and dots.
  const args = [rs, "--crate-name", "rust_ts_app", ...flags.flatMap(flag => ["-C", flag]), "-o", exe];
  const code = invoke("rustc", args, "install Rust and check that rustc is in the PATH");
  if (code !== 0) fail(`rustc failed on the generated file: ${rs}`);
}

export function main(argv: string[]): void {
  const args = argv.slice(2);
  const separator = args.indexOf("--");
  const programArgs = separator < 0 ? [] : args.splice(separator).slice(1);
  if (args.length === 0 || args.includes("-h") || args.includes("--help")) {
    console.log(USAGE);
    return;
  }

  const command = ["build", "run", "verify", "test"].includes(args[0]!) ? args.shift() : "emit";
  let input: string | undefined;
  let output: string | undefined;
  let native = false;
  let showAst = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--ast") showAst = true;
    else if (arg === "--native") native = true;
    else if (arg === "-o") {
      if (output) fail("option -o given twice");
      output = args[++i];
      if (!output || output.startsWith("-")) fail("`-o` expects a file path", "rust-ts app.ts -o app.rs");
    } else if (arg.startsWith("-")) fail(`unknown option: ${arg}`, "rust-ts --help");
    else if (input) fail(`unexpected argument: ${arg}`, "rust-ts run app.ts -- arguments");
    else input = arg;
  }
  if (command === "test") {
    if (native || output || showAst) fail("test accepts a file or directory and test arguments after --");
    try {
      process.exitCode = runTests(input ?? ".", programArgs);
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    }
    return;
  }
  if (separator >= 0 && command !== "run") fail("arguments after -- are only for run and test");
  if (native && command === "emit") fail("--native requires build or run");
  if (command === "verify" && (native || output || showAst)) fail("verify only takes the source file", "rust-ts verify app.ts");
  if (showAst && (command !== "emit" || output)) fail("--ast is used alone with the source file");
  if (!input) fail("no input file", "rust-ts <file.ts>");

  const path = resolve(input);
  if (!existsSync(path)) fail(`file not found: ${input}`, "check the path of the .ts file");
  if (!path.endsWith(".ts")) fail(`unsupported extension: ${input}`, "rust-ts compiles .ts files");

  let source = "";
  try {
    source = readFileSync(path, "utf8");
    if (showAst) {
      console.log(astToJson(parse(source, input)));
      return;
    }
    const { rust, files } = compileProject(source, path);
    if (command === "verify") {
      if (files.length > 1) fail("verify does not yet support multi-file programs");
      void verify(source, input);
      return;
    }
    const rs = command === "emit" && output ? resolve(output) : path.replace(/\.ts$/, ".rs");
    if (files.some(file => sameFile(file, rs))) fail("the output would overwrite the source file");
    if (command === "emit") {
      writeFileSync(rs, rust);
      console.log(`rust-ts: ${input} → ${output ?? input.replace(/\.ts$/, ".rs")}`);
      return;
    }
    const target = output ? resolve(output) : path.slice(0, -3);
    const exe = process.platform === "win32" && !/\.exe$/i.test(target) ? target + ".exe" : target;
    if (files.some(file => sameFile(file, exe)) || sameFile(rs, exe)) fail("the executable would overwrite a source file");
    writeFileSync(rs, rust);
    build(rs, exe, native);
    if (command === "run") process.exitCode = invoke(exe, programArgs);
    else console.log(`rust-ts: ${input} → ${exe}`);
  } catch (e) {
    if (e instanceof CompileError) {
      console.error(formatError(e, e.location?.source ?? source, e.location?.file ?? input));
      process.exit(1);
    }
    if (e instanceof Error && "code" in e) fail(e.message);
    throw e;
  }
}

/** Exit code 0 only if every obligation is proved: unsupported code and timeouts fail. */
async function verify(source: string, file: string): Promise<void> {
  const { verifyProgram, shutdownVerifier } = await import("./verify/verifier.js");
  const { formatReport, summarize } = await import("./verify/report.js");
  try {
    const result = await verifyProgram(parse(source, file));
    console.log(formatReport(result, source, file));
    process.exitCode = summarize(result).success ? 0 : 1;
  } catch (e) {
    if (e instanceof CompileError) {
      console.error(formatError(e, source, file));
      process.exitCode = 1;
    } else throw e;
  } finally {
    await shutdownVerifier();
  }
}

main(process.argv);
