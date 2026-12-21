import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const example = readFileSync("examples/traits.ts", "utf8");

it("separates trait methods from public inherent methods and preserves comments", () => {
  const out = rust(example);
  expect(out).toContain("pub trait Shape {\n    /** Area in square units. */\n    fn area(&self) -> i32;");
  expect(out).toContain("impl Shape for Square {\n    fn area(&self)");
  expect(out).toContain("impl Shape for Rectangle {");
  expect(out).toContain("pub fn perimeter(&self)");
  expect(out).not.toContain("pub side:");
  expect(out).toContain("fn print_area(shape: &dyn Shape)");
  expect(out).toContain("print_area(&square)");
  expect(out).toContain("Vec<Box<dyn Shape>>");
  expect(out).toContain("Box::new(square), // first shape");
  expect(out).not.toContain(".clone()");
});

const mutation = `
interface Step { advance(): int; }
class Fixed implements Step {
  advance(): int { return 7; }
}
class Counter implements Step {
  private value: int = 0;
  advance(): int { this.value += 1; return this.value; }
}
function nextValue(step: Step): int { return step.advance(); }
let fixed = new Fixed();
let counter = new Counter();
console.log(nextValue(fixed), nextValue(counter), nextValue(counter));
`;

it("unifies mutable receivers across all implementations", () => {
  const out = rust(mutation);
  expect(out.match(/fn advance\(&mut self\)/g)).toHaveLength(3);
  expect(out).toContain("fn next_value(step: &mut dyn Step)");
  expect(out).toContain("next_value(&mut counter)");
  expect(() => rust(mutation.replace("let counter", "const counter"))).toThrow(/constant/);
});

const collection = `
interface Named { name(prefix: string): string; }
interface Numbered { id(): int; }
class Entry implements Named, Numbered {
  name(prefix: string): string { return prefix + "entry"; }
  id(): int { return 42; }
}
function show(item: Named) { console.log(item.name("my ")); }
function count(items: Named[]): int { return items.length; }
const entry = new Entry();
console.log(entry.id());
const named: Named = entry;
show(named);
let names: Named[] = [];
names.push(named);
console.log(count(names));
`;

it.skipIf(!hasRustc())("borrows a boxed trait and moves it into a vector", () => {
  const result = compileAndRun(collection);
  expect(result).toMatchObject({ stdout: "42\nmy entry\n1\n", code: 0, warnings: "" });
  expect(result.rust).toContain("show(named.as_ref())");
  expect(result.rust).toContain("names.push(named)");
  expect(result.rust).not.toContain(".clone()");
});

it.each([
  ["interface Bad { n: int; f(): void; }", /mix/],
  ["class A implements Missing {}", /not a trait/],
  ["interface T { f(): int; } class A implements T {}", /missing/],
  ["interface T { f(): int; } class A implements T { f(): string { return 'x'; } }", /incompatible/],
  ["interface T { f(): int; } class A implements T { private f(): int { return 0; } }", /public/],
  ["interface T { f(): int; } class A {} const xs: T[] = [new A()];", /does not implement/],
  ["class A { private n: int = 1; } console.log(new A().n);", /private/],
  ["class A { private f(): void {} } new A().f();", /private/],
  ["class A { private constructor() {} } const a = new A();", /private/],
  ["interface T { f(): void; } class A implements T { f(): void {} } const v: T = new A(); const other = v; v.f();", /copy/],
])("rejects %s", (source, error) => {
  expect(() => rust(source)).toThrow(error);
});

it.skipIf(!hasRustc())("dispatches to both Rust implementations without warnings", () => {
  expect(compileAndRun(example)).toMatchObject({ stdout: "9\n20\n2\n", code: 0, warnings: "" });
  expect(compileAndRun(mutation)).toMatchObject({ stdout: "7 1 2\n", code: 0, warnings: "" });
});
