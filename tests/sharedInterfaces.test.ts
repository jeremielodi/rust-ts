// Interfaces in module constants (Send + Sync), `this` given as an interface, and callbacks that receive one.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc, runRust, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());

const constants = `interface Shape { area(): int; }
class Sq implements Shape { s: int; constructor(s: int) { this.s = s; } area(): int { return this.s * this.s; } }
class Ln implements Shape { n: int = 5; area(): int { return this.n; } }
function show(s: Shape): int { return s.area(); }
function make(b: boolean): Shape { return b ? new Sq(2) : new Ln(); }
const G = make(true); const H: Shape = new Ln(); const L: Shape[] = [new Sq(3), new Ln()];
class Owner { any: Shape = new Ln(); } const O = new Owner();
function read(): int { return G.area() + H.area() + L.length + show(L[0]) + show(G) + O.any.area(); }
console.log(read());
`;
const holders = `interface Shape { area(): int; }
class Sq implements Shape { n: int; constructor(n: int) { this.n = n; } area(): int { return this.n; } }
class Box2 { s: Shape; l: Shape[]; constructor(s: Shape, l: Shape[]) { this.s = s; this.l = l; } }
function show(s: Shape): int { return s.area(); }
function pick(b: boolean): Shape { return b ? new Sq(4) : new Sq(5); }
const ONE: Shape = pick(true);
const ALL: Shape[] = [new Sq(1), new Sq(2)];
const BOX = new Box2(new Sq(7), [new Sq(8)]);
function twice(s: Shape, f: (s: Shape) => int): int { return f(s) * 2; }
function f(): int {
  let t = show(ONE) + ONE.area() + show(BOX.s) + show(ALL[1]);
  for (const s of ALL) t += show(s);

  return t + twice(ONE, x => x.area()) + twice(ONE, x => show(x));
}
{ console.log(f()); console.log(show(ONE), show(ALL[0])); }
`;
const maps = `interface Shape { area(): int; grow(): void; }
interface Ink { tone(): string; }
class Red implements Ink { tone(): string { return "red"; } }
class Sq implements Shape { s: int = 2; ink: Ink = new Red(); area(): int { return this.s + this.ink.tone().length; } grow(): void { this.s++; } }
type Slot = { kind: "full"; shape: Shape } | { kind: "empty" };
interface Named<T> { value(): T; }
class Five implements Named<int> { value(): int { return 5; } }
const S: Slot = { kind: "full", shape: new Sq() }; const N: Named<int> = new Five();
const MAP = new Map<string, Shape[]>([["a", [new Sq(), new Sq()]]]);
function read(): int { let t = N.value(); if (S.kind === "full") t += S.shape.area(); for (const [k, v] of MAP) t += v.length + k.length; return t; }
console.log(read());
`;
const views = `abstract class Animal { abstract name(): string; legs(): int { return 4; } intro(): string { return describe(this) + "/" + new Log().add(this); } both(): string { return this.intro() + describe(this); } }
class Dog extends Animal { constructor() { super(); } name(): string { return "dog"; } }
class Bird extends Animal { constructor() { super(); } name(): string { return "bird"; } legs(): int { return 2; } }
function describe(a: Animal): string { return a.name() + a.legs(); }
class Log { n: int = 1; add(a: Animal): string { return "log " + a.name() + this.n; } }
const all: Animal[] = [new Dog(), new Bird()];
console.log(all.map(a => a.intro()).join(" "), new Dog().both(), describe(all[1]));
`;
const callbacks = `interface Shape { area(): int; }
class Sq implements Shape { s: int; constructor(s: int) { this.s = s; } area(): int { return this.s; } }
class List<T> { xs: T[] = []; add(x: T): void { this.xs.push(x); } each<R>(f: (x: T) => R): R[] { let out: R[] = []; for (const x of this.xs) out.push(f(x)); return out; } all<R>(f: (x: T) => R): R[] { return this.xs.map(f); } }
interface Repo<T> { put(x: T): void; map<R>(f: (x: T) => R): R[]; }
class Shapes implements Repo<Shape> { xs: Shape[] = []; put(x: Shape): void { this.xs.push(x); } map<R>(f: (x: Shape) => R): R[] { return this.xs.map(f); } }
function show(s: Shape): int { return s.area() * 10; }
function apply<T, R>(x: T, f: (x: T) => R): R { return f(x); }
let l = new List<Shape>(); l.add(new Sq(1)); l.add(new Sq(2));
console.log(l.each(s => s.area()).join(","), l.each(s => show(s)).join(","), l.all(s => show(s)).join(","));
let r = new Shapes(); r.put(new Sq(3)); console.log(r.map(s => show(s) + s.area()).join(","));
const same = (a: Shape, b: Shape): boolean => a.area() === b.area(); console.log(same(new Sq(1), l.xs[0]), apply<Sq, int>(new Sq(4), s => show(s)));
// const pick = l.xs.filter(s => s.area() > 1).length; console.log(pick, l.xs.some(s => show(s) === 20), l.xs.reduce((a, s) => a + s.area(), 0));
`;
const loops = `interface Shape { area(): int; }
class Sq implements Shape { n: int; constructor(n: int) { this.n = n; } area(): int { return this.n; } }
interface Repo<T> { put(x: T): void; map<R>(f: (x: T) => R): R[]; each<R>(f: (x: T) => R): R[]; }
class Shapes implements Repo<Shape> { xs: Shape[] = [];
  put(x: Shape): void { this.xs.push(x); }
  map<R>(f: (x: Shape) => R): R[] { return this.xs.map(x => f(x)); }
  each<R>(f: (x: Shape) => R): R[] { let out: R[] = []; for (const x of this.xs) out.push(f(x)); return out; } }
{
  let r = new Shapes(); r.put(new Sq(3)); r.put(new Sq(4));
  console.log(r.map(s => s.area()).join(","), r.each(s => s.area() * 2).join(","));
}
`;
const methods = `interface Shape { area(): int; }
class Sq implements Shape { n: int; constructor(n: int) { this.n = n; } area(): int { return this.n; } }
interface Repo<T> { put(x: T): void; every(f: (x: T) => boolean): boolean; sum(f: (x: T) => int): int; }
class Shapes implements Repo<Shape> { xs: Shape[] = [];
  put(x: Shape): void { this.xs.push(x); }
  every(f: (x: Shape) => boolean): boolean { return this.xs.every(f); }
  sum(f: (x: Shape) => int): int { let t = 0; this.xs.forEach(x => { t += f(x) + x.area(); }); return t + this.xs.reduce((a, x) => a + f(x), 0); } }
const M = new Map<string, Shape>([["a", new Sq(3)]]);
function total(): int { let t = 0; for (const [, s] of M) t += s.area(); return t; }
let r = new Shapes(); r.put(new Sq(3)); r.put(new Sq(4));
console.log(r.every(s => s.area() > 3), r.sum(s => s.area() * 2), total());
`;
const chains = `interface Shape { area(): int; }
class Sq implements Shape { n: int; constructor(n: int) { this.n = n; } area(): int { return this.n; } }
interface Repo<T> { put(x: T): void; big<R>(f: (x: T) => R): R[]; }
class Shapes implements Repo<Shape> { xs: Shape[] = [];
  put(x: Shape): void { this.xs.push(x); }
  big<R>(f: (x: Shape) => R): R[] { return this.xs.values().filter(x => x.area() > 3).map(x => f(x)).toArray(); } }
let r = new Shapes(); r.put(new Sq(3)); r.put(new Sq(4));
console.log(r.big(s => s.area() * 2).join(","));
`;
const genericClass = `interface R<T> { get(): T; }
class M<T> implements R<T> { v: T; constructor(v: T) { this.v = v; } get(): T { return this.v; } }
const X: R<int> = new M<int>(3);
function f(): int { return X.get(); }
console.log(f());
`;
const MODULES = {
  "base.ts": `export abstract class Animal { abstract name(): string; intro(): string { return describe(this) + tag(this); } }
export function describe(a: Animal): string { return "I am " + a.name(); }
function tag(a: Animal): string { return "#" + a.name().length; }
`,
  "pets.ts": `import { Animal } from "./base";
class Dog extends Animal { constructor() { super(); } name(): string { return "dog"; } }
export class Cat extends Animal { constructor() { super(); } name(): string { return "cat"; } }
export function open(dog: boolean): Animal { return dog ? new Dog() : new Cat(); }
export const PET = open(true);
export const ALL: Animal[] = [new Cat(), open(true)];
`,
  "main.ts": `import { ALL, Cat, PET } from "./pets";
import { type Animal } from "./base";
const loud = (a: Animal): string => a.name().toUpperCase();
function both(): string { return PET.intro() + ALL.map(a => a.intro()).join("|"); }
console.log(both(), loud(new Cat()), loud(PET), ALL.map(a => loud(a)).join(","));
`,
};

function inFolder<T>(files: Record<string, string>, use: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-shared-"));
  try {
    for (const [name, source] of Object.entries(files)) writeFileSync(join(dir, name), source);
    return use(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("interfaces in module constants", () => {
  it("makes the trait Send + Sync, and lends the value", () => {
    const code = rust(constants);
    expect(code).toContain("trait Shape: Send + Sync {");
    expect(code).toContain("show(G.as_ref())");
  });

  it("leaves the other traits as they are", () => {
    const code = rust(views + "interface Other { id(): int; }\nclass One implements Other { id(): int { return 1; } }\nfunction local(): int { const o: Other = new One(); return o.id(); }\nconsole.log(local());\n");
    expect(code).toContain("trait Other {");
  });

  it("refuses a generic class behind the interface", () => {
    expect(() => rust(genericClass)).toThrow("a module constant holds a value of R, which the generic class M implements");
  });
});

describe("this and callbacks of an interface", () => {
  it("lends `this` as an interface in a default method", () => {
    expect(rust(views)).toContain("describe(self.as_animal())");
  });

  it("gives `&dyn Shape` to a local arrow function", () => {
    expect(rust(callbacks)).toContain("|a: &dyn Shape, b: &dyn Shape|");
  });

  it("keeps the box for the callback of a generic interface", () => {
    expect(rust(callbacks)).toContain("fn map<R>(&self, f: impl Fn(&Box<dyn Shape>) -> R) -> Vec<R> {");
  });
});

describe("shared interfaces: native", () => {
  native.each([
    ["constants given to functions", constants, "29\n"],
    ["constants in classes, arrays and callbacks", holders, "36\n4 1\n"],
    ["maps of arrays of interfaces", maps, "13\n"],
    ["this in default methods", views, "dog4/log dog1 bird2/log bird1 dog4/log dog1dog4 bird2\n"],
    ["callbacks of generic functions and classes", callbacks, "1,2 10,20 10,20\n33\ntrue 40\n"],
    ["loops and arrows that forward the box", loops, "3,4 6,8\n"],
    ["every, forEach and reduce", methods, "false 35 3\n"],
    ["iterator chains", chains, "8\n"],
  ])("runs %s", async (_, source, stdout) => {
    expect(compileAndRun(source)).toMatchObject({ code: 0, stdout });
  });

  native("runs modules", async () => {
    const r = inFolder(MODULES, dir => runRust(compile(MODULES["main.ts"], join(dir, "main.ts"))));
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "I am dog#3I am cat#3|I am dog#3 CAT DOG CAT,DOG\n" });
  });

  native("gives the output of Node.js", async () => {
    const file = "examples/interfaceConstants.ts";
    const code = compile(readFileSync(file, "utf8"), file);
    expect(code).toContain("trait Greeter: Send + Sync {");
    const r = runRust(code);
    const node = spawnSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file], { encoding: "utf8" });
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "Good morning, Ada!\nHi Bob! / Good morning, Bob!\naccount of Ada, account of Acme\nA A\n" });
    expect(node.stdout).toBe(r.stdout);
  });
});
