import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { compileProject } from "./compiler.js";
import { CompileError, formatError } from "./diagnostics.js";
import { hasTests } from "./parser.js";
import { writeCargoProject, type Features } from "./cargo.js";
import type { RuntimeFile } from "./runtimeModules.js";

function* discover(dir: string): Generator<string> {
  for (const item of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (item.name.startsWith(".") || item.name === "node_modules") continue;
    const path = join(dir, item.name);
    if (item.isDirectory()) yield* discover(path);
    else if (item.isFile() && path.endsWith(".ts") && !path.endsWith(".d.ts")) yield path;
  }
}

function invoke(tool: string, args: string[]): number {
  const result = spawnSync(tool, args, { stdio: "inherit" });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

function runHarness(rust: string, args: string[], features: Features, runtime: RuntimeFile[]): number {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-test-"));
  try {
    if (features.has("fs") || features.has("json") || features.has("fetch") || features.has("http") || features.has("postgres") || [...features].some(f => f.startsWith("crate:"))) {
      const manifest = writeCargoProject(dir, rust, features, runtime);
      return invoke("cargo", ["test", "--manifest-path", manifest, "--", ...args]);
    }
    const source = join(dir, "suite.rs");
    const exe = join(dir, process.platform === "win32" ? "suite.exe" : "suite");
    writeFileSync(source, rust);
    for (const f of runtime) {
      mkdirSync(join(dir, "rust_ts"), { recursive: true });
      writeFileSync(join(dir, ...f.path.split("/")), f.code);
    }
    // The test harness catches panics. Keep unwinding and overflow checks enabled.
    const status = invoke("rustc", ["--test", "--edition=2021", source, "--crate-name", "rust_ts_tests", "-C", "overflow-checks=yes", "-o", exe]);
    return status || invoke(exe, args);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function runTests(input: string, args: string[]): number {
  const path = resolve(input);
  const directory = statSync(path).isDirectory();
  if (!directory && !path.endsWith(".ts")) throw new Error("expected a TypeScript file or directory");
  let status = 0;
  let suites = 0;
  for (const file of directory ? discover(path) : [path]) {
    const source = readFileSync(file, "utf8");
    if (directory && !hasTests(source, file)) continue;
    try {
      const project = compileProject(source, file, { entryTestsOnly: directory });
      if (!project.testCount) continue;
      suites++;
      console.log("Testing " + relative(process.cwd(), file));
      const result = runHarness(project.rust, args, project.features, project.runtime);
      if (result) status = result;
    } catch (e) {
      if (!(e instanceof CompileError)) throw e;
      console.error(formatError(e, e.location?.source ?? source, e.location?.file ?? file));
      status = 1;
    }
  }
  if (!suites && !status) throw new Error("no rust-ts tests found in " + input);
  return status;
}
