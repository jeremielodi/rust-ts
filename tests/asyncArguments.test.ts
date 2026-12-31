// Async arrow functions given to functions, methods and constructors (src/codegen/asyncArguments.ts).
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileProject } from "../src/compiler.js";
import { compileFolder } from "../src/folders.js";
import { hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);
const main = (body: string): string => `export async function main(): Promise<void> { ${body} }`;
const GO = "async function go(f: (n: int) => Promise<int>): Promise<int> { return await f(1); }\n";
const BUS = `class Bus { subs: ((n: int) => Promise<void>)[] = []; on(k: string, f: (n: int) => Promise<void>): void { this.subs.push(f); } async emit(n: int): Promise<int> { for (const f of this.subs) await f(n); return n; } }
`;

describe("async arrow functions given to calls: the generated code", () => {
  it("boxes the function", () => {
    const code = rust(GO + main("console.log(await go(async n => n + 1));"));
    expect(code).toContain("async fn go(f: Box<dyn Fn(i32) -> std::pin::Pin<Box<dyn std::future::Future<Output = i32>>>>) -> i32");
    expect(code).toContain("go(Box::new(|n: i32| {");
    expect(code).toContain("Box::pin(async move { n + 1 })");
  });

  it("takes the name of an async function", () => {
    expect(rust("async function one(n: int): Promise<int> { return n; }\n" + GO + main("console.log(await go(one));"))).toContain("one(arg0).await");
  });

  it("moves between threads in a server only", () => {
    const local = rust(BUS + main('let b = new Bus(); b.on("a", async n => { console.log(n); }); console.log(await b.emit(1));'));
    expect(local).not.toContain("+ Send");
    const { rust: server } = compileProject('import express from "express";\n' + BUS + `const app = express();
app.get("/", async (req, res) => { let b = new Bus(); b.on("a", async n => { console.log(n); }); res.json({ n: await b.emit(1) }); });
app.listen(3000);
`);
    expect(server).toContain("subs: Vec<Box<dyn Fn(i32) -> std::pin::Pin<Box<dyn std::future::Future<Output = ()> + Send>> + Send + Sync>>");
  });
});

describe("a module shared by a program with timers and another", () => {
  it("has the same Rust for both", () => {
    const dir = mkdtempSync(join(tmpdir(), "rust-ts-shared-send-"));
    try {
      mkdirSync(join(dir, "app"));
      writeFileSync(join(dir, "app", "lib.ts"), "export " + BUS);
      const start = 'import { Bus } from "./lib";\nexport async function main(): Promise<void> { let b = new Bus(); b.on("a", async n => { console.log(n); }); console.log(await b.emit(1));';
      writeFileSync(join(dir, "app", "one.ts"), start + " setTimeout(() => { console.log(2); }, 1); }");
      writeFileSync(join(dir, "app", "two.ts"), start + " }");
      compileFolder({ command: "emit", input: join(dir, "app"), output: join(dir, "out"), native: false, dev: true, programArgs: [] } as Parameters<typeof compileFolder>[0], undefined as never);
      expect(readFileSync(join(dir, "out", "lib.rs"), "utf8")).toContain("+ Send>> + Send + Sync>>");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("async arrow functions given to calls: refused programs", () => {
  const refused = "async callbacks are not supported yet";
  it.each([
    ["a parameter that is not async", "function f(g: (n: int) => int): int { return g(1); }\n" + main("console.log(f(async n => n));"), refused],
    ["the callback of a list", GO + main("const xs = [1].map(async n => n); console.log(xs.length);"), refused],
    ["the callback of a Map", BUS + main("let m = new Map<string, int>(); m.forEach(async v => { console.log(v); });"), refused],
    ["spawn", main("const t = spawn(async () => 1); console.log(t.join());"), refused],
    ["a method with the same name in another class", "class A { run(f: (n: int) => int): int { return f(1); } }\nclass B { run(f: (n: int) => Promise<int>): void {} }\n" + main("console.log(new A().run(async n => n));"), refused],
    ["a function that is not async", GO + main("console.log(await go(n => n));"), "stored async functions require a matching Promise<T> callback type"],
    ["a capture that changes", BUS + main('let n = 0; let b = new Bus(); b.on("a", async k => { n += k; }); console.log(n);'), "an async stored function cannot modify captures"],
  ])("%s", (_, source, message) => {
    expect(() => rust(source)).toThrow(message);
  });

  it.each([
    ["without a class", ""],
    ["with a class whose method has the same name", BUS],
  ])("the connection listener of a WebSocket server, %s", (_, bus) => {
    expect(() => compileProject(`import express from "express";
import { WebSocketServer } from "ws";
${bus}const app = express();
const server = app.listen(3000);
const wss = new WebSocketServer({ server });
wss.on("connection", async (ws) => {});
`)).toThrow(refused);
  });

  it("the message listener of a WebSocket, with a class whose method has the same name", () => {
    expect(() => compileProject(`import express from "express";
import { WebSocketServer } from "ws";
${BUS}const app = express();
const server = app.listen(3000);
const wss = new WebSocketServer({ server });
wss.on("connection", (ws) => { ws.on("message", async () => {}); });
`)).toThrow(refused);
  });

  it("a shared value captured in a program with timers", () => {
    expect(() => rust(GO + main("const c = new Rc(new RefCell<int>(0)); setTimeout(() => { console.log(1); }, 1); console.log(await go(async n => c.value.get() + n));")))
      .toThrow("a stored function sent to a thread cannot capture `c`");
  });
});

const LIB = `export interface Order { id: int; total: int; }
export class Bus {
  subs: ((o: Order) => Promise<void>)[] = [];
  on(f: (o: Order) => Promise<void>): void { this.subs.push(f); }
  async emit(o: Order): Promise<int> { for (const f of this.subs) await f(o); return this.subs.length; }
}
export async function retry(times: int, f: () => Promise<int>): Promise<int> {
  for (let i: int = 1; i < times; i++) { try { return await f(); } catch (e) { console.log("retry", String(e)); } }
  return await f();
}
`;

const PROGRAMS: Record<string, string> = {
  listeners: `class Bus {
  subs: ((s: string) => Promise<void>)[] = [];
  on(f: (s: string) => Promise<void>): void { this.subs.push(f); }
  async emit(s: string): Promise<int> { for (const f of this.subs) await f(s); return this.subs.length; }
}
async function save(s: string): Promise<void> { if (s === "bad") throw new Error("cannot save " + s); console.log("saved", s); }
export async function main(): Promise<void> {
  const prefix = "app";
  let bus = new Bus();
  bus.on(async s => { console.log(prefix, s); });
  bus.on(async (s: string): Promise<void> => { await save(s); });
  bus.on(async s => await save(s));
  bus.on(save);
  for (const s of ["one", "bad"]) { try { console.log(await bus.emit(s)); } catch (e) { console.log(String(e)); } }
  console.log(prefix);
}
`,
  calls: `async function check(n: int): Promise<int> { if (n < 0) throw new RangeError("neg " + n); return n * 2; }
async function retry(times: int, f: (attempt: int) => Promise<string>): Promise<string> {
  for (let i: int = 0; i < times; i++) { try { return await f(i); } catch (e) { console.log("attempt", i, String(e)); } }
  throw new Error("gave up");
}
async function apply(f: (n: int) => Promise<int>, n: int): Promise<int> { return await f(n) + await f(1); }
class Repo {
  rows: string[] = [];
  async transaction(work: (name: string) => Promise<int>): Promise<int> { console.log("begin"); try { const r = await work("tx"); console.log("commit"); return r; } catch (e) { console.log("rollback"); throw e; } }
}
class Cache { load: (k: string) => Promise<int>; constructor(load: (k: string) => Promise<int>) { this.load = load; } }
export async function main(): Promise<void> {
  console.log(await apply(check, 3), await apply(async n => n + 1, 3));
  try { console.log(await apply(check, -3)); } catch (e) { console.log(String(e)); }
  try { console.log(await apply(async n => await check(n - 2), 3)); } catch (e) { console.log(String(e)); }
  console.log(await retry(3, async i => { if (i < 2) throw new Error("not yet"); return "done " + i; }));
  try { await retry(1, async i => { throw new TypeError("no " + i); }); } catch (e) { console.log(String(e)); }
  const repo = new Repo();
  const names = ["a", "b"];
  for (const k of [1, -1]) { try { console.log(await repo.transaction(async t => { const v = await check(k); return v + names.length + t.length; })); } catch (e) { console.log(String(e)); } }
  const c = new Cache(async k => { if (k === "") throw new Error("empty"); return k.length; });
  for (const k of ["abc", ""]) { try { console.log(await c.load(k)); } catch (e) { console.log(String(e)); } }
  console.log(names.join(), repo.rows.length);
}
`,
  returned: `interface Step { run: (n: int) => Promise<int>; }
async function check(n: int): Promise<int> { if (n < 0) throw new RangeError("neg " + n); return n; }
function make(k: int, tag: string): (n: int) => Promise<int> { return async n => { const v = await check(n + k); console.log(tag); return v; }; }
function same(): (n: int) => Promise<int> { return check; }
class Maker { k: int = 3; build(): (n: int) => Promise<int> { const k = this.k; return async n => await check(n - k); } }
export async function main(): Promise<void> {
  const f = make(2, "f");
  console.log(await f(1));
  try { console.log(await f(-3)); } catch (e) { console.log(String(e)); }
  const s: Step = { run: make(3, "s") };
  try { console.log(await s.run(1)); console.log(await s.run(-9)); } catch (e) { console.log(String(e)); }
  const g = same();
  try { console.log(await g(-1)); } catch (e) { console.log(String(e)); }
  const h = new Maker().build();
  try { console.log(await h(5)); console.log(await h(1)); } catch (e) { console.log(String(e)); }
}
`,
  forms: `class Hub<T> { fs: ((x: T) => Promise<void>)[] = []; on(f: (x: T) => Promise<void>): void { this.fs.push(f); } async fire(x: T): Promise<void> { for (const f of this.fs) await f(x); console.log("fired", this.fs.length); } }
async function maybe(n: int, f?: (n: int) => Promise<int>): Promise<int> { if (f) return await f(n); return -1; }
async function inner(f: (n: int) => Promise<int>): Promise<int> { return await f(7); }
async function hand(f: (n: int) => Promise<int>): Promise<int> { return await inner(f); }
interface User { id: int; name: string; }
async function each(us: User[], f: (u: User) => Promise<void>): Promise<void> { for (const u of us) await f(u); }
export async function main(): Promise<void> {
  let h = new Hub<string>(); h.on(async s => { console.log(s); }); await h.fire("x");
  try { console.log(await maybe(1), await maybe(2, async n => n * 2)); console.log(await maybe(3, async n => { throw new Error("m" + n); })); } catch (e) { console.log(String(e)); }
  try { console.log(await hand(async n => n), await hand(async n => { if (n > 5) throw new Error("h"); return n; })); } catch (e) { console.log(String(e)); }
  const us: User[] = [{ id: 1, name: "ann" }, { id: 2, name: "bob" }];
  const seen = "seen";
  try { await each(us, async u => { if (u.id === 2) throw new Error(u.name); console.log(seen, u.name); }); } catch (e) { console.log(String(e)); }
  console.log(seen);
}
`,
  namespaces: `namespace Tools {
  export async function twice(f: (n: int) => Promise<int>): Promise<int> { return await f(1) + await f(2); }
  export async function own(): Promise<int> { return await twice(async n => n * 10); }
}
export async function main(): Promise<void> { console.log(await Tools.twice(async n => n + 1), await Tools.own()); }
`,
  timers: `async function twice(f: (n: int) => Promise<int>): Promise<int> { return await f(1) + await f(2); }
export async function main(): Promise<void> {
  setTimeout(async () => { console.log("later", await twice(async n => n * 3)); }, 20);
  console.log(await twice(async n => n));
}
`,
  modules: `import { Bus, retry, type Order } from "./bus.ts";
import * as lib from "./bus.ts";
async function charge(total: int): Promise<int> { if (total > 50) throw new RangeError("too much: " + total); return total; }
export async function main(): Promise<void> {
  let bus = new Bus();
  bus.on(async o => { console.log("charged", await charge(o.total)); });
  const os: Order[] = [{ id: 1, total: 20 }, { id: 2, total: 70 }];
  for (const o of os) { try { console.log(await bus.emit(o)); } catch (e) { console.log(String(e)); } }
  try { console.log(await retry(2, async () => await charge(99))); } catch (e) { console.log("end", String(e)); }
  console.log(await lib.retry(1, async () => 5));
}
`,
};

describe.skipIf(!hasRustc())("async arrow functions given to calls: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-async-arguments-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  // One at a time: the Cargo builds of the whole suite wait for one lock (src/buildCache.ts).
  it.each(["example", ...Object.keys(PROGRAMS)])("prints what Node.js prints: %s", async name => {
    const own = join(dir, name), exe = join(own, "main.exe");
    mkdirSync(own);
    const file = name === "example" ? "examples/async/callbacks.ts" : join(own, "main.ts");
    if (name !== "example") writeFileSync(file, PROGRAMS[name]!);
    if (name === "modules") writeFileSync(join(own, "bus.ts"), LIB);
    const node = await run(process.execPath, ["--import", "tsx", "examples/async/run.mjs", file]);
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", file, "--dev", "-o", exe]);
    expect(build.stderr).not.toContain("warning:");
    const native = await run(exe);
    expect(native.stdout.replace(/\r/g, "")).toBe(node.stdout.replace(/\r/g, ""));
    expect(native.stdout.length).toBeGreaterThan(3);
  }, 600_000);

  it("builds a server whose route gives async functions, without a warning", async () => {
    const file = join(dir, "server.ts");
    writeFileSync(file, `import express from "express";
interface Order { id: int; }
class Bus {
  subs: ((o: Order) => Promise<void>)[] = [];
  on(f: (o: Order) => Promise<void>): void { this.subs.push(f); }
  async emit(o: Order): Promise<int> { for (const f of this.subs) await f(o); return this.subs.length; }
}
async function save(o: Order): Promise<void> { if (o.id > 5) throw new RangeError("cannot save " + o.id); console.log("saved", o.id); }
const app = express();
app.get("/:id", async (req, res) => {
  let bus = new Bus();
  const url = req.path;
  bus.on(async o => { await save(o); });
  bus.on(async o => { console.log(url, o.id); });
  try { const n = await bus.emit({ id: req.params.id.length + 4 }); res.json({ n }); } catch (e) { res.status(500).json({ error: String(e) }); }
});
setTimeout(async () => { let b = new Bus(); b.on(async o => { console.log("timer", o.id); }); await b.emit({ id: 1 }); }, 10);
app.listen(3988);
`);
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", file, "--dev", "-o", join(dir, "server.exe")]);
    expect(build.stderr).not.toContain("warning:");
  }, 600_000);
});
