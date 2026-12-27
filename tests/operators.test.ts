import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const source = readFileSync("tests/fixtures/operators.ts", "utf8");

it("generates borrowed arithmetic and indexed places", () => {
  const code = rust(source);
  for (const trait of ["Add", "Sub", "Mul", "Div", "Rem", "Neg", "Index", "IndexMut"])
    expect(code).toContain("impl std::ops::" + trait);
  expect(code).not.toContain(".clone()");
});

it.skipIf(!hasRustc())("preserves values and writes through the mutable index", () => {
  expect(compileAndRun(source)).toMatchObject({code: 0, warnings: "", stdout: "-14 4 11 3\n"});
});

it("rejects writes through a read-only index", () => {
  expect(() => rust(source.replace(/  indexMut.*\n/, ""))).toThrow(/read-only indexing/);
});
it("refuses an index that would borrow a temporary array", () => {
  const temp = source.replace("return this.data[i];", "return [3, 4][i];");
  expect(() => rust(temp)).toThrow(/element of the receiver/);
});

it("rejects the wrong right operand before invoking Rust", () => {
  expect(() => rust(source.replace("a + b", "a + 1"))).toThrow(/right operand/);
});
