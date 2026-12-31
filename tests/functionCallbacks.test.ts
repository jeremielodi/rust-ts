// Errors thrown in the callbacks given to the functions of the program (src/codegen/callbackParams.ts).
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileFolder } from "../src/folders.js";
import { hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);

const CHECK = `function check(n: int): int { if (n < 0) throw new Error("negative"); return n; }
`;
const APPLY = CHECK + `function apply(n: int, f: (n: int) => int): int { return f(n); }
`;
const tried = (code: string): string => `\ntry { ${code} } catch { console.log(0); }`;

describe("errors of callbacks given to functions: the generated code", () => {
  it("does not change when no try can catch them", () => {
    const code = rust(APPLY + "console.log(apply(1, n => check(n)), apply(1, check));");
    expect(code).toContain("fn apply(n: i32, f: impl Fn(i32) -> i32) -> i32 {");
    expect(code).not.toContain("RustTsError");
  });

  it("does not change when the callbacks cannot throw", () => {
    const code = rust(APPLY + tried("console.log(check(1), apply(1, n => n * 2));"));
    expect(code).toContain("fn apply(n: i32, f: impl Fn(i32) -> i32) -> i32 {");
  });

  it("gives the errors of the callback to the caller of the function", () => {
    const code = rust(APPLY + tried("console.log(apply(1, n => check(n)), apply(1, check), apply(1, n => n));"));
    expect(code).toContain("fn apply(n: i32, f: impl Fn(i32) -> Result<i32, crate::RustTsError>) -> Result<i32, crate::RustTsError> {");
    expect(code).toContain("Ok(f(n)?)");
    expect(code).toContain("apply(1, |n: i32| Ok(check(n)?))");
    expect(code).toContain("apply(1, &check)");
    expect(code).toContain("apply(1, |n: i32| Ok(n))");
  });

  it("ends the program for a call outside the try", () => {
    const code = rust(APPLY + "console.log(apply(1, check));" + tried("console.log(apply(1, check));"));
    expect(code).toContain("apply(1, &check).unwrap_or_else(|error| error.uncaught())");
  });

  it("keeps the signature of a function that catches the errors itself", () => {
    const code = rust(CHECK + "function safe(n: int, f: (n: int) => int): int { try { return f(n); } catch { return 0; } }\nconsole.log(safe(1, check));");
    expect(code).toContain("fn safe(n: i32, f: impl Fn(i32) -> Result<i32, crate::RustTsError>) -> i32 {");
  });

  it("accepts a function whose errors are caught elsewhere", () => {
    const code = rust(CHECK + "function plain(f: (n: int) => int): int { return f(1); }" + tried("console.log(check(1));") + "\nconsole.log(plain(check));");
    expect(code).toContain("fn plain(f: impl Fn(i32) -> i32) -> i32 {");
    expect(code).toContain("check(arg0).unwrap_or_else(|error| error.uncaught())");
  });
});

describe("errors of callbacks given to a module used by several programs", () => {
  it("writes the same Rust for the program that throws and for the other", () => {
    const dir = mkdtempSync(join(tmpdir(), "rust-ts-shared-callbacks-"));
    try {
      mkdirSync(join(dir, "app"));
      writeFileSync(join(dir, "app", "lib.ts"), "export function apply(n: int, f: (n: int) => int): int { return f(n) + 1; }");
      writeFileSync(join(dir, "app", "one.ts"), `import { apply } from "./lib";\ntry { console.log(apply(1, n => { if (n > 0) throw new Error("over"); return n; })); } catch (e) { console.log(String(e)); }`);
      writeFileSync(join(dir, "app", "two.ts"), `import { apply } from "./lib";\nconsole.log(apply(2, n => n * 3));`);
      compileFolder({ command: "emit", input: join(dir, "app"), output: join(dir, "out"), native: false, dev: true, programArgs: [] } as Parameters<typeof compileFolder>[0], undefined as never);
      expect(readFileSync(join(dir, "out", "lib.rs"), "utf8")).toContain("f: impl Fn(i32) -> Result<i32, crate::RustTsError>) -> Result<i32, crate::RustTsError> {");
      expect(readFileSync(join(dir, "out", "two.rs"), "utf8")).toContain("apply(2, |n: i32| Ok(n * 3)).unwrap_or_else(|error| error.uncaught())");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("errors of callbacks given to functions: refused programs", () => {
  const callback = "an error thrown in a callback cannot be caught yet";
  const value = "the errors of a function kept in a variable, or given to a method that cannot stop, cannot be caught yet";
  const arrow = "an error thrown in an arrow function kept in a variable cannot be caught yet";
  it.each([
    ["a returned function", "function make(f: (n: int) => int): (n: int) => int { return x => f(x) + 1; }" + tried("const h = make(n => check(n)); console.log(h(1));"), callback],
    ["a callback that runs later", "function later(f: (n: int) => int): void { setTimeout(() => { f(-1); }, 5); }" + tried("later(n => check(n));"), callback],
    ["a callback kept in a field", "class Box { f: (n: int) => int; constructor(f: (n: int) => int) { this.f = f; } }" + tried("const b = new Box(n => check(n)); console.log(b.f(1));"), callback],
    ["a generator", "function* values(f: (n: int) => int): Generator<int> { yield f(-1); }" + tried("for (const x of values(n => check(n))) console.log(x);"), callback],
    ["an optional callback", "function maybe(f?: (n: int) => int): int { return f?.(-1) ?? 0; }\nfunction k(): int { return maybe(n => check(n)); }" + tried("console.log(k());"), callback],
    ["a callback called by sort", "function low(f: (n: int) => int): int { let xs = [2, 1]; xs.sort((a, b) => f(a) - b); return xs[0]; }\nfunction k(): int { return low(check); }" + tried("console.log(k());"), callback],
    ["a callback given to sort", "function low(f: (a: int, b: int) => int): int { let xs = [2, 1]; xs.sort(f); return xs[0]; }\nfunction k(): int { return low((a, b) => check(a) - b); }" + tried("console.log(k());"), value],
    ["a function given another name", "function k(): int { const g = check; return g(-1); }" + tried("console.log(k());"), value],
    ["a kept arrow", "function call(f: (n: int) => int): int { return f(-1); }\nfunction k(): int { const g = (n: int): int => check(n); return call(g); }" + tried("console.log(k());"), arrow],
    ["a kept arrow that calls the callback", "function call(f: (n: int) => int): int { const g = (n: int): int => f(n); return g(-1); }\nfunction k(): int { return call(check); }" + tried("console.log(k());"), arrow],
  ])("%s", (_, source, message) => {
    expect(() => rust(CHECK + source)).toThrow(message);
  });

  it("accepts them when no error can reach a try", () => {
    expect(() => rust(CHECK + "function make(f: (n: int) => int): (n: int) => int { return x => f(x) + 1; }\nconst h = make(n => check(n));\nconsole.log(h(1));")).not.toThrow();
    expect(() => rust(APPLY + "const k = 2;\nconst g = (n: int): int => n * k;" + tried("console.log(apply(1, g), apply(1, check));"))).not.toThrow();
  });
});

const LIB = `export interface Row { id: int; name: string; }
export function apply(n: int, f: (n: int) => int): int { return inner(n, f); }
function inner(n: int, f: (n: int) => int): int { return f(n) + 1; }
export function each<T>(xs: T[], f: (x: T, i: int) => void): void { let i = 0; for (const x of xs) { f(x, i); i += 1; } }
export interface Source { load(f: (r: Row) => boolean): string[]; }
export class Table implements Source {
  rows: Row[] = [];
  add(r: Row): void { this.rows.push(r); }
  load(f: (r: Row) => boolean): string[] { let out: string[] = []; for (const r of this.rows) if (f(r)) out.push(r.name); return out; }
}
export function check(n: int): int { if (n < 0) throw new Error("negative " + n); return n * 2; }
`;

const PROGRAMS: Record<string, string> = {
  numbers: `function check(n: int): int { if (n < 0) throw new Error("negative " + n); return n * 2; }
function plus(n: int): int { return n + 1; }
function apply(n: int, f: (n: int) => int): int { return f(n) + 1; }
function twice(n: int, f: (n: int) => int): int { const a = f(n); return apply(a - 5, f) + f(a); }
function safe(n: int, f: (n: int) => int): int { try { return f(n); } catch (e) { console.log("safe", String(e)); return -1; } }
function all(xs: int[], f: (n: int) => int): int[] { return xs.map(f); }
function each(xs: int[], f: (n: int, i: int) => void): void { let i = 0; for (const x of xs) { f(x, i); i += 1; } }
function each2(xs: int[], f: (n: int) => void): void { xs.forEach(x => f(x)); }
function keep<T>(xs: T[], f: (x: T) => boolean): T[] { return xs.filter(x => f(x)); }
function conv<T, U>(x: T, f: (x: T) => U): U { return f(x); }
for (const n of [1, 5, -1]) {
  try { console.log(apply(n, x => check(x))); } catch (e) { console.log(String(e)); }
  try { console.log(apply(n, check)); } catch (e) { console.log(String(e)); }
  try { console.log(apply(n, plus)); } catch (e) { console.log(String(e)); }
  try { console.log(apply(n, x => x * 3)); } catch (e) { console.log(String(e)); }
  try { console.log(twice(n, x => { const y = check(x); if (y > 9) throw new RangeError("big " + y); return y; })); } catch (e) { console.log(String(e)); }
  try { console.log(twice(n, check)); } catch (e) { console.log(String(e)); }
  console.log(safe(n, x => check(x)), safe(n, check), safe(n, plus));
  try { console.log(all([1, n], check).join(), all([n], x => check(x) + 1).join()); } catch (e) { console.log(String(e)); }
  try { each([4, n], (x, i) => { if (x < 0) throw new TypeError("at " + i); console.log(x, i); }); } catch (e) { console.log(String(e)); }
  try { each2([4, n], x => { check(x); }); console.log("ok"); } catch (e) { console.log(String(e)); }
  try { each2([4, n], x => { console.log(x); }); } catch (e) { console.log(String(e)); }
  try { console.log(keep([4, n], x => check(x) > 3).length, keep(["a", "bb"], s => s.length > n).join()); } catch (e) { console.log(String(e)); }
  try { console.log(conv(n, x => "v" + check(x)), conv("abc", s => check(s.length - 4 + n))); } catch (e) { console.log(String(e)); }
}
function outer(n: int): int { return apply(n, check) + apply(1, x => check(x + n)); }
try { console.log(outer(3), outer(-1)); } catch (e) { console.log(String(e)); }
try { console.log([1, -2].map(x => apply(x, check)).join()); } catch (e) { console.log(String(e)); }
try { console.log([1, -2].map(x => safe(x, y => apply(y, z => check(z)))).join()); } catch (e) { console.log(String(e)); }
try { console.log(apply(3, x => { let r = 100; try { r = check(x - 9); } catch { r += 1; } return r; })); } catch (e) { console.log(String(e)); }
try { try { console.log(apply(-3, check)); } finally { console.log("fin"); } } catch (e) { console.log(String(e)); }
console.log(apply(2, check), apply(2, plus), all([1, 2], check).join());
try { console.log(apply(1, x => [x, -x].map(y => check(y)).length)); } catch (e) { console.log(String(e)); }
`,
  objects: `interface User { id: int; name: string; }
function valid(u: User): boolean { if (u.name === "") throw new TypeError("no name " + u.id); return true; }
function shout(s: string): string { if (s.length > 3) throw new Error("long " + s); return s.toUpperCase(); }
class Item { n: int; constructor(n: int) { this.n = n; } price(): int { if (this.n > 5) throw new RangeError("dear " + this.n); return this.n * 10; } }
function sumOf<T>(xs: T[], f: (x: T) => int): int { let t = 0; for (const x of xs) t += f(x); return t; }
interface Visitor { visit(xs: int[], f: (x: int) => int): int; }
class Sum implements Visitor { visit(xs: int[], f: (x: int) => int): int { let t = 0; for (const x of xs) t += f(x); return t; } }
class Max implements Visitor { base: int = 0; visit(xs: int[], f: (x: int) => int): int { let t = this.base; for (const x of xs) { const y = f(x); if (y > t) t = y; } return t; } }
class Store {
  users: User[] = [];
  first: string;
  constructor(name: string, clean: (s: string) => string) { this.first = clean(name); }
  add(u: User): void { this.users.push(u); }
  where(f: (u: User) => boolean): string[] { let out: string[] = []; for (const u of this.users) if (f(u)) out.push(u.name); return out; }
  count(f: (u: User) => boolean): int { return this.users.filter(u => f(u)).length; }
  count2(f: (u: User) => boolean): int { return this.users.filter(f).length; }
  static make(n: int, f: (i: int) => string): Store { let s = new Store(f(n), x => x); return s; }
}
for (const name of ["ann", "robert"]) { try { const s = new Store(name, shout); console.log(s.first); const q = new Store(name, x => shout(x) + "!"); console.log(q.first); } catch (e) { console.log(String(e)); } }
let s = new Store("x", x => x);
s.add({ id: 1, name: "bob" });
try { console.log(s.where(valid).join(), s.where(u => valid(u) && u.id > 1).length, s.count(valid), s.count2(valid), s.count2(u => valid(u))); } catch (e) { console.log(String(e)); }
s.add({ id: 2, name: "" });
try { console.log(s.where(valid).join()); } catch (e) { console.log(String(e)); }
try { console.log(s.count(u => valid(u))); } catch (e) { console.log(String(e)); }
try { console.log(s.count2(valid)); } catch (e) { console.log(String(e)); }
try { console.log(Store.make(3, i => shout("n" + i)).first, Store.make(3333, i => shout("n" + i)).first); } catch (e) { console.log(String(e)); }
for (const k of [2, 7]) { try { console.log(sumOf([new Item(1), new Item(k)], i => i.price()), sumOf(["a", "b"], t => t.length)); } catch (e) { console.log(String(e)); } }
const vs: Visitor[] = [new Sum(), new Max()];
for (const v of vs) { try { console.log(v.visit([1, 2], x => x + 1)); console.log(v.visit([1, -2], x => { if (x < 0) throw new Error("neg"); return x; })); } catch (e) { console.log(String(e)); } }
const m = new Max();
console.log(m.visit([3, 4], x => x));
function run(v: Visitor, xs: int[]): int { return v.visit(xs, x => { if (x === 13) throw new Error("unlucky"); return x; }); }
try { console.log(run(m, [1, 2])); console.log(run(new Sum(), [13])); } catch (e) { console.log(String(e)); }
function users(us: User[], f: (u: User) => User): User[] { let out: User[] = []; for (const u of us) out.push(f(u)); return out; }
try { const r = users(s.users, u => { if (u.id > 1) throw new Error("id"); const c: User = { id: u.id + 1, name: u.name }; return c; }); console.log(r.length); } catch (e) { console.log(String(e)); }
function find(us: User[], f: (u: User) => boolean): User | undefined { for (const u of us) if (f(u)) return u; return undefined; }
try { console.log(find(s.users, u => valid(u))?.name ?? "-"); console.log(find(s.users, u => valid(u) && u.id === 9)?.name ?? "-"); } catch (e) { console.log(String(e)); }
`,
  bodies: `function check(n: int): int { if (n < 0) throw new Error("negative " + n); return n * 2; }
function both(n: int, f: (n: int) => int, g: (n: int) => string): string { const a = f(n); return g(a) + "/" + a; }
function each(xs: int[], f: (n: int) => void): void { for (const x of xs) f(x); }
function mapText(xs: string[], f: (s: string) => string): string[] { let out: string[] = []; for (const x of xs) out.push(f(x)); return out; }
function retry(times: int, f: (i: int) => int): int { for (let i = 0; i < times; i += 1) { try { return f(i); } catch (e) { console.log("retry", String(e)); } } return f(times); }
function pick<K, V>(k: K, v: V, f: (k: K, v: V) => boolean): V | undefined { return f(k, v) ? v : undefined; }
function test(xs: int[], f: (n: int) => boolean): boolean { if (xs.length > 0 && f(xs[0])) return true; return xs.some(f) || !xs.every(x => f(x)); }
function ifs(n: int, f: (n: int) => boolean): string { let out = f(n) ? "yes" : "no"; let k = 0; while (f(k) && k < 3) k += 1; switch (k) { case 0: out += "0"; break; default: out += f(k) ? "t" : "f"; } return out; }
function lazily(f: (n: int) => int): int { const v: int | undefined = [1, 2].find(x => f(x) > 2); return v ?? f(9); }
function curry(n: int, f: (n: int) => int): int { return both(n, x => f(x), s => "s" + f(s)).length; }
for (const n of [2, -2]) {
  try { console.log(both(n, x => x + 1, s => "g" + check(s))); } catch (e) { console.log(String(e)); }
  try { console.log(both(n, check, s => "g" + s)); } catch (e) { console.log(String(e)); }
  try { each([1, n], x => check(x)); console.log("each"); } catch (e) { console.log(String(e)); }
  try { each([1, n], x => { if (x < 0) { throw new RangeError("r" + x); } else { console.log(x); } }); } catch (e) { console.log(String(e)); }
  try { each([n], x => { throw new Error("always " + x); }); } catch (e) { console.log(String(e)); }
  try { console.log(mapText(["a", "b"], s => { if (s === "b" && n < 0) throw new Error("b!"); return s + n; }).join()); } catch (e) { console.log(String(e)); }
  try { console.log(retry(2, i => check(i + n))); } catch (e) { console.log(String(e)); }
  try { console.log(pick("k", n, (k, v) => check(v) > 0 && k === "k") ?? 0); } catch (e) { console.log(String(e)); }
  try { console.log(test([3, n], x => check(x) > 9)); } catch (e) { console.log(String(e)); }
  try { console.log(ifs(n + 1, x => check(x) < 5)); } catch (e) { console.log(String(e)); }
  try { console.log(lazily(x => check(x + n)), curry(n, check)); } catch (e) { console.log(String(e)); }
}
const words = ["one", "three"];
try { console.log(mapText(words, w => words.map(x => { if (x.length > 4) throw new Error(w + x); return x; }).join()).length); } catch (e) { console.log(String(e)); }
try { console.log(both(1, x => { for (const w of words) { if (w === "three") throw new Error("in loop"); } return x; }, s => "" + s)); } catch (e) { console.log(String(e)); }
each([1], x => check(x));
`,
  temporaries: `function check(n: int): int { if (n < 0) throw new Error("negative " + n); return n * 2; }
interface U { n: int; s: string; }
function us(k: int): U[] { return [{ n: 1, s: "a" }, { n: k, s: "b" }]; }
for (const k of [5, -5]) {
  try { console.log([1, k].find(x => check(x) > 3) ?? 0, ["a", "b"].findLast(s => check(k) > 1 && s !== "z") ?? "-"); } catch (e) { console.log(String(e)); }
  try { console.log(us(k).find(u => check(u.n) > 3)?.s ?? "none"); } catch (e) { console.log(String(e)); }
  try { const u = us(k).find((u, i) => check(u.n) > 3 && i > 0); console.log(u?.s ?? "none"); } catch (e) { console.log(String(e)); }
}
`,
  modules: `import { apply, each, Table, check, type Source, type Row } from "./lib.ts";
import * as lib from "./lib.ts";
class Empty implements Source { load(f: (r: Row) => boolean): string[] { const r: Row = { id: -1, name: "none" }; return f(r) ? ["x"] : []; } }
let t = new Table();
t.add({ id: 1, name: "a" });
t.add({ id: 13, name: "b" });
function names(s: Source, max: int): string { return s.load(r => { if (r.id > max) throw new RangeError("id " + r.id); if (r.id < 0) throw new Error("empty"); return true; }).join(); }
for (const max of [20, 5]) { try { console.log(names(t, max)); } catch (e) { console.log(String(e)); } }
try { console.log(names(new Empty(), 1)); } catch (e) { console.log(String(e)); }
for (const n of [1, -1]) {
  try { console.log(apply(n, check)); } catch (e) { console.log(String(e)); }
  try { console.log(lib.apply(n, x => check(x) + 1)); } catch (e) { console.log(String(e)); }
  try { each([3, n], (x, i) => { check(x); console.log(x, i); }); } catch (e) { console.log(String(e)); }
  try { console.log(apply(n, lib.check)); } catch (e) { console.log(String(e)); }
}
console.log(apply(4, x => x), apply(4, check));
`,
  async: `class Repo { rows: string[] = ["a", "bb"]; async all(keep: (r: string) => boolean): Promise<string[]> { let out: string[] = []; for (const r of this.rows) if (keep(r)) out.push(r); return out; } }
function len(t: string): int { if (t === "bb") throw new Error("bad row " + t); return t.length; }
async function total(r: Repo, f: (t: string) => int): Promise<int> { const rows = await r.all(x => f(x) > 0); return rows.length; }
export async function main(): Promise<void> {
  const r = new Repo();
  try { console.log(await total(r, x => x.length)); console.log(await total(r, len)); } catch (e) { console.log(String(e)); }
  try { console.log((await r.all(x => { if (x === "a") throw new TypeError("no a"); return true; })).length); } catch (e) { console.log(String(e)); }
}
`,
};

describe.skipIf(!hasRustc())("errors of callbacks given to functions: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-function-callbacks-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it.concurrent.each(["example", ...Object.keys(PROGRAMS)])("prints what Node.js prints: %s", async name => {
    const own = join(dir, name), exe = join(own, "main.exe");
    mkdirSync(own);
    const main = name === "example" ? "examples/functionCallbacks.ts" : join(own, "main.ts");
    if (name !== "example") writeFileSync(main, PROGRAMS[name]!);
    if (name === "modules") writeFileSync(join(own, "lib.ts"), LIB);
    const launcher = name === "async" ? ["examples/async/run.mjs"] : [];
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", ...launcher, main]);
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", main, "--dev", "-o", exe]);
    expect(build.stderr).not.toContain("warning:");
    const native = await run(exe);
    expect(native.stdout.replace(/\r/g, "")).toBe(node.stdout.replace(/\r/g, ""));
    expect(native.stdout.length).toBeGreaterThan(20);
  }, 240_000);
});
