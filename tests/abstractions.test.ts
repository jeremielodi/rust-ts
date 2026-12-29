// P8-1 and P8-5 follow-ups: borrowed returns of several branches, impl Trait through forwarding, generic
// functions, copies of the enum of an interface, blankets with several bounds, FixedArray lent as a slice.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

/** Node.js output of a program (written to a temporary file). */
function node(source: string): string {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-abstractions-"));
  try {
    const file = join(dir, "main.ts");
    writeFileSync(file, source);
    return execFileSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file], { encoding: "utf8" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const programs = {
  returns: `
function pick(names: string[], long: boolean): string { if (long) return names[0]; return names[names.length - 1]; }
interface Pair { a: string; b: string; }
function longest(p: Pair): string { if (p.a.length > p.b.length) { return p.a; } else { return p.b; } }
function best(names: string[]): string { let at = 0; for (let i = 1; i < names.length; i++) if (names[i].length > names[at].length) at = i; return names[at]; }
let names = ["ann", "bobby"];
const b = best(names);
names.push("christopher");
console.log(pick(names, true), pick(names, false), longest({ a: "x", b: "yy" }), b, best(names) + "!");
let x = pick(names, true); x += "?"; console.log(x);
const up = pick(names, false).toUpperCase(); console.log(up);
`,
  forwarding: `
interface Shape { area(): int; }
class Sq implements Shape { s: int; constructor(s: int) { this.s = s; } area(): int { return this.s * this.s; } }
class Un implements Shape { area(): int { return 1; } }
function make(n: int): Shape { return new Sq(n); }
function twice(n: int): Shape { return make(n * 2); }
function first<T>(xs: T[], n: int): Shape { return new Sq(xs.length + n); }
function any(n: int): Shape { if (n > 2) return make(n); return new Un(); }
function sum(a: Shape, b: Shape): int { return a.area() + b.area(); }
console.log(make(2).area(), twice(2).area(), first(["a"], 1).area(), any(1).area(), any(3).area());
const t = twice(3);
console.log(sum(t, first([1], 2)), sum(t, any(5)));
`,
  copies: `
interface Store { read<T>(key: string, parse: (text: string) => T): T; tag(): string; }
class Mem implements Store { v: string; constructor(v: string) { this.v = v; } read<T>(key: string, parse: (text: string) => T): T { return parse(this.v + key); } tag(): string { return this.v; } }
class Fix implements Store { read<T>(key: string, parse: (text: string) => T): T { return parse("fix"); } tag(): string { return "fix"; } }
class Holder { store: Store; n: int; constructor(store: Store, n: int) { this.store = store; this.n = n; } }
const all: Store[] = [new Mem("1"), new Fix(), new Mem("2")];
const last = all[2];
console.log(last.tag(), all[0].tag());
const copy = [...all];
console.log(copy.length, all.length, all.find(s => s.tag() === "fix")?.tag() ?? "none");
const hs = [new Holder(new Fix(), 1), new Holder(new Mem("9"), 2)];
const h = hs[1];
console.log(h.store.read("k", t => t.length), hs[0].n);
`,
  blankets: `
interface Show { show(): string; }
interface Named { name(): string; }
interface Print { print(): void; }
/** @blanket Print */
function print<T extends Show & Named>(value: T): void { console.log(value.name() + ":" + value.show()); }
class P implements Show, Named { show(): string { return "p"; } name(): string { return "P"; } }
print(new P());
`,
  slices: `
function total(xs: int[]): int { let t = 0; for (const x of xs) t += x; return t + xs.length + max(xs); }
function max(xs: int[]): int { let c = [...xs]; c.sort((a, b) => b - a); return Math.max(xs[0], c[0]) + again(xs).length; }
function again(xs: int[]): int[] { return xs.map(x => x + 1); }
function apply(f: (xs: int[]) => int, xs: int[]): int { return f(xs); }
function sum2(xs: int[]): int { return xs.reduce((a, b) => a + b, 0); }
const f: FixedArray<int, 3> = [1, 2, 3];
const v: int[] = [4, 5];
console.log(total(f), total(v), sum2(f), apply(sum2, v));
`,
  sizes: `
function size<N extends number>(xs: FixedArray<int, N>): int { return xs.length; }
function total(xs: int[]): int { let t = 0; for (const x of xs) t += x; return t; }
function zeros<N extends number>(like: FixedArray<int, N>): FixedArray<int, N> { return new Array<int>(like.length).fill(0) as FixedArray<int, N>; }
const f: FixedArray<int, 3> = [1, 2, 3];
console.log(size(f), total(f), total(f), zeros(f).length);
`,
};

describe("abstractions: the generated code", () => {
  it("returns a borrow when every branch reads the same argument", () => {
    const code = rust(programs.returns);
    expect(code).toContain("fn pick<'a>(names: &'a Vec<String>, long: bool) -> &'a str {");
    expect(code).toContain("fn longest<'a>(p: &'a Pair) -> &'a str {");
    // Two arguments: the caller could not tell which one stays borrowed.
    expect(rust('function f(a: string[], b: string[], x: boolean): string { if (x) return a[0]; return b[0]; }\nconsole.log(f(["a"], ["b"], true));\n'))
      .toContain("-> String {");
  });

  it("forwards impl Trait, and boxes a function with two classes", () => {
    const code = rust(programs.forwarding);
    expect(code).toContain("fn twice(n: i32) -> impl Shape {");
    expect(code).toContain("fn first<T>(xs: &Vec<T>, n: i32) -> impl Shape {");
    expect(code).toContain("fn any(n: i32) -> Box<dyn Shape> {");
  });

  it("lends a FixedArray as a slice, except to a function used as a value", () => {
    const code = rust(programs.slices);
    expect(code).toContain("fn total(xs: &[i32]) -> i32 {");
    expect(code).toContain("fn sum2(xs: &Vec<i32>) -> i32 {");
  });

  it("derives Clone on the enum of an interface only when it is copied", () => {
    expect(rust(programs.copies)).toContain("#[derive(Clone)]\nenum AnyStore {");
    expect(rust(programs.blankets)).toContain("impl<T: Show + Named> Print for T {");
  });

  it("refuses the copy of a class that cannot be copied", () => {
    expect(compileError(programs.copies.replace("class Fix implements Store {", "class Fix implements Store { [Symbol.dispose](): void { console.log(1); }")).message)
      .toMatch(/a value of type Store is copied, but a Fix cannot be|cannot implicitly clone a disposable resource/);
  });
});

describe.skipIf(!hasRustc())("abstractions: Node and native", () => {
  for (const [name, source] of Object.entries(programs)) {
    it(`${name}: prints what Node.js prints`, () => {
      expect(compileAndRun(source)).toMatchObject({ code: 0, stdout: node(source) });
    });
  }
});
