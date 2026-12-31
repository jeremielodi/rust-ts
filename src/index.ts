#!/usr/bin/env node
// rust-ts CLI. `rust-ts app.ts` writes app.rs next to the source file.

import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { compileProject } from "./compiler.js";
import { allocationSites } from "./allocations.js";
import { cDeclarations } from "./cHeaders.js";
import { CompileError, formatError } from "./diagnostics.js";
import { parse } from "./parser.js";
import { runTests } from "./testRunner.js";
import { buildCache, withCargoTarget } from "./buildCache.js";
import { needsUnwind, writeCargoProject, type Features } from "./cargo.js";
import { foreignFile, overwriteMessage } from "./outputFiles.js";
import type { RuntimeFile } from "./runtimeModules.js";
import { wasmBindings } from "./wasm.js";
import { compileFolder } from "./folders.js";

const USAGE = `Usage: rust-ts <file.ts> [-o output.rs | --ast | --typed-ast]
        rust-ts [build | run] <folder> [-o rust-folder] [--native] [--dev]
        rust-ts build <file.ts> --wasm [-o module.wasm] [--dev]
        rust-ts build <file.ts> --target thumbv7em-none-eabi|riscv32imac-unknown-none-elf [-o firmware.elf]
        rust-ts bindgen <header.h> [-o declarations.ts]
        rust-ts build <file.ts> [--cdylib | --staticlib] [-o library] [--dev]
        rust-ts build <file.ts> [-o executable] [--native] [--dev]
        rust-ts cargo <file.ts> [-o directory]
        rust-ts run <file.ts> [-o executable] [--native] [--dev] [-- arguments...]
        rust-ts verify <file.ts>
        rust-ts test [file.ts | directory] [-- filter or rust test options...]

Options:
  -o <path>     output Rust file, executable, Cargo project directory, or Rust folder of a folder
  --native      optimize the binary for this machine's processor
  --dev         compile without optimization, with debug assertions and overflow checks
  --ast         print the syntax tree (AST) as JSON instead of generating Rust
  --allocations list potential allocation sites in generated Rust as JSON
  --typed-ast   print the entry AST with resolved function calls, types and passing modes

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

/** Stops before writing anything when one of the outputs was written by hand. */
function protect(...paths: string[]): void {
  const foreign = foreignFile(paths);
  if (foreign) fail(overwriteMessage(foreign), "rename it, or move it to another folder");
}

const runtimePaths = (rs: string, runtime: RuntimeFile[]): string[] => runtime.map(f => join(dirname(rs), ...f.path.split("/")));

/** The runtime modules, in rust_ts/ next to the generated program. */
function writeRuntime(rs: string, runtime: RuntimeFile[]): void {
  for (const f of runtime) {
    const path = join(dirname(rs), ...f.path.split("/"));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, f.code);
  }
}

function build(rs: string, exe: string, rust: string, native: boolean, dev: boolean, features: Features, runtime: RuntimeFile[], library?: "cdylib" | "staticlib"): void {
  const flags = dev ? ["opt-level=0", "debug-assertions=yes", "overflow-checks=yes"]
    : ["opt-level=3", "codegen-units=1", "lto=fat", needsUnwind(rust, runtime) ? "panic=unwind" : "panic=abort"];
  if (native) flags.push("target-cpu=native");
  // An explicit crate name also accepts input paths containing spaces and dots.
  const args = [rs, "--edition=2021", "--crate-name", "rust_ts_app", ...flags.flatMap(flag => ["-C", flag]), "-o", exe];
  if (library) args.push("--crate-type=" + library);
  if (features.size) {
    const dir = mkdtempSync(join(tmpdir(), "rust-ts-async-"));
    let result;
    try {
      writeCargoProject(dir, rust, features, runtime);
      result = withCargoTarget(target => {
        // Every project is a workspace root holding src/main.rs: Cargo sees one package and
        // compares times. A program written before the last build must still be compiled.
        const now = new Date();
        utimesSync(join(dir, "src", "main.rs"), now, now);
        const command = ["rustc", "--quiet", "--target-dir", target];
        if (!dev) command.push("--release");
        if (native) command.push("--", "-C", "target-cpu=native");
        const built = spawnSync("cargo", command, { cwd: dir, stdio: "inherit" });
        if (built.status === 0)
          copyFileSync(join(target, dev ? "debug" : "release", "rust_ts_app" + (process.platform === "win32" ? ".exe" : "")), exe);
        return built;
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    if (result.error || result.status !== 0) fail(result.error?.message ?? "Cargo build failed", "check Cargo and the Rust dependencies");
    return;
  }
  const cache = library ? undefined : buildCache([rust, ...runtime.map(f => f.path + "\n" + f.code)].join("\n"), exe, args, native);
  if (cache?.hit) return;
  const code = invoke("rustc", args, "install Rust and check that rustc is in the PATH");
  if (code !== 0) fail(`rustc failed on the generated file: ${rs}`);
  cache?.save();
}

export function main(argv: string[]): void {
  const args = argv.slice(2);
  const separator = args.indexOf("--");
  const programArgs = separator < 0 ? [] : args.splice(separator).slice(1);
  if (args.length === 0 || args.includes("-h") || args.includes("--help")) {
    console.log(USAGE);
    return;
  }

  if (args[0] === "bindgen") {
    const header = args[1];
    if (!header?.endsWith(".h") || !(args.length === 2 || (args.length === 4 && args[2] === "-o" && args[3]?.endsWith(".ts"))))
      fail("expected rust-ts bindgen <header.h> [-o declarations.ts]");
    try {
      const declarations = cDeclarations(readFileSync(header, "utf8"));
      compileProject(declarations);
      if (args[3]) writeFileSync(args[3], declarations, { flag: "wx" });
      else process.stdout.write(declarations);
    } catch (err) { fail(err instanceof Error ? err.message : String(err)); }
    return;
  }
  const command = ["build", "run", "cargo", "verify", "test"].includes(args[0]!) ? args.shift() : "emit";
  let input: string | undefined;
  let output: string | undefined;
  let wasm = false;
  let embeddedTarget: string | undefined;
  let library: "cdylib" | "staticlib" | undefined;
  let native = false;
  let dev = false;
  let showAst: "--ast" | "--typed-ast" | "--allocations" | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--ast" || arg === "--typed-ast" || arg === "--allocations") {
      if (showAst) fail("choose one AST output mode");
      showAst = arg;
    }
    else if (arg === "--wasm") wasm = true;
    else if (arg === "--target") {
      if (embeddedTarget) fail("duplicate --target");
      embeddedTarget = args[++i];
      if (embeddedTarget !== "thumbv7em-none-eabi" && embeddedTarget !== "riscv32imac-unknown-none-elf")
        fail("--target expects thumbv7em-none-eabi or riscv32imac-unknown-none-elf");
    }
    else if (arg === "--cdylib" || arg === "--staticlib") {
      if (library) fail("choose one C library output");
      library = arg === "--cdylib" ? "cdylib" : "staticlib";
    }
    else if (arg === "--native") native = true;
    else if (arg === "--dev") dev = true;
    else if (arg === "-o") {
      if (output) fail("option -o given twice");
      output = args[++i];
      if (!output || output.startsWith("-")) fail("`-o` expects a file path", "rust-ts app.ts -o app.rs");
    } else if (arg.startsWith("-")) fail(`unknown option: ${arg}`, "rust-ts --help");
    else if (input) fail(`unexpected argument: ${arg}`, "rust-ts run app.ts -- arguments");
    else input = arg;
  }
  if (embeddedTarget && (command !== "build" || native || wasm || library))
    fail("--target requires a standalone embedded build");
  if (wasm && (command !== "build" || native)) fail("--wasm requires build without --native");
  if (library && (command !== "build" || wasm)) fail("C libraries require build without --wasm");
  if (dev && command !== "build" && command !== "run") fail("--dev requires build or run");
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
  if (native && command !== "build" && command !== "run") fail("--native requires build or run");
  if (command === "verify" && (native || output || showAst)) fail("verify only takes the source file", "rust-ts verify app.ts");
  if (showAst && (command !== "emit" || output)) fail(showAst + " is used alone with the source file");
  if (!input) fail("no input file", "rust-ts <file.ts>");

  const path = resolve(input);
  if (!existsSync(path)) fail(`file not found: ${input}`, "check the path of the .ts file");
  // A Node.js folder → a Rust folder with the same tree (folders.ts).
  if (statSync(path).isDirectory()) {
    if (embeddedTarget) fail("--target requires a single .ts file");
    if (library) fail("C libraries require a single .ts file");
    if (wasm) fail("--wasm requires a single .ts file");
    if (command !== "emit" && command !== "build" && command !== "run" || showAst)
      fail(`a folder is compiled with rust-ts <folder>, build or run`, "rust-ts build node-app/ -o rust-app/");
    try {
      compileFolder({ command, input: path, output, native, dev, programArgs }, { build, invoke });
    } catch (e) {
      if (e instanceof CompileError) {
        console.error(formatError(e, e.location?.source ?? "", e.location?.file ?? input));
        process.exit(1);
      }
      if (e instanceof Error) fail(e.message);
      throw e;
    }
    return;
  }
  if (!path.endsWith(".ts")) fail(`unsupported extension: ${input}`, "rust-ts compiles .ts files");

  let source = "";
  try {
    source = readFileSync(path, "utf8");
    if (showAst === "--ast") {
      console.log(astToJson(parse(source, input)));
      return;
    }
    const { rust, files, program, features, runtime } = compileProject(source, path, { cLibrary: !!library });
    if (embeddedTarget && !program.noStd) fail("--target requires an @noStd program");
    if (program.noStd && (command === "run" || command === "build" && !embeddedTarget))
      fail("@noStd requires build --target or cargo");
    if (embeddedTarget) {
      const elf = output ? resolve(output) : path.slice(0, -3) + ".elf";
      if (!elf.endsWith(".elf") || sameFile(elf, path)) fail("embedded output must end in .elf");
      const dir = mkdtempSync(join(tmpdir(), "rust-ts-embedded-"));
      try {
        const rs = join(dir, "main.rs");
        writeFileSync(rs, rust);
        const status = invoke("rustc", [rs, "--edition=2021", "--target", embeddedTarget,
          "-C", "panic=abort", "-C", "link-dead-code=yes", "-C", dev ? "opt-level=0" : "opt-level=s",
          "-o", elf], "check rustc and the installed target");
        if (status !== 0) throw new Error("embedded build failed for " + embeddedTarget);
        console.log("rust-ts: " + elf);
      } finally { rmSync(dir, { recursive: true, force: true }); }
      return;
    }
    if (library && features.size) fail("C library output currently requires a standalone Rust build without Cargo dependencies");
    if (showAst === "--allocations") {
      console.log(JSON.stringify(allocationSites(rust), null, 2));
      return;
    }
    if (showAst === "--typed-ast") {
      console.log(astToJson(program));
      return;
    }
    if (wasm) {
      const target = output ? resolve(output) : path.slice(0, -3) + ".wasm";
      if (!target.endsWith(".wasm")) fail("--wasm expects an output ending in .wasm");
      if (features.size || files.length > 1) fail("--wasm requires a single file without Cargo dependencies");
      protect(target.slice(0, -5) + ".mjs");
      const dir = mkdtempSync(join(tmpdir(), "rust-ts-wasm-"));
      try {
        const bindings = wasmBindings(program, rust);
        const rs = join(dir, "lib.rs");
        writeFileSync(rs, rust + bindings.rust);
        writeRuntime(rs, runtime);
        const result = spawnSync("rustc", [rs, "--edition=2021", "--crate-type=cdylib",
          "--target=wasm32-unknown-unknown", "-C", dev ? "opt-level=0" : "opt-level=s", "-o", target],
          { encoding: "utf8" });
        if (result.status !== 0) throw new Error(result.error?.message ?? result.stderr);
        const js = target.slice(0, -5) + ".mjs";
        writeFileSync(js, bindings.js);
        console.log("rust-ts: " + target + " + " + js);
      } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
      return;
    }
    if (command === "cargo") {
      const dir = output ? resolve(output) : path.slice(0, -3) + "-cargo";
      try {
        console.log(`rust-ts: ${input} → ${writeCargoProject(dir, rust, features, runtime)}`);
      } catch (error) {
        fail(error instanceof Error ? error.message : String(error));
      }
      return;
    }
    if (command === "verify") {
      if (program.body.some(s => s.kind === "FnDecl" && s.async)) fail("verify does not support async functions");
      if (files.length > 1) fail("verify does not yet support multi-file programs");
      void verify(source, input);
      return;
    }
    const rs = command === "emit" && output ? resolve(output) : path.replace(/\.ts$/, ".rs");
    if (files.some(file => sameFile(file, rs))) fail("the output would overwrite the source file");
    if (command === "emit") {
      protect(rs, ...runtimePaths(rs, runtime));
      writeFileSync(rs, rust);
      writeRuntime(rs, runtime);
      const support = runtime.length ? ` (with ${runtime.map(f => f.path).join(", ")})` : "";
      console.log(`rust-ts: ${input} → ${output ?? input.replace(/\.ts$/, ".rs")}${support}`);
      return;
    }
    const target = output ? resolve(output) : path.slice(0, -3);
    const win = process.platform === "win32";
    const ext = library === "staticlib" ? (win ? ".lib" : ".a") : win ? ".dll" : process.platform === "darwin" ? ".dylib" : ".so";
    const exe = library ? (output ? target : target + ext) : win && !/\.exe$/i.test(target) ? target + ".exe" : target;
    if (files.some(file => sameFile(file, exe)) || sameFile(rs, exe)) fail("the executable would overwrite a source file");
    protect(rs, ...runtimePaths(rs, runtime));
    writeFileSync(rs, rust);
    writeRuntime(rs, runtime);
    build(rs, exe, rust, native, dev, features, runtime, library);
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
