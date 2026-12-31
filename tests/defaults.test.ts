import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const native = it.skipIf(!hasRustc());
const example = readFileSync("examples/defaults.ts", "utf8");

native("omits arguments, skips a default and evaluates dependent defaults", () => {
  const r = compileAndRun(example);
  expect(r.rust).toContain("count: Option<i32>, discount: Option<i32>");
  expect(r.rust).toContain("price(12, None, Some(15))");
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "Total: 12 EUR\nTotal: 30 USD\nFree: 0 EUR\n" });
});

native("evaluates only missing defaults and selected branches, once", () => {
  const result = compileAndRun(`
    function mark(x: int): int { console.log(x); return x; }
    function f(a: int = mark(2), b: int = mark(a + 1)): int {
      return (a > 0 ? b : a === 0 ? mark(4) : mark(5)) * 2;
    }
    console.log(f());
    console.log(f(0, 0));
  `);
  expect(result.stdout).toBe("2\n3\n6\n4\n8\n");
});

native("forwards optional strings and preserves owned values", () => {
  const r = compileAndRun(`
    function label(s = "fallback"): string { return s; }
    function forward(s?: string): string { return label(s); }
    const text = "abc";
    const selected = true ? text : "other";
    console.log(forward(), forward(selected), text, selected);
  `);
  expect(r.stdout).toBe("fallback abc abc abc\n");
});

native("supports constructors, methods and defaults before contracts", () => {
  const r = compileAndRun(`
    class Counter {
      value: int;
      constructor(start = 5) { this.value = start; }
      add(n: int = 3): int { requires(n > 0); return this.value + n; }
    }
    const c = new Counter();
    console.log(c.add(), c.add(7));
  `);
  expect(r.stdout).toBe("8 12\n");
});

native("throw terminates a path and keeps braces in the error message", () => {
  const r = compileAndRun(`
    function check(n: int): int {
      if (n > 0) return n;
      throw new Error("bad {value}: " + n);
    }
    console.log(check(0));
  `);
  expect(r.code).not.toBe(0);
  expect(r.stderr).toContain("bad {value}: 0");
});

it.each([
  ["const bad = [1] ? 2 : 3;", /always true/],
  ["const bad = true ? 1 : false;", /ternary branch/],
  ["throw 'bad';", /new Error/],
  ["throw new Error(2);", /Error message/],
  ["function f(n: int = false) {}", /default for n/],
  ["function f(n = n) {}", /earlier parameters/],
  ["function f(n: int, x?: int) {} f();", /expects/],
  ["function f(n: int, x?: int) {} f(undefined, 2);", /required argument/],
  ["function f(x?: int) {} f('oops');", /mismatched/],
])("diagnoses %s", (source, error) => {
  expect(() => rust(source)).toThrow(error);
});
