import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const native = it.skipIf(!hasRustc());
const example = readFileSync("examples/matchLists.ts", "utf8");

native("keeps first-match order for partially overlapping ranges", () => {
  const run = compileAndRun(`
    function f(n: int): int {
      return match(n, [
        range(3, 5, () => 50),
        range(0, 9, x => x),
        range(9, 12, () => 12),
        otherwise(() => -1)
      ]);
    }
    console.log(f(2), f(3), f(6), f(9), f(10));
  `);
  expect(run).toMatchObject({ code: 0, warnings: "", stdout: "2 50 6 9 12\n" });
});

native("matches Node at inclusive boundaries and binds alternatives", () => {
  const stdout = execFileSync(process.execPath,
    ["--import", "tsx", "--import", "./prelude/node.mjs", "examples/matchLists.ts"], { encoding: "utf8" });
  const run = compileAndRun(example);
  expect(run).toMatchObject({ code: 0, stdout, warnings: "" });
  expect(run.rust).toContain("x @ -9..=-1");
  expect(run.rust).toContain("x @ (10 | 20)");
});

native("recognizes complete finite domains and only evaluates the subject once", () => {
  const run = compileAndRun(`
    function source(): u8 { console.log("once"); return 255; }
    const result = match(source(), [
      range(0, 253, () => 0),
      oneOf([254, 255], x => { return x; })
    ]);
    function flag(b: boolean): int {
      return match(b, [oneOf([true], () => 1), oneOf([false], () => 0)]);
    }
    console.log(result, flag(true), flag(false));
  `);
  expect(run).toMatchObject({ code: 0, stdout: "once\n255 1 0\n", warnings: "" });
});

native("preserves exact 128-bit endpoints and uses a bound fallback", () => {
  expect(compileAndRun(`
    function pick(n: u128): u128 {
      return match(n, [
        range(340282366920938463463374607431768211454, 340282366920938463463374607431768211455, () => 0),
        otherwise(n => n)
      ]);
    }
    console.log(pick(u128.MAX), pick(11));
  `)).toMatchObject({ code: 0, stdout: "0 11\n", warnings: "" });
});

native("resolves literal constants in their declaration scope", () => {
  const run = compileAndRun(`
    const LO = -3;
    const BASE = LO;
    const START = BASE * 2 + 3;
    const HI = (24 / 4) - 1;
    function f(n: int): int {
      const LO = 18 % 10;
      return match(n, [range(START, HI, x => x), oneOf([LO, 9], () => 80), otherwise(() => 0)]);
    }
    console.log(f(-3), f(5), f(6), f(8));
  `);
  expect(run).toMatchObject({ code: 0, warnings: "", stdout: "-3 5 0 80\n" });
});

it.each([
  "function f(K: int): int { return match(K, [like(K, () => 1), otherwise(() => 0)]); }",
  "function f(n: int): int { let K = 1; return match(n, [oneOf([K], () => 1), otherwise(() => 0)]); }",
  "function f(n: int): int { const K = n + 1; return match(n, [range(K, 9, () => 1), otherwise(() => 0)]); }",
])("rejects a nonconstant shadow: %s", source => {
  expect(() => rust("const K = 7; " + source)).toThrow(/literal values/);
});

it.each([
  ["otherwise(when(x => x > 0, () => 1))", /non-exhaustive/],
  ["range(0, 255, when(x => x > 0, () => 1))", /non-exhaustive/],
  ["oneOf([1], when(x => x, () => 1)), otherwise(() => 0)", /boolean/],
  ["range(0, 9, () => 1), oneOf([3], when(() => true, () => 2)), otherwise(() => 0)", /unreachable/],
  ["range(2, 1, () => 0)", /starts after/],
  ["range(0, 256, () => 0)", /outside/],
  ["range(1, 4, () => 0), oneOf([3], () => 1)", /unreachable/],
  ["range(0, 254, () => 1)", /non-exhaustive/],
  ["oneOf([], () => 0)", /non-empty/],
  ["oneOf([1, 1], () => 1)", /unreachable/],
  ['oneOf(["x"], () => 1)', /integer literals/],
  ["otherwise(() => 0), range(1, 2, () => 1)", /must be last/],
  ["range(0, n, () => 1)", /literal values/],
])("rejects invalid list %s", (arms, message) => {
  expect(() => rust(`function f(n: u8): int { return match(n, [${arms}]); }`)).toThrow(message);
});

native("keeps computed u128 bounds exact", () => {
  const run = compileAndRun(`
    const TOP: u128 = 340282366920938463463374607431768211454 + 1;
    function f(n: u128): int {
      return match(n, [oneOf([TOP], () => 1), otherwise(() => 0)]);
    }
    console.log(f(u128.MAX), f(340282366920938463463374607431768211454));
  `);
  expect(run).toMatchObject({ code: 0, warnings: "", stdout: "1 0\n" });
});

it.each([
  ["1 / 0", /division by zero/],
  ["7 % 0", /division by zero/],
  ["5 / 2", /must be exact/],
  ["0xff + 1", /outside/],
  ["340282366920938463463374607431768211455 + 1", /128 bits/],
  ["2 * 3", /unreachable/],
])("checks computed pattern %s", (expr, message) => {
  expect(() => rust(`const K = ${expr}; function f(n: u8): int {
    return match(n, [oneOf([6, K], () => 1), otherwise(() => 0)]);
  }`)).toThrow(message);
});
