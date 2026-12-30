// P8-3 follow-ups: operator bounds on classes, interfaces, generators and methods of interfaces, and Index as a bound.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileAndRun, compileError, hasRustc, runRust, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());
const V = "class V implements Add<V, V> { n: int; constructor(n: int) { this.n = n; } add(o: V): V { return new V(this.n + o.n); } }\n";
const READ = "class Read implements Index<int, int> { xs: int[] = [1]; get(i: int): int { return this.xs[i]; } }\n";

const classes = `class V implements Add<V, V>, AddAssign<V> { n: int; tag: string; constructor(n: int, tag: string) { this.n = n; this.tag = tag; } add(o: V): V { return new V(this.n + o.n, this.tag + o.tag); } addAssign(o: V): void { this.n += o.n; } }
interface Total<T> { result(): T; }
class Sum<T extends Add<T, T>> implements Total<T> { private total: T; count: int = 0; constructor(zero: T) { this.total = zero; }
  push(x: T): void { this.total = this.total.add(x); this.count++; }
  result(): T { return this.total; }
  merge(o: Sum<T>): Sum<T> { let s = new Sum<T>(this.total.add(o.total)); s.count = this.count + o.count; return s; } }
class Acc<T extends AddAssign<T>> { v: T; constructor(v: T) { this.v = v; } all(xs: T[]): void { for (const x of xs) this.v.addAssign(x); } }
function run<T extends Add<T, T>>(xs: T[], zero: T): Sum<T> { let s = new Sum<T>(zero); for (const x of xs) s.push(x); return s; }
const xs = [new V(1, "a"), new V(2, "b"), new V(3, "c")];
const s = run(xs, new V(0, "z"));
const m = s.merge(s);
console.log(s.result().n, s.result().tag, s.count, m.result().tag, m.count);
let a = new Acc<V>(new V(5, "k")); a.all(xs); console.log(a.v.n);
`;
const indexed = `class Row<T> implements Index<int, T> { items: T[]; constructor(items: T[]) { this.items = items; } get(i: int): T { return this.items[i]; } set(i: int, v: T): void { this.items[i] = v; } }
class RO implements Index<int, string> { items: string[] = ["x", "y"]; get(i: int): string { return this.items[i]; } }
class M implements IndexMut<int, int> { items: int[] = [1, 2]; get(i: int): int { return this.items[i]; } set(i: int, v: int): void { this.items[i] = v; } }
class Env implements Index<string, string> { map: Map<string, string> = new Map([["home", "/root"]]); get(k: string): string { return this.map.get(k)!; } }
function first<V, T extends Index<int, V>>(t: T): V { return t.get(0); }
function text<T extends Index<int, string>>(t: T, i: int): string { return t.get(i) + "!"; }
function swap<T extends IndexMut<int, int>>(t: T, a: int, b: int): void { const x = t.get(a); t.set(a, t.get(b)); t.set(b, x); t.set(a, t.get(a) + 10); }
function home<T extends Index<string, string>>(t: T, k: string): string { return t.get(k) + t.get("home"); }
class View<T extends Index<int, string>> { inner: T; constructor(inner: T) { this.inner = inner; } at(i: int): string { return this.inner.get(i); } }
let r = new Row<int>([1, 2, 3]); let m = new M(); swap(r, 0, 2); swap(m, 0, 1);
console.log(r.get(0), r.get(2), m.get(0), m.get(1), first<int, Row<int>>(r), text(new RO(), 1), text(new Row<string>(["q"]), 0));
console.log(home(new Env(), "home"), new View(new RO()).at(0));
`;
const methods = `class V implements Add<V, V> { n: int; constructor(n: int) { this.n = n; } add(o: V): V { return new V(this.n + o.n); } }
function* scan<T extends Add<T, T>>(xs: T[], zero: T): Generator<T> { let sum = zero; for (const x of xs) { sum = sum.add(x); yield sum; } }
interface Engine { name(): string; sum<T extends Add<T, T>>(xs: T[], zero: T): T; }
class Left implements Engine { name(): string { return "left"; } sum<T extends Add<T, T>>(xs: T[], zero: T): T { let s = zero; for (const x of xs) s = s.add(x); return s; } }
class Twice implements Engine { name(): string { return "twice"; } sum<U extends Add<U, U>>(xs: U[], zero: U): U { let s = zero; for (const x of xs) s = s.add(x).add(x); return s; } }
function go<E extends Engine>(e: E, xs: V[]): int { return e.sum(xs, new V(0)).n; }
const xs = [new V(1), new V(2), new V(3)];
for (const v of scan(xs, new V(10))) console.log(v.n);
const all: Engine[] = [new Left(), new Twice()];
for (const e of all) console.log(e.name(), e.sum(xs, new V(0)).n);
console.log(go(new Left(), xs), go(new Twice(), xs));
class Series<T extends Add<T, T>> { xs: T[]; constructor(xs: T[]) { this.xs = xs; } *sums(zero: T): Generator<T> { let s = zero; for (const x of this.xs) { s = s.add(x); yield s; } } }
for (const v of new Series<V>(xs).sums(new V(0))) console.log(v.n);
`;
const traits = `class V implements Add<V, V>, Mul<double, V> { n: double; constructor(n: double) { this.n = n; } add(o: V): V { return new V(this.n + o.n); } mul(k: double): V { return new V(this.n * k); } }
abstract class Shape<T extends Add<T, T>> { abstract a(): T; abstract b(): T; both(): T { return this.a().add(this.b()); } }
class Two<T extends Add<T, T>> extends Shape<T> { x: T; constructor(x: T) { super(); this.x = x; } a(): T { return this.x; } b(): T { return this.x; } }
interface Pair<T extends Add<T, T>> { left: T; right: T; }
interface Folder<T extends Add<T, T>> { fold(xs: T[]): T; }
class F1 implements Folder<V> { fold(xs: V[]): V { return xs[0].add(xs[1]); } }
class Guard<T extends Add<T, T>> { v: T; constructor(v: T) { this.v = v; } twice(): T { return this.v.add(this.v); } [Symbol.dispose](): void { console.log("bye"); } }
class Bag<T extends Add<T, T> & Mul<double, T>> implements Iterable<T> { xs: T[]; constructor(xs: T[]) { this.xs = xs; } scaled(k: double): T[] { return this.xs.map(x => x.mul(k).add(x)); } [Symbol.iterator](): Iterator<T> { return this.xs[Symbol.iterator](); } }
function sum<T extends Add<T, T>>(p: Pair<T>): T { return p.left.add(p.right); }
console.log(new Two<V>(new V(4)).both().n, sum<V>({ left: new V(1), right: new V(2) }).n, new F1().fold([new V(3), new V(4)]).n);
{ using g = new Guard<V>(new V(2)); console.log(g.twice().n); }
console.log(new Bag<V>([new V(2)]).scaled(3)[0].n);
`;
const nested = `class Mat<T extends Add<T, T>> implements Index<int, T>, Add<Mat<T>, Mat<T>> { xs: T[]; constructor(xs: T[]) { this.xs = xs; } get(i: int): T { return this.xs[i]; } set(i: int, v: T): void { this.xs[i] = v; }
  add(o: Mat<T>): Mat<T> { let r: T[] = []; for (let i = 0; i < this.xs.length; i++) r.push(this.xs[i].add(o.xs[i])); return new Mat<T>(r); } }
class N implements Add<N, N> { n: int; constructor(n: int) { this.n = n; } add(o: N): N { return new N(this.n + o.n); } }
function double<T extends Add<T, T>>(a: T): T { return a.add(a); }
function bump<T extends Index<int, int> & Add<T, T>>(a: T): int { return a.add(a).get(0); }
class Row implements Index<int, int>, Add<Row, Row> { v: int[]; constructor(v: int[]) { this.v = v; } get(i: int): int { return this.v[i]; } add(o: Row): Row { return new Row([this.v[0] + o.v[0]]); } }
let m = new Mat<N>([new N(1), new N(2)]); m.set(0, new N(5));
console.log(double(m).get(0).n, double(double(m)).get(1).n, bump(new Row([4])));
class Smooth<T extends Add<T, T>> { last: T | undefined = undefined; feed(x: T): T { const r = this.last; this.last = x; if (r !== undefined) return r.add(x); return x; } }
let sm = new Smooth<N>(); sm.feed(new N(1)); console.log(sm.feed(new N(2)).n);
`;
const combined = `class N implements Add<N, N>, Sub<N, N>, AddAssign<N> { n: int; constructor(n: int) { this.n = n; } add(o: N): N { return new N(this.n + o.n); } sub(o: N): N { return new N(this.n - o.n); } addAssign(o: N): void { this.n += o.n; } }
class Track<T extends AddAssign<T> & Sub<T, T>> implements AddAssign<Track<T>> { v: T; constructor(v: T) { this.v = v; } addAssign(o: Track<T>): void { this.v.addAssign(o.v); } gap(o: Track<T>): T { return this.v.sub(o.v); } }
let a = new Track<N>(new N(5)), b = new Track<N>(new N(2)); a.addAssign(b); console.log(a.v.n, a.gap(b).n);
interface Source<T> { at(i: int): T; }
class Table<T, S extends Index<int, T> & Source<T>> { s: S; extra: T[] = []; constructor(s: S) { this.s = s; } pick(i: int): T { return this.s.get(i); } other(i: int): T { return this.s.at(i); } }
class Names implements Index<int, string>, Source<string> { xs: string[] = ["a", "b"]; get(i: int): string { return this.xs[i]; } at(i: int): string { return this.xs[i] + "?"; } }
let t = new Table<string, Names>(new Names()); console.log(t.pick(1), t.other(0));
class Cache<T extends Add<T, T>> { m: Map<string, T> = new Map<string, T>(); put(k: string, v: T): void { const old = this.m.get(k); this.m.set(k, old === undefined ? v : old.add(v)); } }
let c = new Cache<N>(); c.put("k", new N(1)); c.put("k", new N(6)); console.log(c.m.get("k")!.n);
`;
const OPS = `export class V implements Add<V, V> { n: int; constructor(n: int) { this.n = n; } add(o: V): V { return new V(this.n + o.n); } }
export class Sum<T extends Add<T, T>> { total: T; constructor(z: T) { this.total = z; } push(x: T): void { this.total = this.total.add(x); } }
export class Grid implements Index<int, double> { cells: double[] = [1, 2, 3]; get(i: int): double { return this.cells[i]; } set(i: int, v: double): void { this.cells[i] = v; } }
export function* steps<T extends Add<T, T>>(a: T, n: int): Generator<T> { let s = a; for (let i = 0; i < n; i++) { yield s; s = s.add(a); } }
export function clear<T extends IndexMut<int, double>>(t: T, n: int): void { for (let i = 0; i < n; i++) t.set(i, 0); }
`;
const MAIN = `import { clear, Grid, steps, Sum, V } from "./ops";
class Holder { s: Sum<V>; constructor() { this.s = new Sum<V>(new V(0)); } }
function extra<T extends Add<T, T>>(s: Sum<T>, x: T): void { s.push(x); s.push(x); }
let h = new Holder(); h.s.push(new V(3)); extra(h.s, new V(4)); console.log(h.s.total.n);
for (const v of steps(new V(2), 3)) console.log(v.n);
let g = new Grid(); clear(g, 2); console.log(g.get(0) + g.get(1) + g.get(2));
`;

describe("operator bounds on types", () => {
  it("repeat the clause on each impl block, and leave the struct alone", () => {
    const code = rust(classes);
    expect(code).toContain("struct Sum<T> {");
    expect(code).toContain("impl<T> Sum<T> where for<'a> &'a T: std::ops::Add<&'a T, Output = T> {");
    expect(code).toContain("impl<T: Clone> Total<T> for Sum<T> where for<'a> &'a T: std::ops::Add<&'a T, Output = T> {");
    expect(code).toContain("self.total = &self.total + x;");
  });

  it("write Index and IndexMut on the type parameter", () => {
    const code = rust(indexed);
    expect(code).toContain("where T: std::ops::Index<i32, Output = V> {");
    expect(code).toContain("where T: std::ops::IndexMut<i32, Output = i32> {");
    expect(code).toContain("where T: for<'a> std::ops::Index<&'a str, Output = String> {");
    expect(code).toContain("t[a] += 10;");
  });

  it.each([
    ["class S<T extends Add<T, T>> { x: T | undefined = undefined; }\nclass H { s: S<Read> = new S<Read>(); }", "Read does not implement Add in S"],
    ["class S<T extends Add<T, int>> { x: T | undefined = undefined; }\nfunction f(s: S<V>): void {}\nf(new S<V>());", "V implements Add<V, V>, not Add<V, i32>"],
    ["function w<T extends IndexMut<int, int>>(t: T): void { t.set(0, 1); }\nlet r = new Read();\nw(r);", "Read does not implement IndexMut"],
    ["function w<T extends Index<V, int>>(t: T): int { return t.get(new V(1)); }", "the key of Index as a bound is an integer or a string"],
    ["class W implements IndexMut<int, int> { xs: int[] = [1]; get(i: int): int { return this.xs[i]; } }", "IndexMut needs a method set() that writes the array field get() reads"],
    ["function g<T extends Index<int, string>>(t: T): string { return t.get(0); }\nconsole.log(g(new Read()));", "Read implements Index<i32, i32>, not Index<i32, String>"],
    ["class S<T> { x: T; constructor(x: T) { this.x = x; } d(): T { return this.x.add(this.x); } }", "`T` has no method `add`"],
  ])("refuse %s", (source, message) => {
    expect(compileError(V + READ + source).message).toBe(message);
  });
});

describe("operator bounds on types: native", () => {
  native.each([
    ["classes", classes, "6 zabc 3 zabczabc 6\n11\n"],
    ["Index and IndexMut", indexed, "13 1 12 1 13 y! q!\n/root/root x\n"],
    ["abstract classes, interfaces and Drop", traits, "8 3 7\n4\nbye\n8\n"],
    ["operators of generic classes", nested, "10 8 8\n3\n"],
    ["AddAssign and two bounds", combined, "7 5\nb a?\n7\n"],
  ])("runs %s", async (_, source, stdout) => {
    expect(compileAndRun(source)).toMatchObject({ code: 0, stdout });
  });

  native("runs generators and generic methods of interfaces", async () => {
    expect(runRust(rust(methods), "debug", "2021")).toMatchObject({ code: 0, stdout: "11\n13\n16\nleft 6\ntwice 12\n6 12\n1\n3\n6\n" });
  });

  native("runs across modules, with an exported generator", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rust-ts-operators-"));
    try {
      writeFileSync(join(dir, "ops.ts"), OPS);
      writeFileSync(join(dir, "main.ts"), MAIN);
      expect(runRust(compile(MAIN, join(dir, "main.ts")), "debug", "2021")).toMatchObject({ code: 0, stdout: "11\n2\n4\n6\n3\n" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  native("calls an operator after `x !== undefined`, and a default method of a generic abstract class", async () => {
    expect(compileAndRun(V + `function g(p: V | undefined, x: V): V { if (p !== undefined) return p.add(x); return x; }
      abstract class Shape<T> { abstract a(): T; both(): T { return this.a(); } }
      class One<T> extends Shape<T> { x: T; constructor(x: T) { super(); this.x = x; } a(): T { return this.x; } }
      class W { n: int; constructor(n: int) { this.n = n; } }
      console.log(g(new V(1), new V(2)).n, g(undefined, new V(5)).n, new One<W>(new W(4)).both().n);`)).toMatchObject({ code: 0, warnings: "", stdout: "3 5 4\n" });
  });

  native("gives the output of Node.js", async () => {
    const file = "examples/operatorClasses.ts";
    const r = runRust(rust(readFileSync(file, "utf8")), "debug", "2021");
    const node = spawnSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file], { encoding: "utf8" });
    expect(r).toMatchObject({ code: 0, warnings: "" });
    expect(r.stdout).toBe("3 500\n150\n400\n500\nonce 500\ndoubled 1000\n3 2 1\nlocalhost:8080\n");
    expect(node.stdout).toBe(r.stdout);
  });
});
