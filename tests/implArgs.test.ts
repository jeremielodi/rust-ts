// P8-5e: impl Trait for the arguments of private functions, and for the results of exported functions.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileFolder } from "../src/folders.js";
import { compileAndRun, hasRustc, runRust, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());

const args = `interface Shape { area(): int; grow(n: int): void; }
class Sq implements Shape { s: int; constructor(s: int) { this.s = s; } area(): int { return this.s * this.s; } grow(n: int): void { this.s += n; } me(): int { return size(this); } }
class Ln implements Shape { n: int = 2; area(): int { return this.n; } grow(n: int): void { this.n += n; } }
class Owner { sq: Sq = new Sq(3); any: Shape = new Ln(); }
function size(s: Shape): int { return s.area(); }
function twice(s: Shape): int { return size(s) * 2; }
function widen(s: Shape, n: int): void { if (n > 0) { s.grow(1); widen(s, n - 1); } }
function dynamic(s: Shape): int { return s.area() + 100; }
function pass(s: Shape): int { return dynamic(s); }
function keep(s: Shape, list: Shape[]): void { list.push(s); }
function gen<S extends Shape>(s: S): int { return s.area(); }
function viaGen(s: Shape): int { return gen(s); }
function asValue(s: Shape): int { return s.area(); }
function defaults(s: Shape, k: int = 1): int { return s.area() + k; }
function pick(b: boolean): int { return either(b ? new Sq(9) : new Ln()); }
function either(s: Shape): int { return s.area(); }
function closure(s: Shape): int { return [1, 2].map(x => x * s.area()).reduce((a, b) => a + b, 0); }
const o = new Owner();
let q = new Sq(2);
widen(q, 3);
console.log(size(q), twice(q), size(o.sq), q.me(), size(new Ln()), pass(q), dynamic(o.any), defaults(q), defaults(q, 5));
let list: Shape[] = []; keep(new Ln(), list); keep(q, list);
console.log(viaGen(q), pick(true), pick(false), closure(q), list.map(asValue).join(","), list.length);
`;
const generic = `interface Shape { area(): int; }
class Sq implements Shape { s: int = 2; area(): int { return this.s; } }
const G = new Sq();
function read(): int { return G.area(); }
interface Source<T> { get(): T; }
class Num implements Source<int> { get(): int { return 7; } }
class Hold<T> implements Source<T> { v: T; constructor(v: T) { this.v = v; } get(): T { return this.v; } }
function take(s: Source<int>): int { return s.get() + 1; }
function first<T>(s: Source<T>): T { return s.get(); }
console.log(read(), take(new Num()), take(new Hold<int>(4)), first<string>(new Hold<string>("x")), G.area());
`;
const values = `interface Shape { area(): int; }
class Sq implements Shape { s: int; constructor(s: int) { this.s = s; } area(): int { return this.s; } }
class Box2 { inner: Sq = new Sq(4); m: Map<string, Sq> = new Map([["a", new Sq(6)]]); }
function show(s: Shape): int { return s.area(); }
function opt(s: Sq | undefined): int { if (s !== undefined) return show(s); return 0; }
function each(xs: Sq[]): int { let t = 0; for (const x of xs) t += show(x); return t + xs.map(x => show(x)).length + show(xs[0]); }
function gen<S extends Shape>(s: S): int { return poly(s); }
function poly(s: Shape): int { return s.area(); }
function show2(s: Shape): int { return s.area(); }
function thrower(s: Shape): int { if (s.area() > 100) throw new Error("big " + s.area()); return s.area(); }
const b = new Box2(); const sq = new Sq(3); const alias = sq;
console.log(show(b.inner), show(b.m.get("a")!), opt(sq), opt(undefined), each([sq, new Sq(1)]), gen(sq),  show(alias));
try { console.log(thrower(sq)); console.log(thrower(new Sq(200))); } catch (e) { console.log((e as Error).message); }
`;
const recursive = `interface Shape { area(): int; grow(): void; }
class A implements Shape { n: int = 1; area(): int { return this.n; } grow(): void { this.n++; } }
class B implements Shape { n: int = 5; area(): int { return this.n; } grow(): void { this.n += 2; } }
abstract class Base { abstract area(): int; grow(): void {} }

class C extends Base { constructor() { super(); } area(): int { return 9; } }
function helper(s: Shape): int { return s.area(); }
function bump(s: Shape): int { s.grow(); return s.area(); }
function same(b: boolean): int { return bump(b ? new A() : new A()) + bump(b ? new B() : new A()); }
function rec(s: Shape, n: int): int { return n === 0 ? s.area() : other(s, n - 1); }
function other(s: Shape, n: int): int { return rec(s, n); }
function two(a: Shape, b: Shape): int { return a.area() - b.area(); }
function opt(s?: Shape): int { return s === undefined ? 0 : s.area(); }
export function main(): void {
  let a = new A(), b = new B(); let held: Shape = new A();
  console.log(bump(a), bump(b), same(true), rec(a, 3), two(a, held), two(held, b), opt(), opt(new A()), new C().area());
  const r: Shape = rec(a, 1) > 1 ? new A() : new B(); console.log(r.area());
}
`;
const MODULES = {
  "shapes.ts": `export interface Shape { area(): int; name(): string; }
class Square implements Shape { side: int; constructor(side: int) { this.side = side; } area(): int { return this.side * this.side; } name(): string { return "square"; } }
export class Line implements Shape { n: int = 3; area(): int { return this.n; } name(): string { return "line"; } }
export function unit(): Shape { return new Square(1); }
export function sized(n: int): Shape { const s = new Square(n); return s; }
export function stored(n: int): Shape { return new Square(n); }
export function forward(n: int): Shape { return sized(n + 1); }
export function constant(): Shape { return new Line(); }
export function viaValue(n: int): Shape { return new Square(n); }
export function total(a: Shape, b: Shape): int { return a.area() + b.area(); }
`,
  "other.ts": `import { Line, constant, sized, total, unit } from "./shapes";
const C = new Line();
export function both(): int { return total(unit(), sized(3)) + C.area(); }
function label(): string { return unit().name(); }
export function labels(): string { return label() + sized(2).name() + constant().area(); }
`,
  "main.ts": `import { forward, Line, sized, stored, unit, viaValue, type Shape } from "./shapes";
import { both, labels } from "./other";
function show(s: Shape): string { return s.name() + s.area(); }
let all: Shape[] = [stored(4), new Line()];
const s: Shape = sized(5);
const t = forward(6);
console.log(show(s), show(t), show(unit()), all.map(x => x.area()).join(","), both(), labels());
const f = viaValue;
console.log([1, 2].map(n => f(n).area()).join(","));
`,
};

/** Writes the files in a fresh folder. */
function withFiles<T>(files: Record<string, string>, use: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-impl-"));
  try {
    for (const [name, source] of Object.entries(files)) {
      mkdirSync(join(dir, name, ".."), { recursive: true });
      writeFileSync(join(dir, name), source);
    }
    return use(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("impl Trait in argument position", () => {
  it("is used when each call gives a known class", () => {
    const code = rust(args);
    expect(code).toContain("fn size(s: &impl Shape) -> i32 {");
    expect(code).toContain("fn widen(s: &mut impl Shape, n: i32) {");
    // It receives only the parameters of functions whose classes are known.
    expect(code).toContain("fn twice(s: &impl Shape) -> i32 {");
  });

  it("is not used for a value that is already an interface", () => {
    const code = rust(args);
    expect(code).toContain("fn dynamic(s: &dyn Shape) -> i32 {"); // o.any: Shape
    expect(code).toContain("fn as_value(s: &dyn Shape) -> i32 {"); // list.map(asValue)
    expect(code).toContain("fn either(s: &dyn Shape) -> i32 {"); // a ternary of two classes
  });

  it("is not used for an async function", () => {
    expect(rust(recursive + "\nasync function later(s: Shape): Promise<int> { return s.area(); }\nasync function go(): Promise<int> { return await later(new A()); }"))
      .toContain("async fn later(s: &dyn Shape) -> i32 {");
  });

  it("is not used for an exported function", () => {
    expect(rust(args.replace("function size(", "export function size("))).toContain("pub fn size(s: &dyn Shape) -> i32 {");
  });
});

describe("impl Trait for exported functions", () => {
  it("depends on the uses of every module", () => withFiles(MODULES, dir => {
    const code = compile(MODULES["main.ts"], join(dir, "main.ts"));
    expect(code).toContain("pub fn unit() -> impl Shape {");
    expect(code).toContain("pub fn sized(n: i32) -> impl Shape {");
    expect(code).toContain("pub fn stored(n: i32) -> Box<dyn Shape> {"); // [stored(4), new Line()]
    expect(code).toContain("pub fn via_value(n: i32) -> Box<dyn Shape> {"); // const f = viaValue
  }));

  it("keeps a module that two programs share the same for both", () => withFiles({
    "app/lib.ts": "export interface Shape { area(): int; }\nexport class Sq implements Shape { area(): int { return 2; } }\nexport function make(): Shape { return new Sq(); }\n",
    "app/one.ts": 'import { make } from "./lib";\nconsole.log(make().area());\n',
    "app/two.ts": 'import { make, type Shape } from "./lib";\nconst all: Shape[] = [make()];\nconsole.log(all.length);\n',
  }, dir => {
    compileFolder({ command: "emit", input: join(dir, "app"), output: join(dir, "out"), native: false, dev: true, programArgs: [] } as Parameters<typeof compileFolder>[0], undefined as never);
    expect(readFileSync(join(dir, "out", "lib.rs"), "utf8")).toContain("pub fn make() -> Box<dyn Shape> {");
  }));
});

describe("impl Trait found by the compiler: native", () => {
  native.each([
    ["changed values, fields, this, defaults, ternaries and callbacks", args, "25 50 9 25 2 125 102 26 30\n25 81 2 75 2,25 2\n"],
    ["generic interfaces", generic, "2 8 5 x 2\n"],
    ["maps, loops, optional values and errors", values, "4 6 3 0 9 3 3\n3\nbig 200\n"],
  ])("runs %s", async (_, source, stdout) => {
    expect(compileAndRun(source)).toMatchObject({ code: 0, stdout });
  });

  native("runs recursion, two interfaces and optional parameters", async () => {
    expect(runRust(rust(recursive), "debug", "2021")).toMatchObject({ code: 0, stdout: "2 7 9 2 1 -6 0 1 9\n1\n" });
  });

  native("runs modules, one of which does not import the interface", async () => {
    const r = withFiles(MODULES, dir => runRust(compile(MODULES["main.ts"], join(dir, "main.ts"))));
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "square25 square49 square1 16,3 13 squaresquare3\n1,4\n" });
  });

  native("gives the output of Node.js", async () => {
    const file = "examples/directCalls/main.ts";
    const code = compile(readFileSync(file, "utf8"), file);
    expect(code).toContain("pub fn thermometer(celsius: f64) -> impl Sensor {");
    expect(code).toContain("pub fn spare(celsius: f64) -> Box<dyn Sensor> {");
    expect(code).toContain("fn describe(sensor: &impl Sensor) -> String {");
    expect(code).toContain("fn reading(sensor: &dyn Sensor) -> f64 {");
    const r = runRust(code);
    const node = spawnSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file], { encoding: "utf8" });
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "barometer: 1013.25 thermometer: 4.5\n12.75\n1.5, 1013.25\n" });
    expect(node.stdout).toBe(r.stdout);
  });
});
