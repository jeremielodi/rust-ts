import { expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const pipeline = `
  let xs = ["ccc", "b", "aa"];
  const ys = xs.sort((a, b) => a.length - b.length);
  const zs = ys.slice(-2, 99);
  console.log(zs.join());
`;

it("moves the last owned sort and slice results", () => {
  const code = rust(pipeline);
  expect(code).not.toMatch(/\.clone\(\)|\.to_vec\(\)/);
  expect(code).toContain("values.drain");
  expect(rust("const xs = [1]; const ys = xs.slice(); console.log(ys.join());")).toContain("let ys = xs;");
});

it.skipIf(!hasRustc())("keeps live sources and evaluates bounds before draining", () => {
  const result = compileAndRun(pipeline + `
    console.log(xs.join(), ys.join());
    const a = ["a", "b", "c"];
    const b = a.slice(1, a.length);
    const c = b.slice(2, 1);
    console.log(c.length);
  `);
  expect(result.stdout.trim().split(/\r?\n/)).toEqual(["aa,ccc", "b,aa,ccc b,aa,ccc", "0"]);
});

// Count heap calls only between input construction and printing, in a single-threaded binary.
it.skipIf(!hasRustc())("measures zero allocations for a small last-use sort and slice", () => {
  for (const live of [false, true]) {
    const measured = pipeline.replace("const ys", "const before = allocationCount(); const ys")
      .replace("console.log", "const after = allocationCount(); console.log(after - before); console.log");
    const result = compileAndRun('/** @globalAllocator("counting") */' + measured +
      (live ? "console.log(xs.join(), ys.join());" : ""), "debug");
    expect(result.stdout.trim().split(/\r?\n/).slice(0, 2)).toEqual([live ? "7" : "0", "aa,ccc"]);
    expect(result.warnings).toBe("");
  }
});
