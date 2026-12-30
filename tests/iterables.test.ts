// P8-4a and P8-4b follow-ups: next() by hand, collections with [Symbol.iterator](), generator methods,
// yield*, generic generators, iterator helpers on iterators, and loops that close their iterator.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileError, hasRustc, runRust, rust } from "./helpers.js";

/** Node.js output of a program (written to a temporary file). */
function node(source: string): string {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-iterables-"));
  try {
    const file = join(dir, "main.ts");
    writeFileSync(file, source);
    return execFileSync(process.execPath, ["--import", "tsx", file], { encoding: "utf8" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const programs: Record<string, string> = {
  "generator errors reach the reader on the failing step": `
function* source(): Generator<int> {
  try { yield 3; throw new Error("failed"); }
  finally { console.log("closed"); }
}
const manual = source();
console.log(manual.next().value);
try { manual.next(); } catch (e) { console.log("manual", e.message); }
console.log(manual.next().done);
const loop = source();
try { for (const n of loop) console.log(n); }
catch (e) { console.log("loop", e.message); }
console.log(loop.next().done);
`,
  "generator expressions and independent captures": `
const numbers = function* descending(n: int): Generator<int> {
  if (n > 0) { yield n; yield* descending(n - 1); }
};
function show(start: int): void {
  const offset = 2;
  const label = "total";
  const labels = function* (): Generator<string> { yield label; };
  console.log(labels().next().value, labels().next().value, label);
  const make = function* (delta: int): Generator<int> {
    yield start + offset;
    yield start + offset + delta;
  };
  const a = make(1);
  const b = make(5);
  console.log(a.next().value, b.next().value, b.next().value, a.next().value);
  for (const n of (function* (): Generator<int> { yield start; })()) console.log(n);
}
show(10);
for (const n of numbers(3)) console.log(n);
`,
  "static generator methods": `
class Series {
  static *once<T>(value: T): Generator<T> { yield value; }
  static *pair(start: int): Generator<int> { yield start; yield start + 1; }
  static *sequence(start: int): Generator<int> {
    yield* this.pair(start);
    yield* Series.pair(start + 2);
  }
}
for (const n of Series.sequence(3)) console.log(n);
for (const word of Series.once("done")) console.log(word);
`,
  "generator methods share updates with the receiver": `
class Counter {
  n: int = 0;
  *up(): Generator<int> { this.n++; yield this.n; this.n += 2; yield this.n; }
}
let c = new Counter();
const a = c.up();
const b = c.up();
console.log(c.n);
c.n = 10;
console.log(a.next().value, c.n);
console.log(b.next().value, c.n);
console.log(a.next().value, c.n);
`,
  "next() by hand": `
function* range(end: int): Generator<int> { for (let i = 0; i < end; i++) yield i; }
class Countdown implements IterableIterator<int> {
  n: int;
  constructor(start: int) { this.n = start; }
  next(): IteratorResult<int> {
    if (this.n === 0) return { value: undefined, done: true };
    this.n--;
    return { value: this.n + 1, done: false };
  }
  [Symbol.iterator]() { return this; }
}
const it = range(9);
console.log(it.next().value);
const r = it.next();
if (!r.done) console.log(r.value + 1);
let q = it.next();
while (!q.done) { console.log(q.value); if (q.value === 4) break; q = it.next(); }
const { value, done } = it.next();
if (!done) console.log(value + 100);
console.log(done);
const c = new Countdown(3);
for (let x = c.next(); !x.done; x = c.next()) console.log("c", x.value);
console.log(c.next().done);
while (true) { const z = it.next(); if (z.done) break; console.log("z", z.value); }
function first(it: Generator<int>): int { const r = it.next(); if (r.done) return -1; return r.value; }
const h = range(2);
console.log(first(h), first(h), first(h));
`,
  "yield* and generic generators": `
function* range(end: int): Generator<int> { for (let i = 0; i < end; i++) yield i; }
function* twice(n: int): Generator<int> { yield* range(n); yield* [7, 8]; yield* range(n); }
function* tree(depth: int): Generator<string, void, unknown> {
  if (depth === 0) { yield "leaf"; return; }
  yield* tree(depth - 1);
  yield "node" + depth;
  yield* tree(depth - 1);
}
function* pick<T>(xs: T[], step: int): Generator<T> { for (let i = 0; i < xs.length; i += step) yield xs[i]; }
console.log([...twice(2)].join(","));
console.log([...tree(2)].join(" "));
console.log([...pick(["a", "b", "c"], 2)].join(), [...pick([1, 2, 3], 1)].length);
const it = range(5);
for (const x of it) if (x === 1) break;
console.log([...it].length);
const t = range(5);
for (const x of t) { if (x > 1) continue; console.log(x); }
console.log(t.next().done);
`,
  "collections, generator methods and return()": `
class Bag implements Iterable<string> {
  private items: string[] = [];
  put(s: string): void { this.items.push(s); }
  [Symbol.iterator]() { return this.items[Symbol.iterator](); }
}
class Span {
  from: int; to: int;
  constructor(from: int, to: int) { this.from = from; this.to = to; }
  *[Symbol.iterator](): Generator<int> { for (let i = this.from; i < this.to; i++) yield i; }
  *steps(by: int): Generator<int> { for (let i = this.from; i < this.to; i += by) yield i; }
}
class Down implements IterableIterator<int> {
  n: int;
  constructor(start: int) { this.n = start; }
  next(): IteratorResult<int> {
    if (this.n === 0) return { value: undefined, done: true };
    this.n--;
    return { value: this.n + 1, done: false };
  }
  return(): IteratorResult<int> { console.log("closed at", this.n); return { value: undefined, done: true }; }
  [Symbol.iterator]() { return this; }
}
class Launch { n: int = 3; [Symbol.iterator](): Iterator<int> { return new Down(this.n); } }
class Ages { m: Map<string, int> = new Map(); [Symbol.iterator]() { return this.m.keys(); } }
class Wrap { private xs: int[] = [4, 5]; *[Symbol.iterator](): Iterator<int> { yield* this.xs; } }
let b = new Bag(); b.put("x"); b.put("yy");
for (const s of b) console.log(s, s.length);
console.log([...b].join("+"), Array.from(b).length);
const s = new Span(2, 6);
for (const i of s) console.log(i);
console.log([...s.steps(3)].join(","), [...s].length);
for (const n of new Launch()) { console.log(n); if (n === 2) break; }
console.log([...new Launch()].length);
let a = new Ages(); a.m.set("Ada", 3); a.m.set("Bob", 4);
for (const k of a) console.log(k);
console.log([...new Wrap()].join());
function find(d: Down, x: int): boolean { for (const n of d) if (n === x) return true; return false; }
const dd = new Down(4);
console.log(find(dd, 3), find(dd, 9));
`,
  "iterator helpers on generators": `
function* range(end: int): Generator<int> { for (let i = 0; i < end; i++) yield i; }
function* names(): Generator<string> { yield "ada"; yield "bob"; yield "cy"; }
console.log(range(10).filter(x => x % 2 === 0).map(x => x * x).toArray().join(","));
const it = range(10);
console.log(it.take(3).toArray().join(","), it.next().done);
console.log(names().map(n => n.toUpperCase()).toArray().join(" "));
console.log(names().find(n => n.length === 2) ?? "none", names().some(n => n === "bob"));
for (const x of range(100).drop(2).take(2)) console.log(x);
console.log(range(5).reduce((a, b) => a + b, 0));
names().forEach(n => console.log(n));
`,
  "other methods named next, and private members": `
class Reader2 { n: int = 0; next(): int { this.n++; return this.n; } }
class Dog {
  name: string;
  constructor(name: string) { this.name = name; }
  *barks(times: int): Generator<string> { for (let i = 0; i < times; i++) yield this.say(i); }
  private say(i: int): string { return this.name + i; }
}
const d = new Dog("rex");
for (const b of d.barks(3)) { if (b === "rex1") continue; console.log(b); }
console.log([...d.barks(1)].join(), d.name);
let r = new Reader2(); console.log(r.next(), r.next());
const m = d.barks(5);
for (const b of m.take(2)) console.log(b);
console.log([...m].length);
`,
};

describe("iterables: the generated code", () => {
  it("reads the field of a collection in place", () => {
    const code = rust(programs["collections, generator methods and return()"]!);
    expect(code).toContain("in b.items.iter()");
    expect(code).toContain("fn iter(&self) -> Down {");
    expect(code).toContain("impl crate::RustTsClose for Down {");
  });

  it("closes only the iterators of loops that may stop early", () => {
    const code = rust(`
function* range(end: int): Generator<int> { for (let i = 0; i < end; i++) yield i; }
const a = range(3);
for (const x of a) console.log(x);
`);
    expect(code).toContain("for x in a.by_ref() {");
    expect(code).not.toContain("RustTsLoop");
  });

  it("gives a generic generator the bounds of its boxed body", () => {
    expect(rust("function* one<T>(x: T): Generator<T> { yield x; }\nfor (const x of one(1)) console.log(x);\n"))
      .toContain("fn one<T: Send + Sync + 'static>(x: T) -> RustTsGenerator<T> {");
  });
});

describe("iterables: diagnostics", () => {
  it("rejects writes to captured locals", () => {
    expect(compileError("function use(): void { let n = 1; const g = function* (): Generator<int> { n++; yield n; }; g(); }").message)
      .toContain("cannot modify captured variable `n`");
  });
  it("rejects a static receiver used as a standalone value", () => {
    expect(compileError("class A { static *g(): Generator<int> { console.log(this); yield 1; } }").message)
      .toContain("a static generator can only use `this` to access a static member");
  });
  it("explains what it refuses", () => {
    expect(compileError("class A { n: int = 0; [Symbol.iterator]() { return this.n; } }\n").message)
      .toMatch(/must return this, an iterator class, a generator or the iterator of a field/);
    expect(compileError("function* f(): Generator<int> { yield 1; }\nconst it = f();\nconst r = it.next();\nconsole.log(r);\nconsole.log(r.done);\n").message)
      .toBe("an iterator result is read through .value and .done");
  });
});

describe.skipIf(!hasRustc())("iterables: Node and native", () => {
  for (const [name, source] of Object.entries(programs)) {
    it(`${name}: prints what Node.js prints, without warnings`, () => {
      expect(runRust(rust(source), "debug", "2021")).toMatchObject({ code: 0, warnings: "", stdout: node(source) });
    });
  }

  it("prints what Node.js prints for examples/iterables.ts", () => {
    const stdout = execFileSync(process.execPath, ["--import", "tsx", "examples/iterables.ts"], { encoding: "utf8" });
    expect(runRust(rust(readFileSync("examples/iterables.ts", "utf8")), "debug", "2021")).toMatchObject({ code: 0, warnings: "", stdout });
  });
});
