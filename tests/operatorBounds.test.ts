// Follow-ups of P8-3, P8-4 and P8-6: operator bounds, generators closed early, Math and enums in @const.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compileAndRun as run2015, compileError, hasRustc, runRust, rust } from "./helpers.js";

const operators = `class V implements Add<V, V>, Mul<double, V>, AddAssign<V>, Neg<V> {
  x: double; tag: string;
  constructor(x: double, tag: string) { this.x = x; this.tag = tag; }
  add(o: V): V { return new V(this.x + o.x, this.tag + o.tag); }
  mul(k: double): V { return new V(this.x * k, this.tag); }
  neg(): V { return new V(-this.x, this.tag); }
  addAssign(o: V): void { this.x += o.x; }
}
interface Named { name(): string; }
class P implements Named, Add<P, P> { n: int; constructor(n: int) { this.n = n; } add(o: P): P { return new P(this.n + o.n); } name(): string { return "p" + this.n; } }
function total<T extends Add<T, T>>(xs: T[], zero: T): T { let sum = zero; for (const x of xs) sum = sum.add(x); return sum; }
function lerp<T extends Add<T, T> & Mul<double, T>>(a: T, b: T, t: double): T { return a.mul(1 - t).add(b.mul(t)); }
function minus<T extends Neg<T>>(a: T): T { return a.neg(); }
function acc<T extends AddAssign<T>>(xs: T[], start: T): T { let s = start; for (const x of xs) s.addAssign(x); return s; }
function twice<T extends Named & Add<T, T>>(a: T): string { return total([a], a).name() + a.name(); }
class Box2 { times: int = 2; run<T extends Add<T, T>>(a: T): T { let r = a.add(a); for (let i = 2; i < this.times; i++) r = r.add(a); return r; } }
const vs = [new V(1, "a"), new V(2, "b")];
const s = total(vs, new V(0, ""));
console.log(s.x, s.tag, lerp(vs[0], vs[1], 0.25).x, minus(s).x, acc(vs, new V(10, "z")).x, twice(new P(4)), new Box2().run(new P(3)).n);
`;
const constants = `enum Color { Red, Green = 5, Blue }
enum Unit { Km = "km", M = "m" }
/** @const */
function next(c: Color): Color { switch (c) { case Color.Red: return Color.Green; case Color.Green: return Color.Blue; default: return Color.Red; } }
/** @const */
function factor(u: Unit): int { return u === Unit.Km ? 1000 : 1; }
/** @const */
function clamp(n: int, lo: int, hi: int): int { return Math.max(lo, Math.min(n, hi)) + 1; }
/** @const */
function dist(a: int, b: int): int { const d = Math.abs(a - b); return Math.max(d, 1, a) * Math.pow(2, 3) + Math.floor(d / 2); }
/** @const */
function top(a: double, b: double): double { return Math.max(a, b) + Math.abs(a); }
const C = next(Color.Red);
const F = factor(Unit.Km) + clamp(50, 0, 10);
const D = dist(3, 10);
const T = top(-1.5, 2);
console.log(C === Color.Green, F, D, T, factor(Unit.M), next(next(C)) === Color.Red);
`;
const closing = `function* rows(tag: string, n: int): Generator<string> {
  try { for (let i = 0; i < n; i++) yield tag + i; } catch (e) { console.log("never"); } finally { console.log("close", tag); }
}
function* both(): Generator<string> { yield "first"; yield* rows("a", 3); for (const x of rows("b", 2)) { yield x + "!"; } }
function* nested(): Generator<int> { try { try { yield 1; yield 2; } finally { console.log("inner"); } } finally { console.log("outer"); } }
function* plain(): Generator<int> { yield 1; yield 2; }
function first(tag: string): string { for (const r of rows(tag, 5)) { return r; } return "none"; }
function pick(): string { try { for (const r of rows("t", 5)) { if (r === "t1") throw new Error("stop " + r); } } catch (e) { return (e as Error).message; } return ""; }
for (const x of both()) { console.log(x); if (x === "a1") break; }
for (const x of both()) { console.log(x); if (x === "b0!") break; }
for (const x of nested()) { console.log(x); break; }
for (const x of plain()) { console.log(x); break; }
console.log(first("f"));
console.log(pick());
const it = rows("hand", 3);
for (const x of it) { console.log(x); break; }
console.log(it.next().done);
class Bag { xs: int[] = [1, 2, 3]; *each(): Generator<int> { try { for (const x of this.xs) yield x; } finally { console.log("bag"); } } }
for (const x of new Bag().each()) { if (x === 2) break; }
console.log([...rows("s", 2)].length);
`;
const asynchronous = `async function* ticks(tag: string, n: int): AsyncGenerator<int> {
  try { for (let i = 0; i < n; i++) { await sleep(1); yield i; } } finally { await sleep(2); console.log("end", tag); }
}
async function* twice(): AsyncGenerator<int> { yield* ticks("in", 3); }
async function sleep(n: int): Promise<void> { await new Promise(resolve => setTimeout(resolve, n)); }
async function find(n: int): Promise<string> { for await (const t of ticks("find", 9)) { if (t === n) return "found " + t; } return "no"; }
async function fails(): Promise<string> { try { for await (const t of ticks("fail", 9)) { if (t === 1) throw new Error("bad"); } } catch (e) { return (e as Error).message; } return ""; }
export async function main(): Promise<void> {
  for await (const t of ticks("a", 5)) { console.log(t); if (t === 1) break; }
  for await (const t of ticks("b", 2)) console.log(t);
  for await (const t of twice()) { console.log(t); break; }
  console.log(await find(2)); console.log(await find(20)); console.log(await fails());
  console.log("after");
}
`;

/** Coroutines are async blocks: edition 2018 or later, as in the projects that rust-ts writes. */
const compileAndRun = (source: string) => runRust(rust(source), "debug", "2021");

describe("operator bounds and closed generators", () => {
  it("write a where clause on borrowed operands", () => {
    const code = rust(operators);
    expect(code).toContain("where for<'a> &'a T: std::ops::Add<&'a T, Output = T> {");
    expect(code).toContain("sum = &sum + x;");
    expect(code).toContain("T: for<'a> std::ops::AddAssign<&'a T>");
  });

  it("keep the code of generators without a finally block", () => {
    const code = rust("function* a(): Generator<string> { const s = 'x'; yield s; }\nfor (const x of a()) { console.log(x); break; }");
    // Owned strings are fields of the state machine (generators.ts).
    expect(code).toContain("GeneratorState { pc:");
    expect(code).not.toMatch(/closable|RustTsLoop/);
  });

  const V = "class V implements Add<V, V> { n: int; constructor(n: int) { this.n = n; } add(o: V): V { return new V(this.n + o.n); } }\n";
  it.each([
    ["a class without the operator", "class A { n: int = 1; }\nfunction f<T extends Add<T, T>>(a: T): T { return a.add(a); }\nconsole.log(f(new A()).n);", "A does not implement Add"],
    ["another result", V + "function f<T extends Add<T, int>>(a: T): int { return a.add(a); }\nconsole.log(f(new V(1)));", "implements Add<V, V>, not Add<V, i32>"],
    ["a bound on a class", "class W<T extends Add<T, T>> { x: T; constructor(x: T) { this.x = x; } }\nclass A { n: int = 1; }\nconst s = new W<A>(new A());", "A does not implement Add"],
    ["the value of return()", "function* a(): Generator<int> { yield 1; }\nconst it = a();\nconst r = it.return();", "return() of a generator is a statement"],
    ["Math.sqrt at compile time", "/** @const */\nfunction f(x: double): double { return Math.sqrt(x); }", "`Math.sqrt` cannot run at compile time"],
  ])("refuse %s", (_, source, message) => {
    expect(compileError(source).message.replace(/Math\.sqrt(?!`)/, "`Math.sqrt`")).toContain(message);
  });
});

describe.skipIf(!hasRustc())("operator bounds and closed generators: native", () => {
  it.each([
    ["operator bounds", operators, "3 ab 1.25 -3 13 p8p4 6\n"],
    ["enums and Math in @const", constants, "true 1011 59 3.5 1 true\n"],
  ])("runs %s", (_, source, stdout) => {
    expect(run2015(source)).toMatchObject({ code: 0, warnings: "", stdout });
  });

  it("runs the finally blocks of a generator that is left early", () => {
    const stdout = "first\na0\na1\nclose a\nfirst\na0\na1\na2\nclose a\nb0!\nclose b\n1\ninner\nouter\n1\nclose f\nf0\nclose t\nstop t1\nhand0\nclose hand\ntrue\nbag\nclose s\n2\n";
    expect(compileAndRun(closing)).toMatchObject({ code: 0, warnings: "", stdout });
  });

  it("awaits the finally blocks of an async generator", () => {
    const code = rust(asynchronous);
    expect(code).toContain("RustTsStream::closable(");
    expect(code).toMatch(/let value = [^\n]+\n\s+__stream\.close\(\)\.await;\n\s+return value;/);
  });

  it("copies a part of an array over another, and closes a generic iterator class", () => {
    const r = runRust(rust(`let xs = [1, 2, 3, 4, 5]; xs.copyWithin(0, 3); console.log(xs);
xs = [1, 2, 3, 4, 5]; xs.copyWithin(1, 0, 3); console.log(xs);
let ss = ["a", "b", "c"]; ss.copyWithin(-1, 0); console.log(ss);
let b = new Uint8Array([1, 2, 3, 4]); b.copyWithin(2, 0); console.log(b[2], b[3]);
xs.copyWithin(9, 0); xs.copyWithin(0, 4, 2); console.log(xs);
class Once<T> implements IterableIterator<T> {
  items: T[]; i: int = 0;
  constructor(items: T[]) { this.items = items; }
  next(): IteratorResult<T> { if (this.i >= this.items.length) return { value: undefined, done: true }; const v = this.items[this.i]; this.i++; return { value: v, done: false }; }
  return(): IteratorResult<T> { console.log("closed", this.i); this.i = this.items.length; return { value: undefined, done: true }; }
  [Symbol.iterator]() { return this; }
}
const o = new Once(["p", "q", "r"]);
for (const x of o) { console.log(x); if (x === "q") break; }
console.log([...o].length);
`));
    expect(r).toMatchObject({ code: 0, warnings: "" });
    expect(r.stdout).toBe('[4, 5, 3, 4, 5]\n[1, 1, 2, 3, 5]\n["a", "b", "a"]\n1 2\n[1, 1, 2, 3, 5]\np\nq\nclosed 2\n0\n');
  });

  it("prints what Node.js prints for examples/operatorBounds.ts", () => {
    const file = "examples/operatorBounds.ts";
    const stdout = execFileSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file], { encoding: "utf8" });
    expect(compileAndRun(readFileSync(file, "utf8"))).toMatchObject({ code: 0, stdout, warnings: "" });
  });
});
