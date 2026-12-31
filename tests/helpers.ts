import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compile } from "../src/compiler.js";
import { CompileError } from "../src/diagnostics.js";

export function hasRustc(): boolean {
  try {
    execFileSync("rustc", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export interface RunResult {
  rust: string;
  stdout: string;
  stderr: string;
  code: number;
  /** rustc warnings (generated code must compile cleanly). */
  warnings: string;
}

/** rust-ts → Rust → `rustc -O` → run. */
export function compileAndRun(source: string, profile: "release" | "debug" = "release", file = "test.ts"): RunResult {
  return runRust(compile(source, file), profile);
}

export function runRust(rust: string, profile: "release" | "debug" = "release", edition?: "2021"): RunResult {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-"));
  try {
    const rs = join(dir, "main.rs");
    const exe = join(dir, process.platform === "win32" ? "main.exe" : "main");
    writeFileSync(rs, rust);
    const flags = profile === "release" ? ["-O"] : ["-C", "debug-assertions=yes"];
    const build = spawnSync("rustc", [rs, ...(edition ? ["--edition=" + edition] : []), ...flags, "-o", exe], { encoding: "utf8", cwd: dir });
    if (build.status !== 0) throw new Error(`rustc failed:\n${build.stderr}\n--- generated code ---\n${rust}`);
    const run = spawnSync(exe, [], { encoding: "utf8", maxBuffer: 1 << 26 });
    return { rust, stdout: run.stdout, stderr: run.stderr, code: run.status ?? -1, warnings: build.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Generated Rust code without the header line. */
export function rust(source: string): string {
  return compile(source).split("\n").slice(2).join("\n").trim();
}

export function compileError(source: string): CompileError {
  try {
    compile(source);
  } catch (e) {
    if (e instanceof CompileError) return e;
    throw e;
  }
  throw new Error("a compile error was expected");
}
