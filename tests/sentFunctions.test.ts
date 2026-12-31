// Functions kept in fields and lists, in servers and programs with timers (src/codegen/sentFunctions.ts).
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileProject } from "../src/compiler.js";
import { compileFolder } from "../src/folders.js";
import { hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);
const COUNTER = "class Counter { fs: (() => int)[] = []; add(f: () => int): void { this.fs.push(f); } }\n";
const TIMER = "setTimeout(() => { console.log(1); }, 1);\n";

describe("stored functions that move between threads: the generated code", () => {
  const program = COUNTER + "let c = new Counter();\nlet n = 0;\nc.add(() => { n += 1; return n; });\nconsole.log(c.fs[0]());\n";

  it("keeps the plain box in other programs", () => {
    const code = rust(program);
    expect(code).toContain("fs: Vec<Box<dyn Fn() -> i32>>");
    expect(code).toContain("std::cell::RefCell::new(");
  });

  it("is Send and Sync in a program with timers, with its state", () => {
    const code = rust(program + TIMER);
    expect(code).toContain("fs: Vec<Box<dyn Fn() -> i32 + Send + Sync>>");
    expect(code).toContain("std::sync::Mutex::new(");
  });

  it("is Send and Sync in a server", () => {
    const { rust: code } = compileProject(readFileSync("examples/http/steps.ts", "utf8"));
    expect(code).toContain("check: Box<dyn Fn(i32) -> Result<i32, crate::RustTsError> + Send + Sync>");
  });

  it.each([
    ["an Rc", "const v = new Rc(new RefCell<int>(0));\nlet c = new Counter();\nc.add(() => v.value.get());\n"],
    ["a record that holds an Rc", "interface R { v: Rc<RefCell<int>>; }\nconst r: R = { v: new Rc(new RefCell<int>(0)) };\nlet c = new Counter();\nc.add(() => r.v.value.get());\n"],
  ])("keeps the plain box when a stored function reads %s", (_, body) => {
    expect(rust(COUNTER + body + TIMER)).toContain("fs: Vec<Box<dyn Fn() -> i32>>");
  });

  it("writes a module shared by several programs in one way", () => {
    const dir = mkdtempSync(join(tmpdir(), "rust-ts-sent-"));
    const lib = (rc: string): string => {
      const app = join(dir, "app" + rc.length), out = join(dir, "out" + rc.length);
      mkdirSync(app);
      writeFileSync(join(app, "lib.ts"), "export " + COUNTER);
      const start = 'import { Counter } from "./lib";\nlet c = new Counter();\nc.add(() => 1);\n';
      writeFileSync(join(app, "one.ts"), start + TIMER);
      writeFileSync(join(app, "two.ts"), start + rc);
      compileFolder({ command: "emit", input: app, output: out, native: false, dev: true, programArgs: [] } as Parameters<typeof compileFolder>[0], undefined as never);
      return readFileSync(join(out, "lib.rs"), "utf8");
    };
    try {
      expect(lib("")).toContain("fs: Vec<Box<dyn Fn() -> Result<i32, crate::RustTsError> + Send + Sync>>");
      expect(lib("const v = new Rc(new RefCell<int>(0));\nc.add(() => v.value.get());\n")).toContain("fs: Vec<Box<dyn Fn() -> Result<i32, crate::RustTsError>>>");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

const PROGRAMS: Record<string, string> = {
  captures: `class Counter { fs: (() => int)[] = []; add(f: () => int): void { this.fs.push(f); } run(): int { let t: int = 0; for (const f of this.fs) t += f(); return t; } }
export async function main(): Promise<void> {
  const re = new RegExp("a+");
  const m = new Map<string, int>([["k", 3]]);
  let c = new Counter();
  c.add(() => re.test("caat") ? 1 : 0);
  c.add(() => m.get("k") ?? 0);
  c.add(() => new Date(5).getTime() > 1 ? 10 : 0);
  let n = 0;
  c.add(() => { n += 1; return n; });
  console.log(c.run(), c.run());
  setTimeout(async () => { let d = new Counter(); d.add(() => 5); await new Promise(r => setTimeout(r, 1)); console.log(d.run()); }, 1);
}
`,
  records: `interface Rule { ok: (n: int) => boolean; }
function make(k: int): (n: int) => boolean { return n => n > k; }
async function wait(r: Rule, n: int): Promise<boolean> { await new Promise(q => setTimeout(q, 1)); return r.ok(n); }
export async function main(): Promise<void> {
  const r: Rule = { ok: n => n <= 2 };
  const q: Rule = { ok: make(5) };
  setTimeout(async () => { const z: Rule = { ok: make(0) }; console.log(await wait(z, 1)); }, 1);
  console.log(r.ok(1), await wait(r, 7), q.ok(6));
}
`,
  local: `class Counter { fs: (() => int)[] = []; add(f: () => int): void { this.fs.push(f); } run(): int { let t: int = 0; for (const f of this.fs) t += f(); return t; } }
interface Shape { area(): int; }
class Sq implements Shape { s: int; constructor(s: int) { this.s = s; } area(): int { return this.s * this.s; } }
export async function main(): Promise<void> {
  const re = new RegExp("a+");
  const m = new Map<string, int>([["k", 3]]);
  let c = new Counter();
  c.add(() => re.test("caat") ? 1 : 0);
  c.add(() => m.get("k") ?? 0);
  c.add(() => new Date(5).getTime() > 1 ? 10 : 0);
  let n = 0;
  c.add(() => { n += 1; return n; });
  const sh: Shape = new Sq(3);
  c.add(() => sh.area());
  console.log(c.run(), c.run());
  setTimeout(() => { console.log("t"); }, 1);
}
`,
};

describe.skipIf(!hasRustc())("stored functions that move between threads: Node and native", () => {
  let dir = "";
  const servers: ChildProcess[] = [];
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-sent-run-")); });
  afterAll(async () => {
    await Promise.all(servers.map(child => child.exitCode !== null || child.signalCode ? undefined : new Promise(resolve => { child.on("exit", resolve); child.kill(); })));
    rmSync(dir, { recursive: true, force: true });
  });

  const build = async (file: string, exe: string): Promise<void> => {
    const { stderr } = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", file, "--dev", "-o", exe]);
    expect(stderr).not.toContain("warning:");
  };

  it.each(Object.keys(PROGRAMS))("prints what Node.js prints: %s", async name => {
    const file = join(dir, name + ".ts"), exe = join(dir, name + ".exe");
    writeFileSync(file, PROGRAMS[name]!);
    const node = await run(process.execPath, ["--import", "tsx", "examples/async/run.mjs", file]);
    await build(file, exe);
    expect((await run(exe)).stdout.replace(/\r/g, "")).toBe(node.stdout.replace(/\r/g, ""));
  }, 600_000);

  const freePort = (): Promise<number> => new Promise(resolve => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

  /** The answers of the server and what it printed. */
  async function answers(command: string, args: string[], port: number): Promise<string> {
    const child = spawn(command, args, { env: { ...process.env, NODE_PATH: join(process.cwd(), "node_modules") } });
    servers.push(child);
    let log = "";
    await new Promise<void>((resolve, reject) => {
      child.stdout.on("data", chunk => { log += chunk; if (log.includes("Server on")) resolve(); });
      child.stderr.on("data", chunk => { log += chunk; });
      child.on("exit", () => reject(new Error("the server stopped: " + log)));
    });
    let out = "";
    for (const code of ["abc", "abcdef", "a", "abcdefg"]) {
      const response = await fetch(`http://127.0.0.1:${port}/orders/${code}`);
      out += `${response.status} ${await response.text()}\n`;
    }
    await expect.poll(() => log.split("failed").length).toBe(3);
    return out + log.replace(/\r/g, "");
  }

  it("answers as Node.js: steps", async () => {
    const source = readFileSync("examples/http/steps.ts", "utf8");
    const ports = [await freePort(), await freePort()];
    const files = ports.map((port, i) => {
      const file = join(dir, `steps${i}.ts`);
      writeFileSync(file, source.replace("app.listen(3000", `app.listen(${port}`));
      return file;
    });
    const exe = join(dir, "steps.exe");
    await build(files[0]!, exe);
    const [native, node] = await Promise.all([answers(exe, [], ports[0]!), answers(process.execPath, ["--import", "tsx", files[1]!], ports[1]!)]);
    expect(native).toBe(node);
    expect(native).toContain('200 {"value":10}');
    expect(native).toContain("RangeError: amount 1");
  }, 600_000);
});
