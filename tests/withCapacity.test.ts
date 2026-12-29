import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, runRust, rust } from "./helpers.js";

const native = it.skipIf(!hasRustc());
const file = "examples/withCapacity.ts";
const source = readFileSync(file, "utf8");

it("reserves storage without initializing any elements", () => {
  expect(rust("const xs = withCapacity<byte>(64); console.log(xs.length);")).toContain("Vec::<u8>::with_capacity(64)");
  expect(rust(source)).toContain("Vec::<String>::with_capacity(0)");
});

native("reserves at least the requested number of slots in Rust", () => {
  const code = rust("const xs = withCapacity<byte>(64); console.log(xs.length);");
  const checked = code.replace("println!", "assert!(xs.capacity() >= 64); println!");
  expect(checked).not.toBe(code);
  expect(runRust(checked)).toMatchObject({ code: 0, stdout: "0\n", warnings: "" });
});

it("rejects invalid capacities in the Node prelude", () => {
  execFileSync(process.execPath, ["--import", "./prelude/node.mjs", "-e", `
    const assert = require("node:assert/strict");
    for (const n of [-1, 1.5, NaN, Infinity]) assert.throws(() => withCapacity(n), RangeError);
  `]);
});

native("evaluates capacity once and grows past the reservation like Node", () => {
  const stdout = execFileSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file], { encoding: "utf8" });
  expect(stdout).toBe("reserve\n0\n3 30\nhello world\n");
  expect(compileAndRun(source)).toMatchObject({ code: 0, stdout, warnings: "" });
});

native("preserves element types and accepts wide capacities", () => {
  const run = compileAndRun(`
    interface Entry { n: int }
    function empty<T>(n: u64): T[] { return withCapacity<T>(n); }
    let items = empty<Entry>(2);
    items.push({ n: 4 });
    console.log(items[0].n);
  `);
  expect(run).toMatchObject({ code: 0, stdout: "4\n", warnings: "" });
});

native("checks a negative size before allocation", () => {
  const run = compileAndRun("function f(n: int): int { return withCapacity<int>(n).length; } console.log(f(-2));");
  expect(run.code).not.toBe(0);
  expect(run.stderr).toContain("invalid array capacity");
});

it("lets a user function take the same name", () => {
  expect(rust("function withCapacity(n: int): int { return n; } console.log(withCapacity(4));")).not.toContain("Vec::<");
});

it.each([
  ["withCapacity(2)", /expected withCapacity/],
  ["withCapacity<int>()", /expected withCapacity/],
  ["withCapacity<int>(2, 3)", /expected withCapacity/],
  ["withCapacity<int>(-1)", /non-negative/],
  ["withCapacity<int>(1.5)", /integer capacity/],
  ['withCapacity<int>("2")', /integer capacity/],
] as const)("rejects %s", (call, message) => {
  expect(compileError("const a = " + call + ";").message).toMatch(message);
});
