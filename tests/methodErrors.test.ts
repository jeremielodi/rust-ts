// Errors of methods and constructors that a try catches, from any module (src/codegen/methodErrors.ts).
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileFolder } from "../src/folders.js";
import { parse } from "../src/parser.js";
import { wasmBindings } from "../src/wasm.js";
import { hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);

const BOX = `class Box {
  n: int;
  constructor(n: int) { if (n < 0) throw new RangeError("negative"); this.n = n; }
  take(k: int): int { if (k > this.n) throw new Error("too many"); this.n -= k; return this.n; }
  twice(k: int): int { this.take(k); return this.take(k); }
}
`;

describe("errors of methods and constructors: the generated code", () => {
  it("does not change when no try can catch them", () => {
    const code = rust(BOX + "let b = new Box(5);\nconsole.log(b.twice(1));");
    expect(code).toContain("fn new(n: i32) -> Self {");
    expect(code).toContain("fn take(&mut self, k: i32) -> i32 {");
    expect(code).not.toContain("RustTsError");
  });

  it("returns a Result from the methods on the way to the try", () => {
    const code = rust(BOX + "try { let b = new Box(5); console.log(b.twice(1)); } catch { console.log(0); }");
    expect(code).toContain("fn new(n: i32) -> Result<Self, crate::RustTsError> {");
    expect(code).toContain("Ok(Self { n })");
    expect(code).toContain("fn twice(&mut self, k: i32) -> Result<i32, crate::RustTsError> {\n        self.take(k)?;\n        Ok(self.take(k)?)\n");
  });

  it("leaves the other methods of the class as they are", () => {
    const code = rust(BOX + "let b = new Box(5);\ntry { b.take(9); } catch { console.log(0); }\nconsole.log(b.twice(1));");
    expect(code).toContain("fn new(n: i32) -> Self {");
    expect(code).toContain("fn twice(&mut self, k: i32) -> i32 {");
    expect(code).toContain("self.take(k).unwrap_or_else(|error| error.uncaught())");
  });

  it("gives one signature to an interface and all its classes", () => {
    const code = rust(`interface Shape { area(): int; }
class Bad implements Shape { x: int = 1; area(): int { if (this.x > 0) throw new Error("no area"); return 1; } }
class Good implements Shape { x: int = 2; area(): int { return this.x; } }
function show(s: Shape): void { try { console.log(s.area()); } catch (e) { console.log(String(e)); } }
show(new Bad()); show(new Good());`);
    expect(code.match(/fn area\(&self\) -> Result<i32, crate::RustTsError>/g)).toHaveLength(3);
  });

  it("keeps an add() that throws as a method, not as the operator +", () => {
    const code = rust(`class V { x: int = 1; add(o: V): V { if (o.x > 3) throw new Error("x"); return new V(); } }
try { const a = new V(); const c = a.add(a); console.log(c.x); } catch { console.log(0); }`);
    expect(code).toContain("a.add(&a)");
    expect(code).not.toContain("std::ops::Add");
  });
});

describe("a value shown in a try", () => {
  it("can be a union, which has no toString() of its own", () => {
    const code = rust("type Id = string | int;\nlet id: Id = 7;\ntry { console.log(`${id}`); id = \"x\"; } catch { console.log(0); }\nconsole.log(`${id}`);");
    expect(code).toContain("impl std::fmt::Display for Id");
  });
});

describe("errors of a WebAssembly export", () => {
  it("are refused when they reach a try", () => {
    const source = "export function f(n: int): int { if (n < 0) throw new Error(\"x\"); return n; }\nexport function g(n: int): int { try { return f(n); } catch { return 0; } }";
    expect(() => wasmBindings(parse(source), rust(source))).toThrow("the errors of the WebAssembly export f reach a try/catch");
    expect(() => wasmBindings(parse(source.replace("return f(n)", "return n")), rust(source.replace("return f(n)", "return n")))).not.toThrow();
  });
});

describe("errors of a module used by several programs", () => {
  it("writes the same Rust for the program that catches them and for the other", () => {
    const dir = mkdtempSync(join(tmpdir(), "rust-ts-shared-errors-"));
    try {
      mkdirSync(join(dir, "app"));
      writeFileSync(join(dir, "app", "lib.ts"), `export class Svc { n: int = 2; get(i: int): int { if (i > this.n) throw new Error("over"); return i; } size(): int { return this.n; } }
export function half(n: int): int { if (n < 0) throw new Error("negative"); return n - 1; }`);
      writeFileSync(join(dir, "app", "one.ts"), `import { Svc } from "./lib";\ntry { console.log(new Svc().get(3)); } catch (e) { console.log(String(e)); }`);
      writeFileSync(join(dir, "app", "two.ts"), `import { Svc, half } from "./lib";\nconsole.log(new Svc().get(2), new Svc().size(), half(4));`);
      compileFolder({ command: "emit", input: join(dir, "app"), output: join(dir, "out"), native: false, dev: true, programArgs: [] } as Parameters<typeof compileFolder>[0], undefined as never);
      const lib = readFileSync(join(dir, "out", "lib.rs"), "utf8");
      expect(lib).toContain("pub fn get(&self, i: i32) -> Result<i32, crate::RustTsError> {");
      expect(lib).toContain("pub fn size(&self) -> i32 {");
      expect(lib).toContain("pub fn half(n: i32) -> Result<i32, crate::RustTsError> {");
      expect(readFileSync(join(dir, "out", "two.rs"), "utf8")).toContain("half(4).unwrap_or_else(|error| error.uncaught())");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("errors of methods and constructors: refused programs", () => {
  const thrown = "if (this.x > 0) throw new Error(\"x\");";
  it.each([
    ["an operator", `class V implements Add<V, V> { x: int = 1; add(o: V): V { ${thrown} return new V(); } }\ntry { const a = new V(); const c = a.add(a); console.log(c.x); } catch { console.log(0); }`, "the errors of `V.add` reach a try/catch, and it is an operator in Rust"],
    ["toString called", `class V { x: int = 1; toString(): string { ${thrown} return "v"; } }\ntry { const a = new V(); console.log(a.toString()); } catch { console.log(0); }`, "the errors of `V.toString` reach a try/catch"],
    ["toString in a text", `class V { x: int = 1; toString(): string { ${thrown} return "v"; } }\nconst a = new V();\ntry { console.log("v: " + a); } catch { console.log(0); }`, "toString() of a value put in a text, cannot be caught yet"],
    ["next in a loop", `class It implements Iterator<int> { x: int = 1; next(): IteratorResult<int> { ${thrown} return { value: 1, done: false }; } [Symbol.iterator](): It { return this; } }\ntry { for (const v of new It()) console.log(v); } catch { console.log(0); }`, "the next() of an iterator"],
    ["ensures", `class V { x: int = 1; f(): int { ensures((r) => r > 0); ${thrown} return 1; } }\ntry { console.log(new V().f()); } catch { console.log(0); }`, "the errors of `V.f` reach a try/catch, and it has ensures contracts"],
    ["a callback", `class V { x: int = 1; f(n: int): int { ${thrown} return n; } }\nconst v = new V();\ntry { const r = [1].map(n => v.f(n)); console.log(r.length); } catch { console.log(0); }`, "an error thrown in a callback cannot be caught yet"],
  ])("%s", (_, source, message) => {
    expect(() => rust(source)).toThrow(message);
  });
});

const PROGRAMS: Record<string, string> = {
  account: `class Account {
  private balance: int;
  readonly owner: string;
  log: string[] = [];
  constructor(owner: string, balance: int) {
    if (balance < 0) throw new RangeError("negative balance: " + balance);
    this.owner = owner;
    this.balance = balance;
  }
  withdraw(n: int): int {
    this.log.push("try " + n);
    if (n > this.balance) throw new Error(\`\${this.owner} has only \${this.balance}\`);
    this.balance -= n;
    return this.balance;
  }
  twice(n: int): void {
    this.withdraw(n);
    this.withdraw(n);
  }
  static open(owner: string, text: string): Account {
    if (text === "") throw new TypeError("empty");
    return new Account(owner, text.length - 3);
  }
  safe(n: int): string {
    try {
      this.twice(n);
      return "ok";
    } catch (e) {
      return "safe: " + (e as Error).message;
    } finally {
      this.log.push("done");
    }
  }
  name(): string { return this.owner; }
}
function run(n: int): int {
  let a = new Account("Bob", n);
  a.twice(3);
  return a.withdraw(1);
}
for (const n of [-1, 0, 3, 6, 9]) {
  try {
    console.log(run(n));
  } catch (e) {
    if (e instanceof RangeError) console.log("range", e.message);
    else console.log(String(e));
  }
}
let a = new Account("Ann", 10);
console.log(a.withdraw(2));
console.log(a.safe(3), a.safe(5), a.log.join(","));
try { a.twice(100); } catch (e) { console.log(String(e), a.log.length); }
try { console.log(Account.open("Z", "abcdef").withdraw(2)); Account.open("Z", ""); } catch (e) { console.log(String(e)); }
try { console.log(Account.open("Z", "a").name()); } catch (e) { console.log(String(e)); }
try {
  try { a.withdraw(50); } finally { console.log("inner"); }
} catch { console.log("outer"); }
`,
  interfaces: `interface S { f(): int; label(): string; }
class A implements S { n: int = 0; f(): int { if (this.n == 0) throw new Error("zero"); return this.n; } label(): string { return "a"; } }
class B implements S { v: int = 5; f(): int { return this.v; } label(): string { return "b"; } }
function g(s: S): int { try { return s.f(); } catch (e) { console.log(String(e)); return -1; } }
function h<T extends S>(s: T): int { return s.f() + 1; }
function all(xs: S[]): int { let t = 0; for (const x of xs) t += x.f(); return t; }
console.log(g(new A()), g(new B()), new B().f());
try { console.log(h(new B())); console.log(h(new A())); } catch (e) { console.log(String(e)); }
const xs: S[] = [new B(), new A()];
try { console.log(all(xs)); } catch (e) { console.log(String(e), xs[0].label()); }
abstract class Base { abstract size(): int; check(): string { if (this.size() > 3) throw new Error("big " + this.size()); return "fine"; } }
class C1 extends Base { size(): int { return 2; } }
class C2 extends Base { size(): int { return 7; } }
const cs: Base[] = [new C1(), new C2()];
for (const c of cs) { try { console.log(c.check()); } catch (e) { console.log(String(e)); } }
`,
  closed: `interface Store<T> { put(x: T): int; first(): T; }
class L<T> implements Store<T> { xs: T[] = []; put(x: T): int { if (this.xs.length > 1) throw new Error("full"); this.xs.push(x); return this.xs.length; } first(): T { if (this.xs.length === 0) throw new Error("none"); return this.xs[0]; } }
class One implements Store<int> { v: int = 1; put(x: int): int { this.v = x; return 1; } first(): int { return this.v; } }
let stores: Store<int>[] = [new L<int>(), new One()];
for (let i = 0; i < 2; i++) {
  try { console.log(stores[i].first()); } catch (e) { console.log(String(e)); }
  try { for (let j = 0; j < 4; j++) console.log(stores[i].put(j)); } catch (e) { console.log(String(e)); }
}
console.log(stores[0].first());
`,
  generics: `interface Repo<T> { get(i: int): T; add(x: T): void; }
class Mem<T> implements Repo<T> {
  items: T[] = [];
  constructor(cap: int) { if (cap < 1) throw new Error("cap"); this.items = []; }
  get(i: int): T { if (i >= this.items.length) throw new RangeError("no item " + i); return this.items[i]; }
  add(x: T): void { this.items.push(x); }
}
class Stack<T> {
  private xs: T[] = [];
  push(x: T): Stack<T> { if (this.xs.length >= 2) throw new Error("full"); this.xs.push(x); return this; }
  pop(): T { const x = this.xs.pop(); if (x === undefined) throw new Error("empty"); return x; }
  peek(): T | undefined { return this.xs[this.xs.length - 1]; }
}
let s = new Stack<string>();
try { s.push("a").push("b").push("c"); } catch (e) { console.log(String(e)); }
try { console.log(s.pop(), s.peek()); console.log(s.pop()); console.log(s.pop()); } catch (e) { console.log(String(e)); }
class Box { inner: Stack<int> = new Stack<int>(); first: int = Box.start(3); static start(n: int): int { if (n > 5) throw new Error("start"); return n; } }
class Bad { v: int = Box.start(9); w: int = 1; }
try { let b = new Box(); console.log(b.first); b.inner.pop(); } catch (e) { console.log(String(e)); }
try { const b = new Bad(); console.log(b.v, b.w); } catch (e) { console.log(String(e)); }
try { let m = new Mem<int>(1); m.add(4); console.log(m.get(0)); m.get(3); } catch (e) { console.log(String(e)); }
try { const z = new Mem<int>(0); console.log(z.items.length); } catch (e) { console.log(String(e)); }
`,
  closures: `class T {
  n: int;
  constructor(n: int) { if (n > 9) throw new Error("n"); this.n = n; }
  f(k: int): int { if (k > this.n) throw new Error("k " + k); return this.n - k; }
  maps(k: int): int[] {
    const r = [1, 2, 3].map(x => { return x * 2; });
    this.f(k);
    const w = [3, 4].filter(x => { const y = x + 1; return y > 4; });
    return [...r, ...w];
  }
  opt(k: int): T | undefined { if (k > 5) throw new Error("opt"); return k > 2 ? new T(k) : undefined; }
}
const t = new T(4);
function m(k: int, o?: T): string {
  try {
    const v = t.opt(k)?.f(4) ?? t.f(k);
    const w = o?.f(1) ?? -1;
    const z = k > 1 && t.f(k) > 0 ? t.f(1) : t.f(2);
    return \`\${v} \${w} \${z} \${t.f(k)}\`;
  } catch (e) { return String(e); }
}
for (const k of [0, 1, 3, 4, 5, 6]) console.log(m(k), m(k, new T(1)), m(k, new T(0)));
try { console.log(t.maps(2).join()); console.log(t.maps(8).join()); } catch (e) { console.log(String(e)); }
let last = "";
for (let i = 0; i < 8; i++) { try { if (t.f(i) === 2) continue; last += i; } catch { break; } }
console.log(last);
`,
  values: `class P {
  x: int;
  constructor(x: int = 1) { if (x === 13) throw new Error("bad luck"); this.x = x; }
  kind(): string { switch (this.x) { case 1: return "one"; case 2: return "two"; default: throw new TypeError("kind " + this.x); } }
  even(n: int): boolean { if (n < 0) throw new Error("neg"); if (n === 0) return true; return this.odd(n - 1); }
  private odd(n: int): boolean { if (n === 0) return false; return this.even(n - 1); }
  sum(xs: int[]): int { let t = 0; for (const v of xs) { if (v > 9) throw new Error("v" + v); t += v; } return t; }
  copy(): P { return new P(this.x + 1); }
  names(): string[] { if (this.x > 20) throw new Error("names"); return ["a", "b"]; }
}
function wrap(p: P, xs: int[]): string { return p.kind() + p.sum(xs) + p.names().join("-") + p.names()[0]; }
const cases: int[][] = [[1, 2], [1, 20], [3]];
for (let i = 1; i < 4; i++) {
  for (const c of cases) {
    try { console.log(wrap(new P(i), c)); } catch (e) { console.log(i, String(e)); }
  }
}
try { console.log(new P().even(7), new P().even(8), new P(12).copy().x); } catch (e) { console.log(String(e)); }
let ps: P[] = [];
try { for (let i = 11; i < 20; i++) ps.push(new P(i)); } catch (e) { console.log(String(e), ps.length); }
let m = new Map<string, P>();
m.set("a", new P(2));
try { console.log(m.get("a")!.kind()); m.set("b", new P(13)); } catch (e) { console.log(String(e), m.size); }
let q: P | undefined = undefined;
try { q = new P(5); q.kind(); } catch (e) { console.log(String(e)); }
console.log(q === undefined ? 0 : q.x);
`,
  cart: `class Line { sku: string; qty: int; constructor(sku: string, qty: int) { this.sku = sku; this.qty = qty; } }
class Cart {
  lines: Line[] = [];
  add(line: Line): Line {
    if (line.qty <= 0) throw new RangeError(\`quantity of \${line.sku}\`);
    this.lines.push(new Line(line.sku, line.qty));
    return line;
  }
}
class Vec2 {
  x: int;
  constructor(x: int) { this.x = x; }
  add(o: Vec2): Vec2 { if (this.x + o.x > 10) throw new RangeError("too far"); return new Vec2(this.x + o.x); }
}
let c = new Cart();
for (const q of [1, 0]) { try { console.log(c.add(new Line("p" + q, q)).sku, c.lines.length); } catch (e) { console.log(String(e), c.lines.length); } }
const v = new Vec2(4);
try { const w = v.add(v); console.log(w.x); console.log(w.add(v).x); } catch (e) { console.log(String(e)); }
`,
  async: `class Repo {
  rows: string[] = ["a", "b"];
  async find(i: int): Promise<string> {
    if (i >= this.rows.length) throw new RangeError("no row " + i);
    return this.rows[i];
  }
  async parse(text: string): Promise<int> { const v: int[] = JSON.parse(text); return v.length; }
}
class Service {
  private repo: Repo = new Repo();
  async get(i: int): Promise<string> { const r = await this.repo.find(i); return "<" + r + ">"; }
  async count(t: string): Promise<int> { return await this.repo.parse(t); }
}
const service = new Service();
export async function main(): Promise<void> {
  for (const i of [0, 1, 2]) {
    try { console.log(await service.get(i)); } catch (e) { console.log(String(e)); } finally { console.log("f"); }
  }
  try { console.log(await service.count("[1,2]")); console.log(await service.count("[1,")); } catch (e) { console.log((e as Error).name); }
}
`,
};

const MODULES: Record<string, string> = {
  "deep.ts": `export function check(n: int): int { if (n > 100) throw new RangeError("deep " + n); return n; }
`,
  "lib.ts": `import { check } from "./deep";
export function f(n: int): int { if (n < 0) throw new Error("neg"); return check(n); }
export class A {
  n: int;
  constructor(n: int) { if (n < 0) throw new Error("negc"); this.n = n; }
  g(): int { if (this.n == 0) throw new Error("zero"); return check(this.n); }
}
export interface Shape { area(): int; }
export function total(xs: Shape[]): int { let t = 0; for (const x of xs) t += x.area(); return t; }
class Service { private a: A = new A(3); find(k: int): string { if (k > this.a.g()) throw new Error("not found " + k); return "row " + k; } }
export default new Service();
`,
  "main.ts": `import { f, A, total, type Shape } from "./lib";
import service from "./lib";
import { check as verify } from "./deep";
class Sq implements Shape { s: int; constructor(s: int) { this.s = s; } area(): int { if (this.s > 5) throw new Error("large"); return this.s * this.s; } }
try { console.log(f(1)); console.log(f(-1)); } catch (e) { console.log(String(e)); }
try { console.log(new A(0).g()); } catch (e) { console.log(String(e)); }
try { console.log(new A(-1).g()); } catch (e) { console.log(String(e)); }
try { console.log(new A(101).g()); } catch (e) { console.log(String(e)); }
try { console.log(total([new Sq(2), new Sq(3)])); console.log(total([new Sq(2), new Sq(9)])); } catch (e) { console.log(String(e)); }
try { console.log(service.find(2)); console.log(service.find(9)); } catch (e) { console.log(String(e)); }
try { verify(300); } catch (e) { console.log(String(e)); }
console.log(f(7), verify(8));
`,
};

describe.skipIf(!hasRustc())("errors of methods and constructors: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-method-errors-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it.concurrent.each(["example", "modules", ...Object.keys(PROGRAMS)])("prints what Node.js prints: %s", async name => {
    const own = join(dir, name), exe = join(own, "main.exe");
    mkdirSync(own);
    const files = name === "modules" ? MODULES : name === "example" ? {} : { "main.ts": PROGRAMS[name]! };
    for (const [file, text] of Object.entries(files)) writeFileSync(join(own, file), text);
    const main = name === "example" ? "examples/methodErrors.ts" : join(own, "main.ts");
    const launcher = name === "async" ? ["examples/async/run.mjs"] : [];
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", ...launcher, main]);
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", main, "--dev", "-o", exe]);
    expect(build.stderr).not.toContain("warning:");
    const native = await run(exe);
    expect(native.stdout.replace(/\r/g, "")).toBe(node.stdout.replace(/\r/g, ""));
    expect(native.stdout.length).toBeGreaterThan(20);
  }, 240_000);
});
