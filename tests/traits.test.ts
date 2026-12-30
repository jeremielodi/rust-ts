import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const example = readFileSync("examples/traits.ts", "utf8");

it.skipIf(!hasRustc())("shares one borrowed method between two traits and concrete calls", () => {
  const r = compileAndRun(`
    interface Left { title(i: int): string; }
    interface Right { title(i: int): string; }
    class Both implements Left, Right {
      names: string[] = ["one", "two"];
      title(i: int): string { return this.names[i]; }
    }
    function left(x: Left): void { console.log(x.title(0).toUpperCase()); }
    function right(x: Right): void { console.log(x.title(1)); }
    const a = new Both();
    left(a);
    right(a);
    const saved = a.title(0);
    console.log(saved);
  `);
  expect(r.rust.match(/fn title\(&self, .*\) -> &str/g)).toHaveLength(5);
  expect(r.rust.match(/Self::title\(self, arg0\)/g)).toHaveLength(2);
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "ONE\ntwo\none\n" });
});

it.skipIf(!hasRustc())("propagates ownership through overlapping trait implementations", () => {
  const r = compileAndRun(`
    interface Left { title(): string; }
    interface Right { title(): string; }
    class Both implements Left, Right {
      name: string = "one";
      title(): string { return this.name; }
    }
    class Fresh implements Right {
      title(): string { return "two".toUpperCase(); }
    }
    function left(x: Left): void { console.log(x.title().toUpperCase()); }
    function right(x: Right): void { console.log(x.title()); }
    left(new Both());
    right(new Fresh());
  `);
  expect(r.rust.match(/fn title\(&self\) -> String/g)).toHaveLength(6);
  expect(r).toMatchObject({ code: 0, stdout: "ONE\nTWO\n" });
});

it("rejects incompatible signatures for a shared method", () => {
  expect(() => rust(`
    interface Left { title(): string; }
    interface Right { title(): int; }
    class Both implements Left, Right { title(): string { return "one"; } }
  `)).toThrow(/signature incompatible with Right.title/);
});

it.skipIf(!hasRustc())("borrows associated items through specialized bounds and trait objects", () => {
  const r = compileAndRun(`
    interface Row { name: string; }
    /** @associatedType Item */
    interface Source<Item> { read(): Item; }
    class Rows implements Source<Row> {
      rows: Row[] = [{ name: "one" }];
      read(): Row { return this.rows[0]; }
    }
    class Text implements Source<string> {
      text: string = "two";
      read(): string { return this.text; }
    }
    function show<S extends Source<Row>>(s: S): void { console.log(s.read().name); }
    const rows = new Rows();
    show(rows);
    const text: Source<string> = new Text();
    console.log(text.read().toUpperCase());
    const saved = rows.read();
    console.log(saved.name);
  `);
  expect(r.rust).toContain("fn read(&self) -> &Self::Item;");
  expect(r.rust).toContain("fn read(&self) -> &Row");
  expect(r.rust).toContain("fn read(&self) -> &String");
  expect(r.rust).toContain("rows.read().clone()");
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "one\nTWO\none\n" });
});

it.skipIf(!hasRustc())("keeps the associated result owned when one implementation builds it", () => {
  const r = compileAndRun(`
    /** @associatedType Item */
    interface Source<Item> { read(): Item; }
    class Text implements Source<string> {
      text: string = "one";
      read(): string { return this.text; }
    }
    class Fresh implements Source<string> {
      read(): string { return "two".toUpperCase(); }
    }
    function show(s: Source<string>): void { console.log(s.read().toUpperCase()); }
    show(new Text());
    show(new Fresh());
  `);
  expect(r.rust).toContain("fn read(&self) -> Self::Item;");
  expect(r.rust.match(/fn read\(&self\) -> String/g)).toHaveLength(2);
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "ONE\nTWO\n" });
});

it.skipIf(!hasRustc())("emits an associated type and a mutable trait object binding", () => {
  const r = compileAndRun(readFileSync("examples/associatedTypes.ts", "utf8"));
  expect(r.rust).toContain("fn read(&mut self) -> Self::Item;");
  expect(r.rust).toContain("impl Source for Counter {\n    type Item = i32;");
  expect(r.rust).toContain("&mut impl Source<Item = i32>");
  expect(r).toMatchObject({ warnings: "", code: 0, stdout: "3\n" });
});

it.skipIf(!hasRustc())("combines positional arguments, projections and boxed trait objects", () => {
  const r = compileAndRun(`
    /**
     * @associatedType Output
     * @associatedType Input
     */
    interface Mapper<Output, Key, Input> {
      apply(key: Key, item: Input): Output[];
    }
    class Repeat implements Mapper<string, int, string> {
      apply(key: int, item: string): string[] { return [item, item]; }
    }
    const mapper: Mapper<string, int, string> = new Repeat();
    console.log(mapper.apply(1, "hello")[0]);
  `);
  expect(r.rust).toContain("trait Mapper<Key>");
  expect(r.rust).toContain("item: Self::Input) -> Vec<Self::Output>");
  expect(r.rust).toContain("impl Mapper<i32> for Repeat");
  expect(r.rust).toContain("Box<dyn Mapper<i32, Output = String, Input = String>>");
  expect(r.stdout).toBe("hello\n");
});

it.each([
  ["/** @associatedType Other */ interface Read<Item> { get(): Item; }", /must name an interface type parameter/],
  ["/** @associatedType Item */ interface Row<Item> { value: Item; }", /interface of methods/],
  ["/** @associatedType Item\n * @associatedType Item */ interface Read<Item> { get(): Item; }", /duplicate @associatedType/],
  ["/** @associatedType Item */ interface Read<Item> { get(): Item; } class A implements Read<int> { get(): string { return 'a'; } }", /signature incompatible/],
])("diagnoses associated type errors in %s", (source, error) => {
  expect(() => rust(source)).toThrow(error);
});

it.skipIf(!hasRustc())("dispatches a mutable generic repository through a trait object", () => {
  const r = compileAndRun(readFileSync("examples/genericTraits.ts", "utf8"));
  expect(r.rust).toContain("impl Repository<User> for Users");
  expect(r.rust).toContain("repo: &mut impl Repository<User>");
  expect(r).toMatchObject({ code: 0, stdout: "Ada\n", warnings: "" });
});

it.skipIf(!hasRustc())("specializes boxed trait objects and a generic implementation", () => {
  const r = compileAndRun(`
    interface Read<T> { get(): T; }
    class Cell<U> implements Read<U> {
      item: U;
      constructor(item: U) { this.item = item; }
      get(): U { return this.item; }
    }
    const text: Read<string> = new Cell("Ada");
    const count: Read<int> = new Cell(42);
    console.log(text.get().toUpperCase(), count.get());
  `);
  expect(r.rust).toContain("impl<U> Read<U> for Cell<U>");
  expect(r.rust).toContain("fn get(&self) -> &U");
  expect(r).toMatchObject({ code: 0, stdout: "ADA 42\n", warnings: "" });
});

const converter = `
  interface Converter<A, B> { convert(value: A): B; }
  class Length implements Converter<string, int> {
    convert(value: string): int { return value.length; }
  }
`;

it.skipIf(!hasRustc())("specializes the argument and result independently", () => {
  const r = compileAndRun(converter + `
    function size(c: Converter<string, int>): int { return c.convert("abc"); }
    console.log(size(new Length()));
  `);
  expect(r).toMatchObject({ code: 0, stdout: "3\n", warnings: "" });
});

it.each([
  ["class Bad implements Converter<string> {}", /expects 2 type argument/],
  ["class Bad implements Converter<int, int> { convert(x: string): int { return 0; } }", /incompatible/],
  ["const c: Converter<int, string> = new Length();", /does not implement Converter/],
  ["function f(c: Converter<string, int>): int { return c.convert(42); }", /mismatched types/],
])("diagnoses generic trait errors in %s", (source, error) => {
  expect(() => rust(converter + source)).toThrow(error);
});

it("separates trait methods from public inherent methods and preserves comments", () => {
  const out = rust(example);
  expect(out).toContain("pub trait Shape {\n    /** Area in square units. */\n    fn area(&self) -> i32;");
  expect(out).toContain("impl Shape for Square {\n    fn area(&self)");
  expect(out).toContain("impl Shape for Rectangle {");
  expect(out).toContain("pub fn perimeter(&self)");
  expect(out).not.toContain("pub side:");
  expect(out).toContain("fn print_area(shape: &impl Shape)");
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
  expect(out).toContain("fn next_value(step: &mut impl Step)");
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
