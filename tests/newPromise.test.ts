// `new Promise((resolve, reject) => { ... })` (src/promiseExecutors.ts, src/codegen/promiseHandles.ts),
// compared with Node.js.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);
const main = (body: string): string => `async function pause(): Promise<int> { return 1; }\nexport async function main(): Promise<void> {\n${body}\n}\n`;

describe("new Promise: the generated code", () => {
  it("gives resolve and reject to the callbacks of a call", () => {
    const code = rust(`function load(id: int, done: (text: string) => void, failed: (e: Error) => void): void { if (id < 0) failed(new Error("no")); else done("a"); }
function read(id: int): Promise<string> { return new Promise((resolve, reject) => { load(id, resolve, reject); }); }
export async function main(): Promise<void> { try { console.log(await read(1)); } catch (e) { console.log((e as Error).message); } }`);
    expect(code).toContain("async fn read(id: i32) -> Result<String, crate::RustTsError> {");
    expect(code).toContain("let promise = crate::RustTsPromise::<String>::new();\n    let resolve = promise.resolve();\n    let reject = promise.reject();");
    expect(code).toContain("|error: &crate::RustTsError| reject.call(error.clone())");
    expect(code).toContain("promise.settled().await");
  });

  it("cannot fail without reject", () => {
    const code = rust("function square(n: int): Promise<int> { return new Promise(resolve => { setTimeout(() => resolve(n * n), 1); }); }\nexport async function main(): Promise<void> { console.log(await square(2)); }");
    expect(code).toContain("async fn square(n: i32) -> i32 {");
    expect(code).toContain("promise.value().await");
    expect(code).not.toContain("RustTsReject");
  });

  it("keeps a wait as it was, also in a function without async", () => {
    const code = rust("function wait(ms: int): Promise<void> { return new Promise(resolve => setTimeout(resolve, ms)); }\nexport async function main(): Promise<void> { await wait(1); }");
    expect(code).toContain("async fn wait(ms: i32) {\n    tokio::time::sleep(");
    expect(code).not.toContain("RustTsPromise");
  });

  it("keeps the comments", () => {
    const code = rust(main('const x = await new Promise<int>(resolve => {\n  // The first one.\n  resolve(1); // now\n});\n// After.\nconsole.log(x);'));
    for (const comment of ["// The first one.", "// now", "// After."]) expect(code.split(comment)).toHaveLength(2);
  });
});

describe("new Promise: errors", () => {
  it.each([
    ["const p = new Promise<int>(r => r(1));", "a new Promise is awaited or returned in a statement of its own"],
    ["const a = 1 + await new Promise<int>(r => r(1));", "a new Promise is awaited or returned in a statement of its own"],
    ["await new Promise((resolve, reject) => resolve(1));", "this promise has no value"],
    ["const a = await new Promise(resolve => resolve(1));", "write the type of this promise"],
    ["const a = await new Promise<int>(resolve => resolve());", "resolve takes the value of the promise"],
    ["const a = await new Promise<string>(resolve => resolve(1));", "mismatched types for the value of resolve"],
    ['await new Promise<void>((_, reject) => reject("text"));', "reject takes an Error"],
    ["await new Promise<void>(async resolve => resolve());", "new Promise takes a function written in the call"],
    ["await new Promise<void>(run);", "new Promise takes a function written in the call"],
    ["await new Promise<int>(resolve => { for (const x of [1, 2]) { if (x > 1) return resolve(x); } });", "a return inside this statement of new Promise is not supported yet"],
    ["await new Promise<int>(resolve => resolve(pause()));", "async calls must be awaited"],
  ])("%s", (body, message) => {
    expect(() => compile(main(body))).toThrow(message);
  });
});

const PROGRAMS: [string, string][] = [["example", ""],
  ["calls", `function load(id: int, done: (text: string) => void, failed: (e: Error) => void): void {
  if (id < 0) { failed(new RangeError("no id " + id)); return; }
  done("item " + id);
}
async function read(id: int): Promise<string> {
  return new Promise<string>((resolve, reject) => { load(id, resolve, reject); });
}
function wait(ms: int): Promise<void> { return new Promise(resolve => setTimeout(resolve, ms)); }
function later(ms: int, text: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (ms < 0) return reject(new Error("negative"));
    setTimeout(() => resolve(text + "!"), ms);
  });
}
const square = (n: int): Promise<int> => new Promise((resolve) => { setTimeout(() => { resolve(n * n); resolve(0); }, 2); });
async function twice(): Promise<string> {
  const a = await new Promise<string>(resolve => resolve("a"));
  const b: string = await new Promise((resolve, reject) => { const x = a + "b"; setTimeout(() => { if (x.length > 5) reject(new Error("long")); else resolve(x); }, 1); });
  await new Promise<void>((resolve) => { console.log("inside"); resolve(); });
  return a + b;
}
export async function main(): Promise<void> {
  console.log(await read(3)); await wait(3);
  try { await read(-1); } catch (e) { console.log(\`\${(e as Error).name} \${(e as Error).message}\`); }
  console.log(await later(2, "hi"), await square(7), await twice());
  try { console.log(await later(-1, "x")); } catch (e) { console.log((e as Error).message); }
  const [p, q] = await Promise.all([later(3, "p"), later(1, "q")]); console.log(p, q);
  const all: string[] = await Promise.all([1, 2].map(n => later(n, "m"))); console.log(all.join(" "));
  try { await new Promise<int>((resolve, reject) => { if (all.length > 1) throw new TypeError("thrown"); resolve(1); }); } catch (e) { console.log((e as Error).name); }
  let count: int = 1; console.log(count); count = await new Promise<int>(resolve => setTimeout(() => resolve(5), 1)); console.log(count);
  for (const id of [1, 2]) { const t = await new Promise<string>((resolve, reject) => load(id, resolve, reject)); console.log(t); }
}
`],
  ["stored", `class Bus { private subs: ((s: string) => void)[] = []; private errs: ((e: Error) => void)[] = [];
  on(f: (s: string) => void): void { this.subs.push(f); } onError(f: (e: Error) => void): void { this.errs.push(f); }
  emit(s: string): void { for (const f of this.subs) f(s); } fail(m: string): void { for (const f of this.errs) f(new Error(m)); } }
async function next(ok: boolean): Promise<string> {
  let bus = new Bus();
  return await new Promise<string>((resolve, reject) => {
    bus.on(resolve); bus.onError(reject); bus.on(s => console.log("got", s));
    if (ok) bus.emit("one"); else bus.fail("bus down");
    bus.emit("two");
  });
}
interface User { id: int; name: string; }
function find(users: User[], id: int): Promise<User | undefined> {
  return new Promise((resolve, reject) => {
    for (const u of users) if (u.id === id) { resolve(u); break; }
    setTimeout(() => resolve(undefined), 1);
    if (id > 9) reject(new Error("too big"));
  });
}
export async function main(): Promise<void> {
  console.log(await next(true));
  try { console.log(await next(false)); } catch (e) { console.log("caught", (e as Error).message); }
  const users: User[] = [{ id: 1, name: "Ada" }];
  const a = await find(users, 1), b = await find(users, 2); console.log(a ? a.name : "none", b === undefined);
  try { await find(users, 10); } catch (e) { console.log((e as Error).message); }
  const resolve = "mine"; const v = await new Promise<string>(resolve => setTimeout(() => resolve("theirs"), 1)); console.log(resolve, v);
}
`],
  ["classes", `const pause = (ms: int): Promise<void> => new Promise(r => setTimeout(r, ms));
class Store {
  private n: int = 0;
  read(key: string): Promise<int> { return new Promise((resolve, reject) => { if (key === "") { reject(new Error("empty")); return; } setTimeout(() => resolve(key.length), 1); }); }
  async both(a: string, b: string): Promise<int> { const x = await this.read(a); const y = await this.read(b); this.n += x + y; return this.n; }
}
function maybe(flag: boolean): Promise<void> { if (flag) { return new Promise(r => setTimeout(r, 1)); } console.log("no wait"); return new Promise<void>(resolve => { resolve(); }); }
function countdown(n: int): Promise<int[]> {
  return new Promise(resolve => {
    let left = n;
    const timer = setInterval(() => { left -= 1; if (left === 0) { clearInterval(timer); resolve([n, left]); } }, 1);
  });
}
async function first(names: string[]): Promise<string> {
  const winner = await new Promise<string>((resolve) => { for (const [i, n] of names.entries()) setTimeout(() => resolve(n), 5 + i * 20); });
  return winner;
}
async function nested(): Promise<int> {
  const outer = await new Promise<int>((resolve, reject) => {
    setTimeout(async () => { try { const inner = await new Promise<int>((resolve, reject) => { setTimeout(() => reject(new Error("deep")), 1); }); resolve(inner); } catch (e) { reject(new Error("outer " + (e as Error).message)); } }, 1);
  });
  return outer;
}
async function tidy(): Promise<string> {
  try { await new Promise<void>((_, reject) => { setTimeout(() => reject(new Error("late")), 1); }); return "never"; }
  catch (e) { return (e as Error).message; } finally { console.log("finally"); }
}
export async function main(): Promise<void> {
  await pause(1); let s = new Store(); console.log(await s.both("ab", "cde"), await s.both("a", "b"));
  try { await s.both("", "b"); } catch (e) { console.log((e as Error).message); }
  await maybe(true); await maybe(false); console.log((await countdown(3)).join(","), await first(["x", "y"]));
  try { console.log(await nested()); } catch (e) { console.log((e as Error).message); } console.log(await tidy());
}
`],
  ["modules", `import { value } from "./dm.js";
export async function main(): Promise<void> { const [a, b] = await Promise.all([value("a", 2), value("b", 1)]); console.log(a, b); try { await value("", 1); } catch (e) { console.log((e as Error).message); } }
`]];

const MODULE = `/** Gives the text later. */
export function value(text: string, ms: int): Promise<string> {
  // The text comes with the timer.
  return new Promise((resolve, reject) => {
    // An empty text is an error.
    if (text === "") return reject(new Error("empty"));
    setTimeout(() => resolve(text.toUpperCase()), ms); // later
  });
}
`;

const SERVER = `import express, { type NextFunction, type Request, type Response } from "express";
const app = express();
function slow(id: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (id === "0") return reject(new Error("no zero"));
    setTimeout(() => resolve("order " + id), 5);
  });
}
app.get("/orders/:id", async (req: Request, res: Response) => {
  try { res.json({ name: await slow(req.params.id) }); } catch (e) { res.status(404).json({ error: (e as Error).message }); }
});
app.get("/direct/:id", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const n = await new Promise<double>((resolve, reject) => { const x = Number(req.params.id); if (x > 0) setTimeout(() => resolve(x * 2), 2); else reject(new RangeError("small")); });
    res.json({ n });
  } catch (e) { next(e as Error); }
});
app.use((err: Error, req: Request, res: Response, next: NextFunction) => { res.status(500).json({ error: err.message }); });
app.listen(Number(process.env.PORT ?? "3000"), () => console.log("ready"));
`;

describe.skipIf(!hasRustc())("new Promise: Node and native", () => {
  let dir = "";
  const servers: ChildProcess[] = [];
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-new-promise-")); writeFileSync(join(dir, "dm.ts"), MODULE); });
  afterAll(async () => {
    await Promise.all(servers.map(child => child.exitCode !== null || child.signalCode ? undefined : new Promise(resolve => { child.on("exit", resolve); child.kill(); })));
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const build = async (file: string, exe: string): Promise<void> => {
    const { stderr } = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", file, "--dev", "-o", exe]);
    expect(stderr).not.toContain("warning:");
  };

  it.each(PROGRAMS)("prints what Node.js prints: %s", async (name, source) => {
    const file = name === "example" ? "examples/async/newPromise.ts" : join(dir, name + ".ts"), exe = join(dir, name + ".exe");
    if (source) writeFileSync(file, source);
    const node = await run(process.execPath, ["--import", "tsx", "examples/async/run.mjs", file]);
    await build(file, exe);
    const native = await run(exe);
    expect(native.stdout.replace(/\r/g, "")).toBe(node.stdout.replace(/\r/g, ""));
  }, 600_000);

  const freePort = (): Promise<number> => new Promise(resolve => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });

  it("answers as Node.js in the routes of a server", async () => {
    const file = join(process.cwd(), "examples", "http", `.new-promise-${process.pid}.ts`), exe = join(dir, "server.exe");
    try {
      writeFileSync(file, SERVER);
      await build(file, exe);
      const answers = async (command: string, args: string[]): Promise<string[]> => {
        const port = await freePort();
        const child = spawn(command, args, { env: { ...process.env, PORT: String(port) }, stdio: ["ignore", "pipe", "inherit"] });
        servers.push(child);
        await new Promise<void>((resolve, reject) => { child.stdout!.once("data", () => resolve()); child.once("exit", () => reject(new Error("the server stopped"))); });
        const out: string[] = [];
        for (const path of ["/orders/0", "/orders/7", "/direct/0", "/direct/4"]) {
          const r = await fetch(`http://127.0.0.1:${port}${path}`);
          out.push(`${r.status} ${await r.text()}`);
        }
        return out;
      };
      const native = await answers(exe, []);
      expect(native).toEqual(await answers(process.execPath, ["--import", "tsx", file]));
      expect(native[0]).toBe('404 {"error":"no zero"}');
    } finally {
      rmSync(file, { force: true });
    }
  }, 600_000);
});
