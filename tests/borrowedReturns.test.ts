import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, hasRustc, runRust, rust } from "./helpers.js";

const example = readFileSync("examples/borrowedReturns.ts", "utf8");

it.skipIf(!hasRustc())("borrows arrays from factories and local record literals", () => {
  const result = compileAndRun(`
    interface Batch { label: string; items: int[]; }
    function batch(label: string, items: int[]): Batch { return { label, items }; }
    function read(b: Batch): int[] { return b.items; }
    function main() {
      const xs: int[] = [2, 3];
      const ys: int[] = [4, 5];
      const a = batch("first", xs);
      const b: Batch = { label: "second", items: ys };
      for (const x of a.items) console.log(x);
      console.log(a.label, read(a)[0], b.items[1]);
    }`);
  expect(result.rust).toContain("items: &'b Vec<i32>");
  expect(result.rust).not.toMatch(/\.clone\(\)|\.to_owned\(\)/);
  expect(result).toMatchObject({ code: 0, warnings: "", stdout: "2\n3\nfirst 2 5\n" });
});

it.skipIf(!hasRustc())("keeps independent fields alive across different scopes", () => {
  const code = rust(`
    interface Pair { left: string; right: string; }
    function pair(y: string, x: string): Pair { return { right: y, left: x }; }
    function repeat(x: string): Pair { return { left: x, right: x }; }
    function fixed(x: string): Pair { return { left: "fixed", right: x }; }
    const a = pair("r", "l");
    const b = repeat("twice");
    const c = fixed("end");
    console.log(a.left, b.right, c.left);`);
  expect(code).toContain("fn pair<'a, 'b>(y: &'b str, x: &'a str) -> Pair<'a, 'b>");
  expect(code).toContain("fn repeat<'a>(x: &'a str) -> Pair<'a, 'a>");
  expect(code).toContain("fn fixed<'b>(x: &'b str) -> Pair<'static, 'b>");
  const result = runRust(code.replace("println!", `
    let outer = String::from("outer");
    let kept = {
      let inner = String::from("inner");
      pair(&inner, &outer).left
    };
    assert_eq!(kept, "outer");
    println!`), "debug");
  expect(result).toMatchObject({ code: 0, stdout: "l twice fixed\n" });
});

const changedSource = (items: string) => `
    interface Batch { items: int[]; }
    function batch(items: int[]): Batch { return { items${items} }; }
    function main() {
      let xs: int[] = [2, 3];
      const a = batch(xs);
      xs.push(4);
      console.log(a.items.length, xs.length);
    }`;

it.skipIf(!hasRustc())("owns array fields when the source is changed", () => {
  const result = compileAndRun(changedSource(": [...items]"));
  expect(result.rust).toContain("items: Vec<i32>");
  expect(result).toMatchObject({ code: 0, warnings: "", stdout: "2 3\n" });
});

// Node.js prints 3 3: the field and the variable are one list.
it("refuses a change that an array field would not show", () => {
  expect(() => rust(changedSource(""))).toThrow("this changes a value that `xs` and `a` share, and `a` would keep the old one");
});

it("keeps temporary arrays owned", () => {
  const code = rust(`
    interface Batch { items: int[]; }
    function batch(items: int[]): Batch { return { items }; }
    const b = batch([5, 6]);
    console.log(b.items[1]);`);
  expect(code).toContain("items: Vec<i32>");
});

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
