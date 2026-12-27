import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const example = readFileSync("examples/views.ts", "utf8");
it("infers local views", () => {
  const out = rust(example);
  expect(out).toContain("middle: &mut [i32]");
  expect(out).toContain("tail: &[i32]");
  expect(out).toContain("planet: &str");
  expect(out).not.toMatch(/\.to_vec\(\)|\.clone\(\)/);
});

it.skipIf(!hasRustc())("observes writes in the source and borrows Unicode ranges", () => {
  const result = compileAndRun(example);
  expect(result).toMatchObject({code: 0, warnings: "", stdout: "10,99,30,40 99,30,40\n🌍 2\n"});
});

it.skipIf(!hasRustc())("handles split pairs and bounds that read the source", () => {
  const result = compileAndRun(`
    const s = "🌍";
    const part = s.slice(-1);
    let a = [1,2,3];
    let b = a.subarray(1, a.length);
    b[1] = 7;
    console.log(part, a.join());
  `);
  expect(result.stdout.trim()).toBe("� 1,2,7");
});

it("refuses to grow a fixed-length view", () => {
  expect(() => rust("let xs = [1]; let view = xs.subarray(0); view.push(2);")).toThrow(/fixed length/);
});
