import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const example = readFileSync("examples/generics.ts", "utf8");
const native = it.skipIf(!hasRustc());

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
  expect(code).toContain("fn first<T: Clone>(values: &Vec<T>) -> T");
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
