import { expect, it } from "vitest";
import { hasTests, parse } from "../src/parser.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

it("keeps original test names and emits distinct Rust identifiers", () => {
  const source = `
    test("écran #1", () => assert(true));
    test("ecran 1", () => { assert(3 > 2, "a {brace}"); });
  `;
  expect(parse(source).body[0]).toMatchObject({ testName: "écran #1" });
  const rs = rust(source);
  expect(rs).toContain("#[test]\nfn rust_ts_test_ecran_1()");
  expect(rs).toContain("#[test]\nfn rust_ts_test_ecran_1_2()");
  expect(rs).toContain('assert!(3 > 2, "{}", String::from("a {brace}"))');
});

it("discovers only top-level calls to the built-in test", () => {
  expect(hasTests('test("abc", () => assert(true));', "a.ts")).toBe(true);
  for (const source of [
    '// test("ignored", () => {});',
    'const text = "test()";',
    'import { test } from "vitest"; test("foreign", () => {});',
    'function test(n: int): void {} test(2);',
    'function f(): void { test("nested", () => {}); }',
  ]) expect(hasTests(source, "a.ts")).toBe(false);
});

it.skipIf(!hasRustc())("omits test functions from normal executables", () => {
  const result = compileAndRun(`
    function main(): void { console.log("main"); }
    test("must not run", () => { assert(false, "test ran"); });
  `);
  expect(result).toMatchObject({ code: 0, stdout: "main\n", stderr: "", warnings: "" });
});

it.each([
  ['test("", () => {});', /expected test/],
  ['test("bad", (x) => {});', /expected test/],
  ['test("bad", async () => {});', /expected test/],
  ['test("twice", () => {}); test("twice", () => {});', /duplicate test/],
  ['function main(): void { test("nested", () => {}); }', /top level/],
  ['test("bad", () => assert(42));', /boolean condition/],
  ['assert(true, 4);', /message must be a string/],
  ['assert();', /expects a condition/],
])("diagnoses %s", (source, error) => {
  expect(() => rust(source)).toThrow(error);
});
