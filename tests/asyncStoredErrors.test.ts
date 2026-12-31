// Errors thrown in the async functions kept in fields, lists and maps (src/codegen/storedErrors.ts).
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileFolder } from "../src/folders.js";
import { hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);

const LIST = `async function check(n: int): Promise<int> { if (n < 0) throw new Error("negative"); return n; }
export async function k(): Promise<int> { let l: ((n: int) => Promise<int>)[] = []; l.push(check); l.push(async n => n + 1); return await l[0](1); }
`;
const future = (output: string): string => `Box<dyn Fn(i32) -> std::pin::Pin<Box<dyn std::future::Future<Output = ${output}>>>>`;
const main = (body: string): string => `export async function main(): Promise<void> { ${body} }`;

describe("errors of stored async functions: the generated code", () => {
  it("does not change when no try can catch them", () => {
    const code = rust(LIST + main("console.log(await k());"));
    expect(code).toContain(`Vec<${future("i32")}>`);
    expect(code).toContain("check(arg0).await }");
    expect(code).not.toContain("RustTsError");
  });

  it("gives a future of a Result to all the functions of a list", () => {
    const code = rust(LIST + main("try { console.log(await k()); } catch { console.log(0); }"));
    expect(code).toContain(`Vec<${future("Result<i32, crate::RustTsError>")}>`);
    expect(code).toContain("Ok(check(arg0).await?)");
    expect(code).toContain("Ok(n + 1)");
    expect(code).toContain("Ok(l[0](1).await?)");
  });

  it("does not change the functions that are not async", () => {
    const code = rust(LIST + main("const s: ((n: int) => int)[] = [n => n]; try { console.log(await k(), s[0](1)); } catch { console.log(0); }"));
    expect(code).toContain("Vec<Box<dyn Fn(i32) -> i32>>");
  });
});

describe("errors of stored functions called through an optional field", () => {
  it.each([
    ["kept in a const", "const h = o.hook; if (h) return h(n); return -1;", "h(n)?"],
    ["tested in place", "if (o.hook) return o.hook(n); return -1;", "hook(n)?"],
    ["compared with undefined", "if (o.hook !== undefined) { return o.hook(n); } return -1;", "hook(n)?"],
  ])("%s", (_, body, call) => {
    const code = rust(`interface Opt { hook?: (n: int) => int; }
function use(o: Opt, n: int): int { ${body} }
const o: Opt = { hook: n => { if (n > 1) throw new Error("big"); return n; } };
try { console.log(use(o, 2)); } catch { console.log(0); }`);
    expect(code).toContain(call);
    expect(code).not.toContain("uncaught())");
  });
});

describe("errors of async functions stored by a module used by several programs", () => {
  it("writes the same Rust for the program that throws and for the other", () => {
    const dir = mkdtempSync(join(tmpdir(), "rust-ts-shared-async-"));
    try {
      mkdirSync(join(dir, "app"));
      writeFileSync(join(dir, "app", "lib.ts"), "export class Bus { hs: ((n: int) => Promise<int>)[] = []; async emit(n: int): Promise<int> { for (const h of this.hs) await h(n); return n; } }");
      writeFileSync(join(dir, "app", "one.ts"), `import { Bus } from "./lib";\nexport async function main(): Promise<void> { let b = new Bus(); b.hs.push(async n => { if (n > 1) throw new Error("over"); return n; });\ntry { console.log(await b.emit(2)); } catch (e) { console.log(String(e)); } }`);
      writeFileSync(join(dir, "app", "two.ts"), `import { Bus } from "./lib";\nexport async function main(): Promise<void> { let b = new Bus(); b.hs.push(async n => n); console.log(await b.emit(2)); }`);
      compileFolder({ command: "emit", input: join(dir, "app"), output: join(dir, "out"), native: false, dev: true, programArgs: [] } as Parameters<typeof compileFolder>[0], undefined as never);
      expect(readFileSync(join(dir, "out", "lib.rs"), "utf8")).toContain(`hs: Vec<${future("Result<i32, crate::RustTsError>")}>`);
      expect(readFileSync(join(dir, "out", "two.rs"), "utf8")).toContain("Ok(n)");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("exported types that hold functions", () => {
  it("derive nothing, even when the function is in another type", () => {
    const code = rust("export interface Handler { run: (n: int) => int; }\nexport class Bus { handlers: Handler[] = []; }\nexport interface Plain { n: int; }");
    expect(code).toMatch(/PartialEq\)\]\npub struct Plain/);
    expect(code).not.toMatch(/PartialEq\)\]\npub struct (Bus|Handler)/);
  });
});

describe("errors of stored async functions: refused programs", () => {
  it("in Promise.all", () => {
    expect(() => rust(LIST + main("const l: ((n: int) => Promise<int>)[] = [check]; try { const r = await Promise.all([l[0](1), l[0](-1)]); console.log(r.length); } catch { console.log(0); }")))
      .toThrow("the errors of a call in Promise.all cannot reach a try or the caller yet");
  });
});

const LIB: Record<string, string> = {
  bus: `export interface Handler { name: string; run: (body: string) => Promise<int>; }
export class Bus {
  handlers: Handler[] = [];
  add(h: Handler): void { this.handlers.push(h); }
  async send(body: string): Promise<int> { let n: int = 0; for (const h of this.handlers) n += await h.run(body); return n; }
}
`,
  parse: `export async function size(body: string): Promise<int> { if (body === "") throw new RangeError("empty body"); return body.length; }
`,
};

const PROGRAMS: Record<string, string> = {
  places: `import { readFile } from "node:fs/promises";
interface Task { name: string; run: (n: int) => Promise<int>; }
async function check(n: int): Promise<int> {
  if (n < 0) throw new RangeError("negative " + n);
  return n * 2;
}
async function plain(n: int): Promise<int> { return n + 1; }
async function all(tasks: Task[], n: int): Promise<int> {
  let total: int = 0;
  for (const t of tasks) { total += await t.run(n); if (total > 1000) console.log(t.name); }
  return total;
}
async function got(s: string): Promise<void> { console.log("got", s); }
class Bus {
  subs: ((s: string) => Promise<void>)[] = [];
  on(f: (s: string) => Promise<void>): void { this.subs.push(f); }
  async emit(s: string): Promise<int> { for (const f of this.subs) await f(s); return this.subs.length; }
}
export async function main(): Promise<void> {
  const limit: int = 10;
  const tasks: Task[] = [
    { name: "check", run: check },
    { name: "plain", run: plain },
    { name: "limit", run: async n => { if (n > limit) throw new Error("over " + limit); return await check(n); } },
  ];
  for (const n of [1, -1, 11, 7]) {
    try { console.log(await all(tasks, n)); } catch (e) { console.log(String(e)); }
  }
  let m = new Map<string, (n: int) => Promise<int>>([["c", check]]);
  m.set("always", async n => { throw new TypeError("always " + n); });
  m.set("d", async n => await check(n));
  for (const k of ["c", "always", "d"]) { try { console.log(await m.get(k)!(3)); console.log(await m.get(k)!(-3)); } catch (e) { console.log(k, String(e)); } finally { console.log("done"); } }
  let bus = new Bus();
  bus.on(got);
  bus.subs.push(async s => { if (s === "bad") throw new Error("bad event"); });
  for (const s of ["ok", "bad"]) { try { console.log(await bus.emit(s)); } catch (e) { console.log((e as Error).message); } }
  const f = tasks[0].run;
  try { await f(-4); } catch (e) { console.log(String(e)); }
  const readers: ((p: string) => Promise<string>)[] = [async p => await readFile(p, "utf8"), async p => { const x: int[] = JSON.parse(p); return x.join("-"); }];
  for (const r of readers) { try { console.log(await r("[1,2]")); } catch (e) { console.log((e as Error).name); } }
}
`,
  generic: `async function len(k: string): Promise<int> { if (k === "") throw new Error("no key"); return k.length; }
class Cache<T> {
  load: (k: string) => Promise<T>;
  constructor(load: (k: string) => Promise<T>) { this.load = load; }
  async get(k: string): Promise<T> { return await this.load(k); }
}
class Job { works: ((n: int) => Promise<void>)[] = []; }
interface Opt { hook?: (n: int) => Promise<int>; }
async function use(o: Opt, n: int): Promise<int> { const h = o.hook; if (h) return await h(n); return -1; }
interface Unrelated { sync: (n: int) => int; }
export async function main(): Promise<void> {
  const c = new Cache<int>(len);
  for (const k of ["abc", ""]) { try { console.log(await c.get(k)); } catch (e) { console.log(String(e)); } }
  let j = new Job(); j.works.push(async n => { if (n === 2) throw new Error("two"); console.log("work", n); });
  for (const n of [1, 2]) { try { await j.works[0](n); } catch (e) { console.log(String(e)); } }
  const o: Opt = { hook: async n => { if (n > 1) throw new Error("big"); return n; } };
  for (const n of [1, 2]) { try { console.log(await use(o, n), await use({}, n)); } catch (e) { console.log(String(e)); } }
  const u: Unrelated = { sync: n => n + 1 };
  console.log(u.sync(1));
}
`,
  optional: `interface Opt { hook?: (n: int) => Promise<int>; done?: (s: string) => Promise<void>; }
async function big(n: int): Promise<int> { if (n > 1) throw new Error("big"); return n; }
async function a(o: Opt, n: int): Promise<int> { const h = o.hook; if (h) return await h(n); return -1; }
async function b(o: Opt, n: int): Promise<int> { if (o.hook) return await o.hook(n); return -1; }
async function c(o: Opt, n: int): Promise<int> { if (o.hook !== undefined) { return await o.hook(n); } return -1; }
async function d(o: Opt, n: int): Promise<int> { return await o.hook!(n); }
class Svc {
  opt: Opt;
  constructor(opt: Opt) { this.opt = opt; }
  async run(n: int): Promise<int> { const r = this.opt.hook ? await this.opt.hook(n) : 0; if (this.opt.done) await this.opt.done("r" + r); return r; }
}
export async function main(): Promise<void> {
  const o: Opt = { hook: big };
  try { console.log(await a(o, 1), await a(o, 2)); } catch (e) { console.log(String(e)); }
  try { console.log(await b(o, 1), await b(o, 2)); } catch (e) { console.log(String(e)); }
  try { console.log(await c(o, 1), await c(o, 2)); } catch (e) { console.log(String(e)); }
  try { console.log(await d(o, 1), await d(o, 2)); } catch (e) { console.log(String(e)); }
  const s = new Svc({ hook: big, done: async t => { if (t === "r0") throw new TypeError("zero"); console.log("done", t); } });
  for (const n of [1, 0, 5]) { try { console.log(await s.run(n)); } catch (e) { console.log((e as Error).name, (e as Error).message); } }
}
`,
  pipeline: `class E2 { items: string[] = []; }
async function halve(n: int): Promise<int> { if (n % 2 !== 0) throw new Error("odd " + n); return n / 2; }
class Pipeline {
  steps: ((n: int) => Promise<int>)[] = [];
  add(s: (n: int) => Promise<int>): void { this.steps.push(s); }
  async run(n: int): Promise<int> {
    let v: int = n;
    try { for (const s of this.steps) v = await s(v); }
    finally { console.log("end", v); }
    return v;
  }
}
async function retry(p: Pipeline, n: int, times: int): Promise<string> {
  for (let i: int = 0; i < times; i++) {
    try { return "ok " + await p.run(n + i); } catch (e) { console.log("try", i, String(e)); }
  }
  throw new Error("gave up");
}
export async function main(): Promise<void> {
  let p = new Pipeline();
  p.add(halve);
  p.add(halve);
  const words: string[] = ["a"];
  p.steps.push(async n => { for (const w of words) { if (n === 3) throw new RangeError(w + n); } return n; });
  try { console.log(await retry(p, 4, 1)); console.log(await retry(p, 1, 5)); console.log(await retry(p, 5, 2)); } catch (e) { console.log(String(e)); }
  const table: { [k: string]: int } = { x: 1 };
  console.log(Object.keys(table).length, words.length, new E2().items.length);
}
`,
  kinds: `interface Both { quick: (n: int) => int; slow: (n: int) => Promise<int>; text: (n: int) => Promise<string>; }
function pos(n: int): int { if (n < 0) throw new Error("sync neg"); return n; }
class Account {
  balance: int = 10;
  async take(n: int): Promise<int> { if (n > this.balance) throw new RangeError("only " + this.balance); this.balance -= n; return this.balance; }
}
interface Point { x: int; y: int; }
export async function main(): Promise<void> {
  const b: Both = { quick: pos, slow: async n => pos(n), text: async n => "t" + n };
  for (const n of [1, -1]) { try { console.log(b.quick(n), await b.slow(n), await b.text(n)); } catch (e) { console.log(String(e)); } }
  try { console.log(await b.slow(-2)); } catch (e) { console.log(String(e)); }
  const pts: ((p: Point) => Promise<Point>)[] = [];
  const swap: ((p: Point) => Promise<Point>)[] = [async p => { if (p.x === p.y) throw new Error("same"); return { x: p.y, y: p.x }; }];
  const points: Point[] = [{ x: 1, y: 2 }, { x: 3, y: 3 }, { x: 0, y: 1 }];
  for (const p of points) { try { const q = await swap[0](p); console.log(q.x, q.y); } catch (e) { console.log(String(e)); } }
  const only: ((n: int) => Promise<void>)[] = [async n => { throw new Error("never " + n); }];
  try { await only[0](1); console.log("no"); } catch (e) { console.log(String(e)); }
  const takes: ((n: int) => Promise<int>)[] = [async n => { let a = new Account(); await a.take(4); return await a.take(n); }];
  for (const n of [6, 7]) { try { console.log(await takes[0](n)); } catch (e) { console.log(String(e)); } }
  try { for (const f of takes) { const r = await f(8); if (r > 100) return; } } catch (e) { console.log("loop", String(e)); }
  const names: ((s: string) => Promise<string[]>)[] = [async s => { if (s === "") throw new Error("empty"); return s.split(","); }];
  for (const s of ["a,b", ""]) { try { const l = await names[0](s); console.log(l.length, l.join("+")); } catch (e) { console.log(String(e)); } }
  console.log(pts.length);
}
`,
  modules: `import { Bus, type Handler } from "./bus.ts";
import { size } from "./parse.ts";
export async function main(): Promise<void> {
  let bus = new Bus();
  const a: Handler = { name: "size", run: size };
  const b: Handler = { name: "json", run: async body => { const xs: int[] = JSON.parse(body); return xs.length; } };
  bus.add(a);
  bus.add(b);
  console.log(bus.handlers[0].name);
  for (const text of ["[1,2]", "", "{"]) { try { console.log(await bus.send(text)); } catch (e) { console.log((e as Error).name, (e as Error).message); } }
}
`,
  sync: `class Cache<T> {
  load: (k: string) => T;
  constructor(load: (k: string) => T) { this.load = load; }
  get(k: string): T { return this.load(k); }
}
interface Opt { hook?: (n: int) => int; }
function a(o: Opt, n: int): int { const h = o.hook; if (h) return h(n); return -1; }
function b(o: Opt, n: int): int { if (o.hook) return o.hook(n); return -1; }
function c(o: Opt, n: int): int { if (o.hook !== undefined) { return o.hook(n); } return -1; }
function d(o: Opt, n: int): int { return o.hook!(n); }

export async function main(): Promise<void> {
  const c1 = new Cache<int>(k => { if (k === "") throw new Error("no key"); return k.length; });
  for (const k of ["abc", ""]) { try { console.log(c1.get(k)); } catch (e) { console.log(String(e)); } }
  const o: Opt = { hook: n => { if (n > 1) throw new Error("big"); return n; } };
  try { console.log(a(o, 1), a(o, 2)); } catch (e) { console.log(String(e)); }
  try { console.log(b(o, 1), b(o, 2)); } catch (e) { console.log(String(e)); }
  try { console.log(c(o, 1), c(o, 2)); } catch (e) { console.log(String(e)); }
  try { console.log(d(o, 1), d(o, 2)); } catch (e) { console.log(String(e)); }
}
`,
};

describe.skipIf(!hasRustc())("errors of stored async functions: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-async-errors-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  // One at a time: the Cargo builds of the whole suite wait for one lock (src/buildCache.ts).
  it.each(["example", ...Object.keys(PROGRAMS)])("prints what Node.js prints: %s", async name => {
    const own = join(dir, name), exe = join(own, "main.exe");
    mkdirSync(own);
    const file = name === "example" ? "examples/async/storedErrors.ts" : join(own, "main.ts");
    if (name !== "example") writeFileSync(file, PROGRAMS[name]!);
    if (name === "modules") for (const [lib, source] of Object.entries(LIB)) writeFileSync(join(own, lib + ".ts"), source);
    const node = await run(process.execPath, ["--import", "tsx", "examples/async/run.mjs", file]);
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", file, "--dev", "-o", exe]);
    expect(build.stderr).not.toContain("warning:");
    const native = await run(exe);
    expect(native.stdout.replace(/\r/g, "")).toBe(node.stdout.replace(/\r/g, ""));
    expect(native.stdout.length).toBeGreaterThan(20);
  }, 600_000);
});
