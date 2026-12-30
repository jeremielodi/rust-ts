import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());

const LISTS = `
  interface ListOf extends Kind { readonly type: this["T"][]; }
  interface Family<F extends Kind> { make<T>(value: T): Apply<F, T>; len<T>(xs: Apply<F, T>): int; }
  class Lists implements Family<ListOf> {
    make<T>(value: T): T[] { return [value]; }
    len<T>(xs: T[]): int { return xs.length; }
  }
`;

describe("Kind and Apply: generated Rust", () => {
  it("makes the kind a generic associated type", () => {
    const code = rust(LISTS + `
      function both<F extends Kind, M extends Family<F>>(m: M): int { return m.len(m.make(1)) + m.len(m.make("a")); }
      function first<F extends Kind, M extends Family<F>>(m: M): Apply<F, int> { return m.make(1); }
      const l = new Lists();
      console.log(both<ListOf, Lists>(l), first<ListOf, Lists>(l).length);
    `);
    expect(code).toContain("type ListOf<T> = Vec<T>;");
    expect(code).toContain("    type F<T>;\n    fn make<T>(&self, value: T) -> Self::F<T>;\n    fn len<T>(&self, xs: &Self::F<T>) -> i32;");
    expect(code).toContain("    type F<T> = ListOf<T>;\n    fn make<T>(&self, value: T) -> Vec<T> {");
    expect(code).toContain("fn both<M: Family>(m: &M) -> i32 {");
    expect(code).toContain("fn first<M: Family>(m: &M) -> M::F<i32> {");
    expect(code).toContain("first::<Lists>(&l)");
  });

  it("applies a known kind at once", () => {
    const code = rust(LISTS + "const xs: Apply<ListOf, int> = [1, 2];\nconsole.log(xs.length);");
    expect(code).not.toContain("Apply");
    expect(code).toContain("Vec");
  });

  it("leaves a Kind or an Apply of the program alone", () => {
    expect(rust("interface Kind { a: int; }\nconst k: Kind = { a: 1 };\nconsole.log(k.a);")).toContain("struct Kind {");
    expect(rust("class Apply { a: int = 1; }\nconsole.log(new Apply().a);")).toContain("struct Apply {");
  });
});

describe("Kind and Apply: diagnostics", () => {
  const FN = "function f<F extends Kind, M extends Family<F>>(m: M)";
  it.each([
    ["const x: ListOf = [1];", "ListOf is a kind, not the type of a value"],
    ["function f(x: Apply<int, int>): int { return 1; }", "i32 is not a kind"],
    ["function f<F extends Kind>(x: Apply<F, int>): int { return 1; }", "nothing tells what F is here"],
    ["function f<M extends Family<ListOf>>(m: M): int { return 1; }", "Rust cannot fix the kind of a bound: Family<ListOf>"],
    ["function f(m: Family<ListOf>): int { return 1; }", "Family has a kind parameter: it cannot be the type of a value"],
    ["function f<F extends Kind, M extends Family<F>, N extends Family<F>>(m: M, n: N): int { return 1; }",
      "F must be known from a single bound, not from M extends Family and N extends Family"],
    [FN + ": int { let k: Apply<F, int>[] = []; const a = m.make(1); k.push(a); k.push(a); return k.length; }",
      "a value of type Apply<F, ...> is copied here, but nothing is known of it"],
    [FN + ": void { console.log(m.make(1)); }", "a value of type Apply<F, ...> is printed here, but nothing is known of it"],
    [FN + ": int { return 1; }\nconsole.log(f<int, Lists>(new Lists()));", "F expects a kind, not i32"],
    ['interface A extends Kind { readonly type: Apply<B, this["T"]>; }\ninterface B extends Kind { readonly type: Apply<A, this["T"]>; }',
      "the kind A applies itself"],
    ["interface A extends Kind { readonly type: int; }", 'the kind A does not use this["T"]'],
    ['function f(x: this["T"]): int { return 1; }', 'this["T"] is the argument of a kind'],
    ["class A<F extends Kind> { x: int = 1; }", "a kind parameter belongs to an interface, a function or a method"],
    ["class B implements Family<int> { make<T>(v: T): T[] { return [v]; } len<T>(x: T[]): int { return 1; } }", "int is not a kind"],
  ])("%s", (source, message) => {
    expect(compileError(LISTS + source).message).toBe(message);
  });
});

describe("generic methods of interfaces", () => {
  const W = "interface W { w<T>(v: T): int; }\n";
  it("gives the trait the bounds that the implementations need", () => {
    const code = rust(`
      interface Twice { twice<T>(v: T[]): T[]; }
      class C implements Twice { twice<X>(v: X[]): X[] { return [v[0], v[0]]; } }
      class D implements Twice { twice<T>(v: T[]): T[] { return []; } }
      function g<M extends Twice, Q>(m: M, q: Q[]): int { return m.twice(q).length; }
    `);
    expect(code).toContain("fn twice<T>(&self, v: &Vec<T>) -> Vec<T> where T: Clone;");
    expect(code).toContain("fn twice<X>(&self, v: &Vec<X>) -> Vec<X> where X: Clone {");
    expect(code).toContain("fn twice<T>(&self, v: &Vec<T>) -> Vec<T> where T: Clone {");
    expect(code).toContain("fn g<M: Twice, Q: Clone>(m: &M, q: &Vec<Q>) -> i32 {");
  });

  it.each([
    ["class C implements W { w(v: int): int { return v; } }", "W.w has 1 type parameter(s), 0 given"],
    ["interface N { n(): int; }\nclass C implements W { w<T extends N>(v: T): int { return 1; } }", "the type parameter T must have the bounds of T in W.w"],
    ["interface ListOf extends Kind { readonly type: this[\"T\"][]; }\ninterface G<F extends Kind> { g<T>(v: T): Apply<F, T>; }\nfunction f(m: G<ListOf>): int { return 1; }", "G has a kind parameter: it cannot be the type of a value"],
    ["interface V { v(x: int): int; }\nclass C implements V { v<T>(x: int): int { return x; } }", "a generic method cannot implement a non-generic interface method"],
  ])("%s", (source, message) => {
    expect(compileError(W + source).message).toBe(message);
  });
});

describe("Kind and Apply: native", () => {
  native("applies kinds with parameters, nested kinds and other type parameters", async () => {
    const r = compileAndRun(`
      interface PairOf<K> extends Kind { readonly type: [K, this["T"]]; }
      interface BoxOf extends Kind { readonly type: Box<this["T"]>; }
      interface NestOf extends Kind { readonly type: Apply<BoxOf, this["T"][]>; }
      class Box<T> { value: T; constructor(value: T) { this.value = value; } get(): T { return this.value; } }
      interface Store<F extends Kind, Key> { put<V>(key: Key, value: V): Apply<F, V>; size<V>(from: Apply<F, V>): int; }
      class Pairs implements Store<PairOf<string>, string> {
        private made: int = 0;
        put<V>(key: string, value: V): [string, V] { this.made += 1; return [key, value]; }
        size<V>(from: [string, V]): int { return from[0].length + this.made; }
      }
      class Nests implements Store<NestOf, int> {
        put<X>(key: int, value: X): Box<X[]> { let xs: X[] = []; for (let i = 0; i < key; i++) xs.push(value); return new Box<X[]>(xs); }
        size<X>(from: Box<X[]>): int { return from.value.length; }
      }
      function fill<F extends Kind, S extends Store<F, string>>(s: S): int {
        const a = s.put("a", 1);
        const b = s.put("b", "text");
        return s.size(a) + s.size(b);
      }
      class Kit { use<F extends Kind, S extends Store<F, int>>(s: S): int { const made = s.put(2, true); return s.size(made); } }
      let pairs = new Pairs();
      let nests = new Nests();
      const box = nests.put(3, "ab");
      console.log(fill<PairOf<string>, Pairs>(pairs), nests.size(box), box.get().join("+"), new Kit().use<NestOf, Nests>(nests));
    `);
    expect(r.rust).toContain("type PairOf<T, K> = (K, T);");
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "6 3 ab+ab+ab 2\n" });
  });

  native("works through modules", async () => {
    const root = mkdtempSync(join(tmpdir(), "rust-ts kinds "));
    try {
      writeFileSync(join(root, "lists.ts"), LISTS.replace(/^ {2}(interface|class)/gm, "export $1")
        + "export function both<F extends Kind, M extends Family<F>>(m: M): int { return m.len(m.make(1)) + m.len(m.make(\"a\")); }");
      const r = compileAndRun(`
        import { both, Lists, type Family, type ListOf } from "./lists";
        class Twos implements Family<ListOf> {
          make<T>(value: T): T[] { console.log("two"); return [value]; }
          len<T>(xs: T[]): int { return xs.length + 1; }
        }
        console.log(both<ListOf, Lists>(new Lists()), both<ListOf, Twos>(new Twos()));
      `, "release", join(root, "main.ts"));
      expect(r).toMatchObject({ code: 0, warnings: "", stdout: "two\ntwo\n2 4\n" });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  native("gives callbacks to generic functions", async () => {
    const r = compileAndRun(`
      function mapAll<A, B>(xs: A[], f: (a: A) => B): B[] { return xs.map(x => f(x)); }
      function one<A>(x: A, f: (a: A) => int): int { return f(x); }
      function double(v: int): int { return v * 2; }
      function shout(s: string): string { return s.toUpperCase(); }
      const n = 3;
      const names = ["a", "bb"];
      console.log(mapAll([1, 2], v => v * n).join(","), mapAll(names, (s: string): string => s + "!").join(","), one(2.5, d => 1), one("abc", s => s.length));
      console.log(mapAll([1, 2], double).join(","), mapAll(names, shout).join(","), mapAll(names, s => s === "a" ? 1 : 2).join(","));
      console.log(mapAll([1, 2], v => { const w = v + n; return \`\${w}\`; }).join(","));
    `);
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "3,6 a!,bb! 1 3\n2,4 A,BB 1,2\n4,5\n" });
  });

  native("runs the example as Node.js does", async () => {
    const file = "examples/kinds.ts";
    const r = compileAndRun(readFileSync(file, "utf8"), "release", file);
    const node = execFileSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", "examples/async/run.mjs", file], { encoding: "utf8" });
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: node });
  });
});
