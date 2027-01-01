// set total(value: int) { ... } and the methods called in a constructor
// (src/codegen/setters.ts, src/codegen/constructorCalls.ts), compared with Node.js.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);
const using = (code: string) => `class O { private n: int = 1; get total(): int { return this.n; } set total(v: int) { this.n = v; } get name(): string { return "x"; } set only(v: int) { this.n = v; } }
function make(): O { return new O(); }
let o = new O();
${code}
console.log(o.total); o.total = 2; console.log(o.name); o.only = 3;
`;

describe("setters: the generated code", () => {
  it("writes with a method", () => {
    const code = rust(using("o.total = 5; o.total += 2; o.total++;"));
    expect(code).toContain("fn set_total(&mut self, v: i32)");
    expect(code).toContain("o.set_total(5);");
    expect(code).toContain("o.set_total(o.total() + 2);");
    expect(code).toContain("o.set_total(o.total() + 1);");
  });

  it("keeps the field of another type that has the name of a setter", () => {
    expect(rust(using("interface C { total: int }\nlet c: C = { total: 1 }; c.total = 4; console.log(c.total);"))).toContain("c.total = 4;");
  });

  it("builds the object before the first call of its constructor", () => {
    const code = rust('class A { private n: int = 0; constructor(readonly id: int) { this.add(id); } add(x: int): void { this.n += x; } get sum(): int { return this.n; } }\nconsole.log(new A(2).sum, new A(3).id);');
    expect(code).toContain("let mut this = Self { n: 0, id };");
    expect(code).toContain("this.add(id);");
  });

  it.each([
    ["o.name = \"a\";", "`name` is a getter: it cannot be assigned"],
    ["console.log(o.only);", "`only` has a setter and no getter: it cannot be read"],
    ["o.only += 1;", "`only` has a setter and no getter: it cannot be read"],
    ["interface C { only: int }\nlet c: C = { only: 1 }; c.only = o.only;", "`only` has a setter and no getter: it cannot be read"],
    ["let x = 1; x = o.total = 3;", "an assignment cannot be used as a value"],
    ["console.log(o.total++);", "an assignment cannot be used as a value"],
    ["make().total += 1;", "`total` is a setter: its object is read twice here"],
    ["const c = new O(); c.total = 1;", "`total = ...` modifies `c`, which is a constant"],
    ["class P { set v(n) { } }", "the parameter of the setter `v` needs a type"],
    ["class P { set v(n: int) { } setV(n: int): void { } }", "`P` has a setter `v` and a method `setV`: both have the same name in Rust"],
    ["class P { a: int; constructor() { this.f(); this.a = 1; } f(): void { } }", "field `a` is never initialized"],
    ["function f(p: P): void { }\nclass P { constructor() { this.f(); f(this); } f(): void { } }", "bare `this` cannot be used in a constructor"],
  ])("refuses %s", (code, message) => {
    expect(() => compile(using(code))).toThrow(message);
  });
});

const ALL = `class Account {
  private _balance: int = 0;
  private _owner: string = "";
  changes: int = 0;
  constructor(owner: string) { this.owner = owner; this.balance = 10; }
  get balance(): int { return this._balance; }
  // Never negative.
  set balance(value: int) { if (value < 0) { this._balance = 0; } else { this._balance = value; } this.changes++; }
  get owner(): string { return this._owner; }
  set owner(name: string) { this._owner = name.trim(); }
  reset(): void { this.balance = 0; this.balance += 5; }
}
let a = new Account("  Ann ");
console.log(a.owner, a.balance, a.changes);
a.balance = 20; a.balance += 5; a.balance -= 1; a.balance *= 2; a.balance++; ++a.balance; a.balance--;
console.log(a.balance, a.changes);
a.balance = -4; console.log(a.balance); a.reset(); console.log(a.balance);
a.owner += " B "; console.log(a.owner + "|");
const word = "zed"; a.owner = word; console.log(a.owner, word);
a.owner = \`\${a.owner}-\${a.balance}\`; console.log(a.owner);

let list = [new Account("x"), new Account("y")];
list[0].balance = 7; list[1].balance += list[0].balance; let i = 1; list[i].balance += i;
for (let x of list) x.balance += 1;


console.log(list.map(x => x.balance).join());

// The name is also the field of another type.
interface User { name: string; size: int }
let u: User = { name: "u", size: 1 };
class Named { private n: string = "n"; private s: int = 1; get name(): string { return this.n; } set name(v: string) { this.n = v.toUpperCase(); } get size(): int { return this.s; } set size(v: int) { this.s = v * 10; } twice(): void { this.size = 2; this.name = this.name + this.size; } }
let nn = new Named(); nn.name = "abc"; u.name = "def"; nn.size += 1; u.size += 1; nn.size++; u.size++; console.log(nn.name, u.name, nn.size, u.size); nn.twice(); console.log(nn.name);

abstract class Shape { abstract get side(): double; abstract set side(v: double); grow(): void { this.side = this.side * 2.0; this.side += 1.0; } }
class Square extends Shape { private s: double = 1.5; get side(): double { return this.s; } set side(v: double) { this.s = v; } }
let sq = new Square(); sq.grow(); console.log(sq.side); sq.side = 3.5; console.log(sq.side);
function change(s: Square): void { s.side = 9.25; } change(sq); console.log(sq.side);

class Box2<T> { constructor(private v: T) {} get value(): T { return this.v; } set value(x: T) { this.v = x; } }
let b = new Box2<string>("p"); b.value = "q"; console.log(b.value); let bi = new Box2<int>(1); bi.value += 4; console.log(bi.value);

class Log { lines: string[] = []; set line(v: string) { this.lines.push(v); } }
let log = new Log(); log.line = "one"; log.line = "two"; console.log(log.lines.join());
class Outer { inner: Account = new Account("in"); set sum(v: int) { this.inner.balance = v; } get sum(): int { return this.inner.balance; } }
let o = new Outer(); o.sum = 3; o.inner.balance += 4; console.log(o.sum, o.inner.balance);
class Temp { private c: double = 0.0; get deg(): double { return this.c; } set deg(v: double) { if (v < -273.0) throw new RangeError("too cold: " + v); this.c = v; } }
let t = new Temp(); try { t.deg = 5.5; t.deg = -300.5; } catch (e) { console.log((e as Error).message, t.deg); }
class Opt { private v?: string; get label(): string | undefined { return this.v; } set label(x: string | undefined) { this.v = x; } }
let op = new Opt(); console.log(op.label ?? "none"); op.label = "L"; console.log(op.label ?? "none"); op.label = undefined; op.label ??= "dflt"; console.log(op.label ?? "none");
let bal = 3; if (bal > 2) a.balance = bal; else a.balance = 1; console.log(a.balance);
for (a.balance = 0; a.balance < 3; a.balance++) console.log(a.balance);
class Flags { private bits: int = 0; get on(): boolean { return this.bits > 0; } set on(v: boolean) { this.bits = v ? 1 : 0; } }
let f = new Flags(); f.on = true; console.log(f.on); f.on = !f.on; console.log(f.on);
`;
const INTERFACES = `interface Settable { get total(): int; set total(v: int); }
class S implements Settable { private n: int = 1; get total(): int { return this.n; } set total(v: int) { this.n = v; } }
function up(s: Settable): void { s.total = 5; s.total += 2; }
let s = new S(); up(s); console.log(s.total);
let all: S[] = [s]; all[0].total = 8; console.log(all[0].total);
let found = all.find(x => x.total === 8); if (found) { found.total = 4; console.log(found.total); }
let m = new Map<string, S>(); m.set("k", new S()); const k = m.get("k"); console.log(k?.total ?? 0);
class List { private xs: int[] = []; get items(): int[] { return this.xs; } set items(v: int[]) { this.xs = v.slice(); } }
let l = new List(); const src = [1, 2]; l.items = src; l.items.push(3); console.log(l.items.join(), src.join()); l.items = [...l.items, 4]; console.log(l.items.length);
`;
const CONSTRUCTORS = `class Counter {
  private n: int = 0; private names: string[] = []; readonly id: int;
  constructor(id: int, first: string, more: string[]) {
    // The identifier.
    this.id = id * 2;
    const label = first + "!";
    this.add(first);
    // All the others.
    for (const m of more) this.add(m);
    if (this.count() > 2) { this.n += 100; this.names.push(label); }
    console.log("built", this.n, this.names.join(), this.count(), first);
  }
  add(s: string): void { this.names.push(s); this.n++; }
  count(): int { return this.names.length; }
}
const c = new Counter(4, "a", ["b", "c"]); console.log(c.id, c.count());
class Quiet { text: string; constructor(private word: string) { this.text = word; console.log(this.shout()); } shout(): string { return this.word.toUpperCase() + this.text; } }
const q = new Quiet("w"); console.log(q.text, q.shout());
class Age { private a: int = 0; constructor(age: int) { this.age = age; } get age(): int { return this.a; } set age(v: int) { if (v < 0) throw new Error("negative age: " + v); this.a = v; } }
try { console.log(new Age(3).age); console.log(new Age(-1).age); } catch (e) { console.log((e as Error).message); }
abstract class Base { abstract get id(): int; describe(): string { return "#" + this.id; } }
class Item extends Base { label: string = ""; constructor(private num: int) { super(); this.label = this.describe() + "/" + this.id; } get id(): int { return this.num; } }
console.log(new Item(5).label);
class Inner { v: int = 0; bump(): void { this.v++; } } class Holder { private i: Inner = new Inner(); cb: (x: int) => int; constructor() { this.cb = x => x + 1; this.i.bump(); this.twice(); this.i.bump(); } twice(): void { this.i.bump(); this.i.bump(); } get v(): int { return this.i.v; } }
const h = new Holder(); console.log(h.v, h.cb(1));
class G<T> { private xs: T[] = []; constructor(x: T) { this.put(x); } put(x: T): void { this.xs.push(x); } get n(): int { return this.xs.length; } } console.log(new G<string>("a").n);
class Cart { private items: string[] = []; private total: int = 0; note?: string; readonly id: int;
  constructor(id: int, xs: string[]) { this.id = id; for (const x of xs) { this.items.push(x); this.total += x.length; } this.note = this.items.join("+") + this.total; } text(): string { return this.id + ":" + (this.note ?? "") + this.items.length + this.total; } }
console.log(new Cart(1, ["ab", "c"]).text());
class N { a: int = 2; b: int = 3; constructor() { this.a = this.a * this.b; this.b++; } } const n2 = new N(); console.log(n2.a, n2.b);
`;
const TEMP = `export class Temp { private c: double = 0.0; constructor(c: double) { this.degrees = c; } get degrees(): double { return this.c; } set degrees(v: double) { if (v < -273.0) throw new Error("cold"); this.c = v; } }
export function make(n: double): Temp { return new Temp(n); }
`;
const MAIN = `import { make, Temp } from "./temp.js";
interface Water { degrees: double }
let w: Water = { degrees: 1.5 }; w.degrees = 2.5;
let t: Temp = make(3.5);
t.degrees = 4.5; t.degrees += w.degrees; console.log(t.degrees);
try { t.degrees = -400.5; } catch (e) { console.log((e as Error).message, t.degrees); }
`;

describe.skipIf(!hasRustc())("setters: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-setters-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const node = async (file: string) => (await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file])).stdout.replace(/\r/g, "");

  it.each([["example", ""], ["all", ALL], ["interfaces", INTERFACES], ["constructors", CONSTRUCTORS]])("%s", async (name, source) => {
    const file = name === "example" ? "examples/setters.ts" : join(dir, name + ".ts");
    if (source) writeFileSync(file, source);
    const expected = await node(file);
    const native = compileAndRun(source || readFileSync(file, "utf8"));
    expect(native).toMatchObject({ code: 0, warnings: "" });
    expect(native.stdout.replace(/\r/g, "").split("\n")).toEqual(expected.split("\n"));
  }, 300_000);

  it("a class of another module", async () => {
    const folder = join(dir, "modules");
    mkdirSync(folder);
    writeFileSync(join(folder, "temp.ts"), TEMP);
    writeFileSync(join(folder, "main.ts"), MAIN);
    const native = await run(process.execPath, ["--import", "tsx", "src/index.ts", "run", join(folder, "main.ts")]);
    expect(native.stdout.replace(/\r/g, "")).toBe(await node(join(folder, "main.ts")));
    expect(native.stderr).not.toContain("warning");
  }, 300_000);
});
