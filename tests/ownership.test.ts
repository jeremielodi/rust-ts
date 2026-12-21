import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const example = readFileSync("examples/borrow.ts", "utf8");
const classes = `
class Label {
  text: string;
  constructor(text: string) { this.text = text; }
  value(): string { return this.text; }
}
function update(label: Label) { append(label); }
function append(label: Label) { label.text += "!"; }
function read(label: Label): string { return label.value(); }
function main() {
  const text = "yes";
  const first = new Label(text);
  let second = new Label(text);
  update(second);
  console.log(read(first), read(second));
}`;

it("borrows strings and passes literal slices directly", () => {
  const out = rust(example);
  expect(out).toContain("fn length_of(text: &str)");
  expect(out).toContain("length_of(&message), length_of(&message)");
  expect(out).not.toContain(".clone()");
  expect(rust(example.replace("lengthOf(message)", 'lengthOf("abc")'))).toContain('length_of("abc")');
});

it("moves on last use and propagates mutation through forward calls", () => {
  const out = rust(classes);
  expect(out).toContain("Label::new(text.clone())");
  expect(out).toContain("Label::new(text)");
  expect(out).toContain("self.text.clone()");
  expect(out).toContain("fn read(label: &Label)");
  expect(out).toContain("fn update(label: &mut Label)");
  expect(out).toContain("update(&mut second)");
  expect(out).toContain("append(label)");
});

it("rejects mutation through calls and built-ins on constants", () => {
  expect(() => rust(classes.replace("let second", "const second"))).toThrow(/constant/);
  expect(() => rust("function f(values: int[]) { const xs = values; xs.push(1); }")).toThrow(/constant/);
});

it("distinguishes shadowed bindings", () => {
  const out = rust('let x = "a"; if (true) { let x = "b"; x += "!"; } console.log(x);');
  expect(out).toContain('let x = String::from("a")');
  expect(out).toContain('let mut x = String::from("b")');
});

const strings = `
function extend(s: string) { s += "!"; }
function choose(flag: boolean, s: string): string {
  if (flag) { return s; }
  return s;
}
function combine(a: string, b: string): string {
  console.log(a);
  return b;
}
let word = "hello";
extend(word);
const result = combine(word, word);
console.log(choose(true, result));
`;

it("tracks exclusive returns and borrows held by sibling arguments", () => {
  const out = rust(strings);
  expect(out).toContain("fn extend(s: &mut String)");
  expect(out).toContain("combine(&word, word.clone())");
  expect(out.match(/\.clone\(\)/g)).toHaveLength(1);
});

it("rejects conflicting mutable borrows", () => {
  expect(() => rust('function f(a: string, b: string) { a += b; } let x = "a"; f(x, x);')).toThrow(/conflicting borrows/);
});

it.skipIf(!hasRustc())("runs borrowed and owned calls without Rust warnings", () => {
  for (const [source, stdout] of [[example, "5 5\n"], [classes, "yes yes!\n"], [strings, "hello!\nhello!\n"]] as const) {
    expect(compileAndRun(source)).toMatchObject({ code: 0, stdout, stderr: "", warnings: "" });
  }
});
