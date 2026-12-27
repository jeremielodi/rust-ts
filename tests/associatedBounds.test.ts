// P7-2e: bounds with type arguments, for associated types and generic traits.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { parse } from "../src/parser.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const native = it.skipIf(!hasRustc());

const SOURCE = `/** @associatedType Item */
interface Source<Item> { read(): Item; }
class Counter implements Source<int> {
  private count: int = 0;
  read(): int { this.count += 1; return this.count; }
}
class Repeat<T> implements Source<T> {
  item: T;
  constructor(item: T) { this.item = item; }
  read(): T { return this.item; }
}
class Meter<S extends Source<int>> {
  source: S;
  constructor(source: S) { this.source = source; }
  get(): int { return this.source.read(); }
}
function sum<S extends Source<int>>(source: S): int { return source.read() + source.read(); }
`;

it("keeps the type arguments of a bound", () => {
  const [fn] = parse("function f<T, S extends Source<T> & Named>(s: S): T { return s.read(); }").body;
  expect(fn).toMatchObject({ typeParams: [{ name: "T" }, {
    name: "S", bounds: ["Source", "Named"], boundTypes: [{ kind: "TypeRef", name: "Source", args: [{ name: "T" }] }, undefined],
  }] });
});

it("binds associated types by name and generic traits by position", () => {
  const out = rust(SOURCE + `
    interface Repository<T> { find(id: int): T; }
    function first<T, S extends Source<T>>(source: S): T { return source.read(); }
    function get<R extends Repository<string>>(repo: R): string { return repo.find(1); }
    class Reader { twice<S extends Source<int>>(source: S): int { return source.read() * 2; } }
    let c = new Counter();
    console.log(sum(c), first(c), new Reader().twice(c));
  `);
  expect(out).toContain("fn sum<S: Source<Item = i32>>(source: &mut S) -> i32");
  expect(out).toContain("fn first<T, S: Source<Item = T>>(source: &mut S) -> T");
  expect(out).toContain("fn get<R: Repository<String>>(repo: &R) -> String");
  expect(out).toContain("impl<S: Source<Item = i32>> Meter<S>");
  expect(out).toContain("fn twice<S: Source<Item = i32>>(&self, source: &mut S) -> i32");
  // T is inferred from the implementation of Counter.
  expect(out).toContain("first::<i32, Counter>(&mut c)");
});

it.each([
  ['let r = new Repeat<string>("x"); console.log(sum(r));', "Repeat<String> implements Source<String>, not Source<i32>"],
  ['console.log(sum<Repeat<string>>(new Repeat<string>("x")));', "Repeat<String> implements Source<String>, not Source<i32>"],
  ['let m = new Meter(new Repeat<string>("x")); console.log(m.get());', "Repeat<String> implements Source<String>, not Source<i32>"],
  ["function g(m: Meter<Repeat<string>>): int { return m.get(); }", "Repeat<String> implements Source<String>, not Source<i32>"],
  ["function f<S extends Source>(s: S): int { return 1; }", "generic trait bounds require type arguments"],
  ["function f<S extends Source<int> & Source<string>>(s: S): int { return 1; }", "duplicate bound Source"],
  ["function f<S extends Source<int, int>>(s: S): int { return 1; }", "type Source expects 1 type argument(s), 2 given"],
])("diagnoses %s", (body, error) => {
  expect(() => rust(SOURCE + body)).toThrow(error);
});

native("runs generic functions and classes on the implementation of their argument", () => {
  const r = compileAndRun(SOURCE + `
    function outer<S extends Source<int>>(source: S): int { return sum(source) * 10; }
    function first<T, S extends Source<T>>(source: S): T { return source.read(); }
    let c = new Counter();
    console.log(outer(c), first(c));
    let m = new Meter(new Counter());
    console.log(m.get(), m.get());
    let r = new Repeat<string>("hi");
    console.log(first(r));
  `);
  expect(r).toMatchObject({ warnings: "", code: 0, stdout: "30 3\n1 2\nhi\n" });
});

native("bounds field interfaces and associated types with type arguments", () => {
  const r = compileAndRun(SOURCE + `
    interface Holder<S extends Source<int>> { source: S; }
    interface Repo<T> { get(): T; }
    class Fixed implements Repo<int> { get(): int { return 5; } }
    /** @associatedType Store */
    interface Shop<Store extends Repo<int>> { store(): Store; }
    class Market implements Shop<Fixed> { store(): Fixed { return new Fixed(); } }
    let h: Holder<Counter> = { source: new Counter() };
    console.log(h.source.read(), new Market().store().get(), sum(new Repeat<int>(4)));
  `);
  expect(r.rust).toContain("struct Holder<S> {");
  expect(r.rust).toContain("type Store: Repo<i32>;");
  expect(r).toMatchObject({ code: 0, stdout: "1 5 8\n" });
});

native("prints what Node.js prints for the example", () => {
  const file = "examples/associatedBounds.ts";
  const node = execFileSync(process.execPath, ["--import", "tsx", file], { encoding: "utf8" });
  const r = compileAndRun(readFileSync(file, "utf8"));
  expect(r.rust).toContain("fn title_of<R: Repository<Book>>(repo: &R, id: i32) -> String");
  expect(r).toMatchObject({ warnings: "", code: 0, stdout: node });
});
