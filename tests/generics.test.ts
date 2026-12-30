import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const example = readFileSync("examples/generics.ts", "utf8");
const native = it.skipIf(!hasRustc());

native("combines method interfaces on functions, methods and field interfaces", () => {
  const r = compileAndRun(readFileSync("examples/multipleBounds.ts", "utf8"));
  expect(r.rust).toContain("fn describe<T: Named + Scored>");
  expect(r.rust).toContain("fn show<T: Named + Scored>");
  expect(r).toMatchObject({ warnings: "", code: 0, stdout: "Ada: 42\n" });
});

const bounds = `
  interface A { a(): int; }
  interface B { b(): int; }
  class OnlyA implements A { a(): int { return 1; } }
  interface Row<T extends A & B> { item: T; }
  function total<T extends A & B>(x: T): int { return x.a() + x.b(); }
`;

native("validates class constraints and forwards them through generic annotations", () => {
  const r = compileAndRun(bounds + `
    class Both implements A, B { a(): int { return 1; } b(): int { return 2; } }
    class Pair<T extends A & B> {
      row: Row<T>;
      constructor(row: Row<T>) { this.row = row; }
      sum(): int { return total(this.row.item); }
    }
    const row: Row<Both> = { item: new Both() };
    const pair = new Pair(row);
    console.log(pair.sum());
  `);
  expect(r.stdout).toBe("3\n");
});

it.each([
  ["total(new OnlyA());", /OnlyA does not implement B/],
  ["total<OnlyA>(new OnlyA());", /OnlyA does not implement B/],
  ["const row: Row<OnlyA> = { item: new OnlyA() };", /OnlyA does not implement B in Row/],
  ["function f<X extends A>(row: Row<X>): void {}", /X does not implement B/],
  ["function f<X extends A & Missing>(x: X): void {}", /method interface for bound Missing/],
  ["interface C { a(): int; } function f<X extends A & C>(x: X): void {}", /ambiguous method a/],
  ["function f<X extends A | B>(x: X): void {}", /must name a method interface/],
])("checks every bound in %s", (source, error) => {
  expect(() => rust(bounds + source)).toThrow(error);
});

native("combines class and method parameters with explicit and inferred calls", () => {
  const r = compileAndRun(readFileSync("examples/genericMethods.ts", "utf8"));
  expect(r.rust).toContain("fn with_value<V>(&self, value: V) -> Entry<K, V> where K: Clone");
  expect(r.rust).toContain("Lists::first::<String>");
  expect(r).toMatchObject({ warnings: "", code: 0, stdout: "score 42 READY\nAda\n" });
});

native("propagates generic method bounds through a generic caller and this", () => {
  const r = compileAndRun(`
    class Reader {
      read<U>(items: U[]): U { return this.first<U>(items); }
      first<T>(items: T[]): T { return items[0]; }
    }
    function read<V>(items: V[]): V {
      const reader = new Reader();
      return reader.read(items);
    }
    console.log(read(["Ada"]));
  `);
  expect(r.stdout).toBe("Ada\n");
  expect(r.rust).toContain("fn read<V: Clone>");
});

native("checks method constraints and specializes a static generic result", () => {
  const r = compileAndRun(`
    interface Scored { score(): int; }
    class Player implements Scored { score(): int { return 5; } }
    class Scores {
      static total<T extends Scored>(item: T): int { return item.score(); }
    }
    console.log(Scores.total(new Player()));
  `);
  expect(r.stdout).toBe("5\n");
});

it("supports awaited generic methods", () => {
  const code = rust(`
    class Store { async read<T>(x: T): Promise<T> { return x; } }
    async function main(): Promise<void> {
      const store = new Store();
      const value = await store.read<string>("ok");
      console.log(value.toUpperCase());
    }
  `);
  expect(code).toContain("async fn read<T>");
  expect(code).toContain("store.read::<String>");
});

it.each([
  ["class A { f<T>(x:T):T {return x;} } const a=new A(); a.f<int,string>(1);", /expected 1 type argument/],
  ["class A { f<T>(x:T):T {return x;} } const a=new A(); a.f<int>(true);", /mismatched types/],
  ["class A { f():int {return 1;} } const a=new A(); a.f<int>();", /not generic/],
  ["interface S { score():int; } class A { static f<T extends S>(x:T):int {return x.score();} } A.f(1);", /does not implement/],
  ["class A<K> { key:K; constructor(k:K){this.key=k;} f<K>(x:K):K {return x;} }", /type parameter conflicts/],
  ["class A<K> { key:K; constructor(k:K){this.key=k;} static f<T>(x:T):T {return x;} }", /static generic method/],
])("diagnoses generic method errors in %s", (source, error) => {
  expect(() => rust(source)).toThrow(error);
});

native("specializes nested field interfaces and generic return values", () => {
  const r = compileAndRun(readFileSync("examples/genericInterfaces.ts", "utf8"));
  expect(r.rust).toContain("struct Entry<K, V>");
  expect(r.rust).toContain("Page::<Entry<i32, String>>");
  expect(r).toMatchObject({ warnings: "", code: 0, stdout: "7 Ada cursor\n42 end\n" });
});

native("keeps optional fields distinct across instantiations and writes", () => {
  const r = compileAndRun(`
    interface Slot<T> { item?: T; }
    let a: Slot<string> = {};
    const b: Slot<int> = { item: 7 };
    a.item = "ready";
    console.log(a.item ?? "empty", b.item ?? 0);
  `);
  expect(r.stdout).toBe("ready 7\n");
});

it.each([
  ["interface Slot<T> { item: T; } const a: Slot<int> = { item: true };", /Slot.item: expected i32/],
  ["interface Slot<T> { item: T; } let a: Slot<int> = { item: 1 }; a.item = false;", /Slot.item: expected i32/],
  ["interface Slot<T> { item: T; } const a: Slot = { item: 1 };", /expects 1 type argument/],
  ["interface Slot<T> { item: string; }", /unused interface type parameter/],
  ["interface Slot<T> { get(): int; }", /unused interface type parameter/],
])("diagnoses generic field interface errors in %s", (source, error) => {
  expect(() => rust(source)).toThrow(error);
});

native("passes inferred Clone requirements to a concrete type declared after the caller", () => {
  const r = compileAndRun(`
    function read(rows: Row[]): Row { return first(rows); }
    function first<T>(items: T[]): T { return items[0]; }
    interface Row { id: int; }
    const rows: Row[] = [{ id: 7 }];
    console.log(read(rows).id);
  `);
  expect(r.rust).toContain("#[derive(Clone)]\nstruct Row");
  expect(r.stdout).toBe("7\n");
});

it("keeps one generic definition with static trait dispatch", () => {
  const code = rust(example);
  expect(code).toContain("fn identity<T>(value: T) -> T");
  expect(code).toContain("fn first<'a, T>(values: &'a Vec<T>) -> &'a T");
  expect(code).toContain("fn bonus<T: Scored>(player: &T)");
  expect(code).toContain("struct Pair<A, B>");
  expect(code).toContain("Pair::<i32, String>::new");
  expect(code).not.toContain("dyn Scored");
});

native("infers constructor arguments, member types and trait bounds", () => {
  expect(compileAndRun(example)).toMatchObject({ code: 0, warnings: "", stdout: "7 ADA\n42 3\n" });
});

native("propagates inferred constraints through forward calls", () => {
  const result = compileAndRun(`
    function read<U>(holder: Holder<U>): U { return holder.get(); }
    function equal<T>(a: T, b: T): boolean { return a === b; }
    class Holder<T> {
      value: T;
      constructor(value: T) { this.value = value; }
      get(): T { return first([this.value]); }
    }
    function first<V>(xs: V[]): V { return xs[0]; }
    const h = new Holder("Ada");
    console.log(read(h), equal("a", "b"));
  `);
  expect(result.rust).toContain("fn read<U: Clone>");
  expect(result.rust).toContain("impl<T> Holder<T>");
  expect(result.stdout).toBe("Ada false\n");
});

const cell = `
  class Cell<T> {
    value: T;
    constructor(value: T) { this.value = value; }
    get(): T { return this.value; }
    set(value: T): void { this.value = value; }
  }
`;

native("specializes nested types and preserves strings across moves", () => {
  const result = compileAndRun(cell + `
    function wrap<T>(x: T): Cell<T> { return new Cell<T>(x); }
    function read<T>(c: Cell<T>): T { return c.value; }
    let names: Cell<string[]> = new Cell<string[]>(["Ada"]);
    names.set(["Grace", "Linus"]);
    const text = "hello";
    const copy = wrap(text);
    console.log(names.get().join(), names.value.length, text, read(copy), copy.get());
  `);
  expect(result.stdout).toBe("Grace,Linus 2 hello hello hello\n");
});

native("scopes parameters and resolves a constrained class", () => {
  const result = compileAndRun(`
    interface SizedValue { size(): int; }
    class UnitValue implements SizedValue { size(): int { return 1; } }
    class Holder<T extends SizedValue> {
      value: T;
      constructor(value: T) { this.value = value; }
      size(): int { return this.value.size(); }
    }
    function count<T>(values: T[]): int { return values.length; }
    function empty<T>(): T[] { return []; }
    const h = new Holder(new UnitValue());
    const xs: int[] = empty();
    console.log(h.size(), count(xs), count<string>([]));
  `);
  expect(result.stdout).toBe("1 0 0\n");
});

it.each([
  ["function id<T>(x: T): T {return x;} id<int>('bad');", /mismatched/],
  ["function f<T>(a: T,b: T): T {return a;} f(1,true);", /mismatched/],
  ["function f<T>(): T[] { return []; } const x = f();", /cannot infer/],
  ["function f<T>(x: T): T {return x;} f<int,int>(1);", /type argument/],
  ["function f(x: int): int {return x;} f<int>(1);", /not generic/],
  ["function f<T>(a:T): T {return a;} const x:T = 2;", /unknown type/],
  ["function f<T extends Missing>(x:T): T { return x; }", /method interface/],
  ["interface X { m(): int; } function f<T extends X>(x:T): int {return x.m();} f(1);", /does not implement/],
  [cell + "const c = new Cell<string>(1);", /mismatched/],
  [cell + "let c = new Cell(1); c.set('x');", /mismatched/],
  [cell + "const c: Cell = new Cell(1);", /type argument/],
])("diagnoses %s", (source, error) => {
  expect(() => rust(source)).toThrow(error);
});
