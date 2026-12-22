import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compile } from "../src/compiler.js";

it("lowers awaited calls across modules and starts one Tokio runtime", () => {
  const path = "examples/async/main.ts";
  const rust = compile(readFileSync(path, "utf8"), path);
  expect(rust).toContain("pub async fn divide(total: i32, count: i32) -> Result<i32, String>");
  expect(rust).toContain("divide(12, count).await");
  expect(rust.match(/runtime\.block_on/g)).toHaveLength(1);
  expect(rust).not.toContain("Promise");
});

it("preserves the exit code of an async entry point", () => {
  const rust = compile("async function main(): Promise<int> { return 7; }");
  expect(rust).toContain("std::process::exit(runtime.block_on(rust_ts_async_main()));");
});

it.each([
  ["async function f(): int { return 1; }", /Promise<T>/],
  ["async function f(): Promise<void> {} f();", /must be awaited/],
  ["async function f(): Promise<void> {} await f();", /requires an async function/],
  ["function f(): void {} async function main(): Promise<void> { await f(); }", /async function call/],
  ["async function main(): Promise<int> { return await 3; }", /direct async function call/],
  ["async function f(): Promise<int> { return 1; } const callback = f;", /called directly/],
])("rejects unsupported async syntax in %s", (source, error) => {
  expect(() => compile(source)).toThrow(error);
});
