import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const example = readFileSync("examples/contracts.ts", "utf8");
const native = it.skipIf(!hasRustc());

native("runs the verification example in both profiles", () => {
  const source = readFileSync("examples/verify.ts", "utf8");
  for (const profile of ["debug", "release"] as const)
    expect(compileAndRun(source, profile)).toMatchObject({ code: 0, stdout: "4 5 3 3 4 3\n" });
});

it("emits entry checks and one shared set of exit checks", () => {
  const out = rust(example);
  expect(out).toContain('assert!(b > 0, "{}", "precondition violated: b > 0");');
  expect(out).toContain("assert!(__rust_ts_result >= 0");
  expect(out).toContain("assert!(__rust_ts_result <= a");
  expect(out.match(/postcondition violated/g)).toHaveLength(2);
  expect(out.indexOf("return 0;")).toBeLessThan(out.indexOf("postcondition violated"));
});

it("preserves contract comments and avoids shadowing parameters", () => {
  const out = rust(`function f(__rust_ts_result: int): int {
    // input
    requires(__rust_ts_result >= 0); // nonnegative
    // output
    ensures(x => x === __rust_ts_result); // unchanged
    return __rust_ts_result;
  }`);
  expect(out).toContain("// input\n    assert!");
  expect(out).toContain("); // nonnegative");
  expect(out).toContain("// output\n    assert!(__rust_ts_result_ == __rust_ts_result");
  expect(out).toContain("); // unchanged");
});

it("distinguishes comparisons from adjacent generic closers and assignments", () => {
  expect(rust("const x: Option<int>=Some(3); console.log(x.unwrap()>=2);"))
    .toContain("x.unwrap() >= 2");
});

it("checks the whole call graph of contract helpers", () => {
  const use = "function check(x: int): int { requires(ok(x)); return x; }";
  const ok = "function ok(x: int): boolean { return positive(x); }";
  expect(rust(use + ok + "function positive(x: int): boolean { return x > 0; }")).toContain("assert!(ok(x)");
  expect(() => rust(use + ok + "function positive(x: int): boolean { console.log(x); return x > 0; }")).toThrow(/pure/);
  expect(() => rust("function f(): int { ensures(x => Math.random() > 0); return 1; }")).toThrow(/pure/);
});

it.each([
  ["requires(true);", /start/],
  ["function f() { console.log(1); requires(true); }", /start/],
  ["function f() { if (true) { ensures(x => true); } }", /start/],
  ["function f() { requires(1); }", /boolean/],
  ["function f() { ensures(x => true); }", /returns a value/],
  ["function f(): int { ensures(x => x); return 1; }", /boolean/],
  ["function f(): int { ensures((x: string) => true); return 1; }", /type of the ensures result/],
  ["function f(): int { ensures((a, b) => true); return 1; }", /single result parameter/],
  ["function f(x: int) { requires(x = 1); }", /modify/],
  ["function f(): Option<int> { ensures((x: Option<int>) => x.try() > 0); return None; }", /propagation/],
  ["class C { n: int = 0; change(): boolean { this.n += 1; return true; } f() { requires(this.change()); } }", /modify/],
  ["function f(): int { ensures(x => x > y); const y = 0; return 1; }", /unknown/],
])("rejects invalid contracts in %s", (source, error) => {
  expect(() => rust(source)).toThrow(error);
});

native("checks both return paths in debug mode", () => {
  expect(compileAndRun(example, "debug")).toMatchObject({ stdout: "0 3\n", warnings: "", code: 0 });
  const bad = example.replace("return 0;", "return -1;");
  const debug = compileAndRun(bad, "debug");
  expect(debug.code).not.toBe(0);
  expect(debug.stderr).toContain("postcondition violated: result >= 0");
  expect(compileAndRun(bad, "release").stderr).toContain("postcondition violated: result >= 0");
});

native("retains preconditions in release builds", () => {
  expect(compileAndRun(example, "release")).toMatchObject({ stdout: "0 3\n", code: 0 });
  const debug = compileAndRun(example.replace("2, 3", "2, 0"), "debug");
  expect(debug.stderr).toContain("precondition violated: b > 0");
  const run = compileAndRun(example.replace("2, 3", "2, 0"));
  expect(run.code).not.toBe(0);
  expect(run.stderr).toContain("precondition violated: b > 0");
  expect(run.warnings).toBe("");
});

native("checks propagated None and evaluates the return expression once", () => {
  const run = compileAndRun(`
    function input(): Option<int> { console.log("called"); return None; }
    function read(): Option<int> {
      ensures((value: Option<int>) => value.isSome());
      return Some(input().try());
    }
    console.log(read().unwrapOr(0));
  `, "debug");
  expect(run.stdout).toBe("called\n");
  expect(run.stderr).toContain("postcondition violated: value.isSome()");
  expect(run.warnings).toBe("");
});

native("supports constructors, methods and non-Copy results", () => {
  const run = compileAndRun(`
    class Label {
      text: string;
      constructor(text: string) { requires(text.length > 0); this.text = text; }
      read(): string {
        ensures((s: string) => s.length === this.text.length);
        return this.text;
      }
    }
    console.log(new Label("hello").read());
  `, "debug");
  expect(run).toMatchObject({ code: 0, warnings: "", stdout: "hello\n" });
});

native("keeps captured parameters live through an early move", () => {
  const run = compileAndRun(`
    function echo(text: string): string {
      ensures((value: string) => value === text);
      if (text.length > 0) { return text; }
      return "";
    }
    console.log(echo("hi"));
  `, "debug");
  expect(run).toMatchObject({ code: 0, warnings: "", stdout: "hi\n" });
});
