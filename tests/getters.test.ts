// get total(): int { ... } (src/codegen/getters.ts), compared with Node.js.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);
const using = (code: string) => `class O { private n: int = 1; get total(): int { return this.n; } get name(): string { return "x"; } bump(): void { this.n++; } }
let o = new O();
${code}
console.log(o.total); o.bump();
`;

describe("getters: the generated code", () => {
  it("reads a getter as a method", () => {
    const code = rust(using("console.log(o.name);"));
    expect(code).toContain("fn total(&self) -> i32");
    expect(code).toContain("o.total()");
    expect(code).toContain("o.name()");
  });

  it("keeps the field of another type that has the name of a getter", () => {
    const code = rust(using('interface C { total: string }\nconst c: C = { total: "t" }; console.log(c.total);'));
    expect(code).toContain("c.total)");
    expect(code).toContain("o.total()");
  });

  it.each([
    ["o.total = 3;", "`total` is a getter: it cannot be assigned"],
    ['o.name = "a";', "`name` is a getter: it cannot be assigned"],
    ["o.total++;", "`total` is a getter: it cannot be assigned"],
    ["console.log(o.total());", "`total` is a getter: it is read without parentheses"],
    ["console.log(o.name());", "`name` is a getter: it is read without parentheses"],
    ["class P { static set v(n: int) { } }", "a static setter is not supported"],
    ["class P { static get v(): int { return 1; } }", "a static getter is not supported"],
    ["class P { get v() { return 1; } }", "the getter `v` needs a type"],
    ["const { total } = o; console.log(total);", "`O` has no field `total`"],
  ])("refuses %s", (code, message) => {
    expect(() => compile(using(code))).toThrow(message);
  });
});

const ALL = String.raw`
interface Line { price: int; qty: int; name: string }
abstract class Shape { abstract get area(): int; get double(): int { return this.area * 2; } }
class Square extends Shape { constructor(private side: int) { super(); } get area(): int { return this.side * this.side; } }
class Order {
  private lines: Line[] = [];
  private cached?: int;
  constructor(private label: string) {}
  // The sum of the lines.
  get total(): int { return this.lines.reduce((a, l) => a + l.price * l.qty, 0); }
  get name(): string { return this.label; }
  get size(): int { return this.lines.length; }
  get isEmpty(): boolean { return this.lines.length === 0; }
  get first(): Line | undefined { return this.lines[0]; }
  get items(): Line[] { return this.lines; }
  get lazy(): int { this.cached ??= this.total + 1; return this.cached; }
  get average(): double { return this.isEmpty ? 0.0 : (this.total as double) / (this.size as double); }
  add(l: Line): void { this.lines.push(l); }
  text(): string { return this.name + " " + this.total + " " + this.size; }
}
let o = new Order("A"); console.log(o.isEmpty, o.total, o.average);
o.add({ price: 2, qty: 3, name: "nut" }); o.add({ price: 1, qty: 4, name: "tea" });
console.log(o.total, o.name, o.size, o.text(), o.average, o.lazy, o.lazy);
if (!o.isEmpty && o.total > 5) console.log("big " + o.total);
console.log(o.first?.name ?? "-", o.first?.name.length ?? 0, o.items.length, o.items.map(i => i.name).join());
const list = [o, new Order("B")]; console.log(list.map(x => x.name).join(), list.filter(x => x.isEmpty).length, list.reduce((a, x) => a + x.total, 0));
for (const x of list) { const n = x.total; console.log(x.name.toLowerCase(), n + x.size); }
function find(xs: Order[], k: string): Order | undefined { return xs.find(x => x.name === k); }
console.log(find(list, "A")?.total ?? -1, find(list, "Z")?.name ?? "none");
const sq = new Square(3); console.log(sq.area, sq.double); function show(s: Shape): string { return "" + s.area + "/" + s.double; } console.log(show(sq));
class Inner { constructor(private n: int) {} get twice(): int { return this.n * 2; } get name(): string { return "in" + this.n; } }
class Outer { constructor(private inner: Inner) {} get part(): Inner { return this.inner; } get sum(): int { return this.part.twice + this.inner.twice; } } const ou = new Outer(new Inner(4)); console.log(ou.part.twice, ou.part.name, ou.sum);
class Temp { constructor(private c: double) { if (c < -273.0) throw new Error("cold"); } get kelvin(): double { if (this.c > 1000.0) throw new Error("hot"); return this.c + 273.0; } }
try { console.log(new Temp(1.5).kelvin, new Temp(2000.0).kelvin); } catch (e) { console.log((e as Error).message); }
const counts: Record<string, int> = { total: 5 }; console.log(counts["total"] ?? 0);
class Box2<T> { constructor(private v: T[]) {} get count(): int { return this.v.length; } get last(): T | undefined { return this.v[this.v.length - 1]; } } const bx = new Box2<string>(["a", "b"]); console.log(bx.count, bx.last ?? "");
`;
const CHANGES = `
class Bag { private xs: int[] = [1]; get items(): int[] { return this.xs; } get size(): int { return this.xs.length; } list(): int[] { return this.xs; } }
let b = new Bag(); b.list().push(2); console.log(b.list().length);
b.items.push(3); console.log(b.items.length, b.size);
b.items[0] = 9; console.log(b.items.join());
`;
const ORDER = `export class Order { constructor(private n: int, private label: string) {} get total(): int { return this.n; } get name(): string { return this.label; } }
export function make(n: int): Order { return new Order(n, "o" + n); }
`;
// The type of `a` is not imported.
const MAIN = `import { make } from "./order.js";
interface User { name: string }
const u: User = { name: "ann" };
const a = make(3);
console.log(a.total, a.name, u.name, make(5).name);
`;

describe.skipIf(!hasRustc())("getters: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-getters-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const node = async (file: string) => (await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file])).stdout.replace(/\r/g, "");

  it.each([["example", ""], ["all", ALL], ["changes", CHANGES]])("%s", async (name, source) => {
    const file = name === "example" ? "examples/getters.ts" : join(dir, name + ".ts");
    if (source) writeFileSync(file, source);
    const expected = await node(file);
    const native = compileAndRun(source || readFileSync(file, "utf8"));
    expect(native).toMatchObject({ code: 0, warnings: "" });
    expect(native.stdout.replace(/\r/g, "").split("\n")).toEqual(expected.split("\n"));
  }, 300_000);

  it("a class of another module", async () => {
    const folder = join(dir, "modules");
    mkdirSync(folder);
    writeFileSync(join(folder, "order.ts"), ORDER);
    writeFileSync(join(folder, "main.ts"), MAIN);
    const native = await run(process.execPath, ["--import", "tsx", "src/index.ts", "run", join(folder, "main.ts")]);
    expect(native.stdout.replace(/\r/g, "")).toBe(await node(join(folder, "main.ts")));
  }, 300_000);
});
