import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import { hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);
const example = "examples/async/stored.ts";

it.each([
  "const fs: (() => int)[] = [async () => 1];",
  "const fs: (() => Promise<int>)[] = [() => 1];",
])("rejects a mismatched async signature: %s", source => {
  expect(() => rust(source)).toThrow(/matching Promise|mismatched types/);
});

it("rejects writes to captures that would be copied for each future", () => {
  expect(() => rust(`
    let n: int = 1;
    const fs: (() => Promise<int>)[] = [async () => { n++; return n; }];
  `)).toThrow(/cannot modify captures/);
});

it("boxes a new future for every invocation", () => {
  const code = rust(readFileSync(example, "utf8"));
  expect(code).toContain("std::future::Future<Output = i32>");
  expect(code).toContain("(task.run)(4).await");
  expect(code).toContain("labels[0](");
});

it("requires await when calling an async field", () => {
  expect(() => rust(`
    interface Task { run: () => Promise<int>; }
    const task: Task = { run: async () => 1 };
    console.log(task.run());
  `)).toThrow(/async calls must be awaited/);
});

it.skipIf(!hasRustc())("matches Node for fields, lists, named functions and repeat calls", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-async-stored-"));
  try {
    const file = join(dir, "stored.ts"), exe = join(dir, "stored.exe");
    writeFileSync(file, readFileSync(example));
    const node = await run(process.execPath, ["examples/async/run.mjs", example]);
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", file, "--dev", "-o", exe]);
    expect(build.stderr).not.toContain("warning:");
    expect((await run(exe)).stdout).toBe(node.stdout);
    expect(node.stdout.trim()).toBe("8 6\nitemA4 itemB4\n7 5");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);
