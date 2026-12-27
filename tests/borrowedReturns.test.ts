import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, hasRustc, runRust, rust } from "./helpers.js";

const example = readFileSync("examples/borrowedReturns.ts", "utf8");

it("ties array, Unicode and record results to their respective inputs", () => {
  const out = rust(example);
  expect(out).toContain("struct Parser<'a>");
  expect(out).toContain("input: &'a str");
  expect(out).toContain("fn parser<'a>(input: &'a str) -> Parser<'a>");
  expect(out).toContain("fn read_input<'a>(parser: &'a Parser) -> &'a str");
  expect(out).toContain("fn tail<'a>(items: &'a [i32], start: i32) -> &'a [i32]");
  expect(out).toContain("std::borrow::Cow<'a, str>");
  expect(out).not.toMatch(/\.to_vec\(\)|\.clone\(\)|\.into_owned\(\)|\.to_owned\(\)/);
});

it.skipIf(!hasRustc())("shares the same memory as direct Rust slices", () => {
  const code = rust(example).replace("println!", `
    assert!(std::ptr::eq(input, &text[..5]));
    assert!(std::ptr::eq(rest, &numbers[1..]));
    println!`);
  const result = runRust(code, "debug");
  expect(result).toMatchObject({ code: 0, stderr: "", stdout: "A🌍 20,30\n" });
});

it("preserves owned signatures for functions passed to callbacks", () => {
  const code = rust(`
    function first(text: string): string { return text.slice(0, 1); }
    const names = ["abc", "def"];
    const initial = first("test");
    console.log(initial, names.map(first).join());
  `);
  expect(code).toContain("fn first(text: &str) -> String");
});

it.skipIf(!hasRustc())("runs the borrowed pipeline without Rust warnings", () => {
  expect(compileAndRun(example)).toMatchObject({code: 0, warnings: "", stdout: "A🌍 20,30\n"});
});

it.skipIf(!hasRustc())("owns temporary results and handles a split surrogate pair", () => {
  const source = `
    function cut(text: string): string { return text.slice(0, 1); }
    function skip(nums: int[]): int[] { return nums.subarray(1); }
    function make(): int[] { return [1,2,3]; }
    function main() {
      const replacement = cut("🌍");
      const xs = skip(make());
      console.log(replacement, xs.join());
    }`;
  const result = compileAndRun(source);
  expect(result.rust).toContain("skip(&make()).to_vec()");
  expect(result.stdout.trim()).toBe("� 2,3");
});

it.skipIf(!hasRustc())("keeps the record owned when its input is changed later", () => {
  const source = `
    interface Entry { text: string; }
    function entry(text: string): Entry { return { text }; }
    function main() {
      let s = "abc";
      const item = entry(s);
      s += "!";
      console.log(item.text, s);
    }`;
  const result = compileAndRun(source);
  expect(result.rust).toContain("text: String");
  expect(result.stdout.trim()).toBe("abc abc!");
});
