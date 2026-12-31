import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const example = readFileSync("examples/loops.ts", "utf8");
const native = it.skipIf(!hasRustc());

it("uses native indices and mutable borrows for indexed writes", () => {
  const out = rust(example);
  expect(out).toContain("fn double_values(values: &mut Vec<i32>)");
  expect(out).toContain("for value in values.iter_mut()");
  expect(out).toContain("*value *= 2;");
  expect(out).toContain("double_values(&mut values)");
  expect(out).toContain("while remaining > 0");
  expect(out).toContain("values[remaining as usize]");
});

it("lowers stable counters to ranges", () => {
  expect(rust("for (let i = 0; i < 4; i++) console.log(i);")).toContain("for i in 0..4");
  expect(rust("const xs = [1, 2]; for (let i = 0; i < xs.length; i++) console.log(xs[i]);"))
    .toContain("for value in xs.iter().copied()");
  expect(rust("const xs = [1, 2]; for (let i = 0; i < xs.length; i++) console.log(i, xs[i]);"))
    .toContain("for i in 0..xs.len()");
});

it.each([
  ["break;", /loop/],
  ["continue;", /loop/],
  ["while ([1]) break;", /always true/],
  ["const xs = [1]; xs[0]++;", /constant/],
  ['let name = "hello"; name++;', /numeric/],
  ["const xs = [1]; console.log(xs[true]);", /integer/],
  ['const text = "abc"; console.log(text[1]);', /arrays/],
  ["for (const x of 1) console.log(x);", /array/],
])("rejects %s", (source, error) => {
  expect(() => rust(source)).toThrow(error);
});

native("keeps the counter for mixed indexing and avoids shadowing outer locals", () => {
  const result = compileAndRun(`
    let xs = [1, 2, 3];
    const value = 4;
    for (let i = 0; i < xs.length; i++) xs[i] += value;
    for (let i = 0; i < xs.length; i++) console.log(xs[i]);
    for (let i = 0; i < xs.length; i++) console.log(i, xs[i]);
  `);
  expect(result.stdout).toBe("5\n6\n7\n0 5\n1 6\n2 7\n");
  expect(result.rust).toContain("for value_ in xs.iter_mut()");
});

native("runs all loop forms and checked indexing", () => {
  expect(compileAndRun(example)).toMatchObject({ stdout: "16 4\n", code: 0, warnings: "" });
});

native("updates after continue and rechecks a changing bound", () => {
  const run = compileAndRun(`
    let limit = 8;
    let total = 0;
    for (let i = 0; i < limit; i += 2) {
      limit--;
      if (i === 2) continue;
      total += i;
    }
    for (;;) {
      if (total > 5) break;
      total++;
    }
    console.log(total, limit);
  `);
  expect(run).toMatchObject({ stdout: "6 5\n", code: 0, warnings: "" });
});

native("keeps nested control flow and updates in the correct scope", () => {
  const run = compileAndRun(`
    let count = 0;
    for (let i = 6; i > 0; i--) {
      if (i === 5) continue;
      if (i === 2) break;
      for (let j = 0; j < 3; j++) {
        if (j === 1) continue;
        count++;
      }
    }
    console.log(count);
  `);
  expect(run).toMatchObject({ stdout: "6\n", code: 0, warnings: "" });
});

native("uses trait objects in loops and indexed calls without cloning", () => {
  const run = compileAndRun(`
    interface Score { points(): int; }
    class Win implements Score { points(): int { return 3; } }
    function show(s: Score) { console.log(s.points()); }
    const scores: Score[] = [new Win()];
    for (const score of scores) show(score);
    show(scores[0]);
  `);
  expect(run).toMatchObject({ stdout: "3\n3\n", code: 0, warnings: "" });
  expect(run.rust).not.toContain(".clone()");
});

native("propagates mutations through iteration over class instances", () => {
  const run = compileAndRun(`
    class Counter { value: int = 0; }
    function increment(xs: Counter[]) {
      for (let x of xs) x.value++;
    }
    let counters = [new Counter()];
    increment(counters);
    console.log(counters[0].value);
  `);
  expect(run).toMatchObject({ stdout: "1\n", code: 0, warnings: "" });
  expect(run.rust).toContain("xs.iter_mut()");
});

native("preserves owned values across iterations and borrows string elements", () => {
  const run = compileAndRun(`
    const text = "hi";
    let words: string[] = [];
    for (let i = 0; i < 2; i++) { words.push(text); }
    for (const word of words) console.log(word);
    const first = words[0];
    console.log(first, words.length);
  `);
  expect(run).toMatchObject({ stdout: "hi\nhi\nhi 2\n", code: 0, warnings: "" });
});
