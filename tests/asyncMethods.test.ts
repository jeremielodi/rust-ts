// Async methods of classes (src/codegen/asyncMethods.ts): instance and static methods that
// await, called with await from async functions, methods and route handlers.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile, compileProject } from "../src/compiler.js";
import { compileError, hasRustc } from "./helpers.js";

const run = promisify(execFile);

/** An Express application whose handlers await async methods. */
const SERVER = `import express, { type Request, type Response } from "express";

interface Note {
  id: int;
  text: string;
}

class NoteStore {
  private notes: Note[] = [];

  async add(text: string): Promise<void> {
    this.notes.push({ id: this.notes.length + 1, text });
  }

  async all(): Promise<Note[]> {
    return this.notes;
  }
}

class NotesController {
  // Express calls the handler without its object: the helper is static.
  static async seeded(): Promise<NoteStore> {
    let store = new NoteStore();
    await store.add("first");
    await store.add("second");
    return store;
  }

  async list(req: Request, res: Response): Promise<void> {
    const store = await NotesController.seeded();
    res.json(await store.all());
  }
}

const controller = new NotesController();
const app = express();

app.get("/notes", controller.list);

app.get("/count", async (req, res) => {
  const store = await NotesController.seeded();
  const notes = await store.all();
  res.json({ count: notes.length });
});

app.listen(3000, () => console.log("Server on :3000"));
`;

describe("async methods: the generated code", () => {
  it("makes async fn of the methods, with their receivers, and awaits their calls", () => {
    const rust = compile(readFileSync("examples/async/library.ts", "utf8"), "examples/async/library.ts");
    expect(rust).toContain("    async fn add(&mut self, title: String, author: String, year: i32) {\n");
    expect(rust).toContain("    async fn count(&self) -> i32 {\n");
    expect(rust).toContain("    async fn by_author(&mut self, author: &str) -> Vec<Book> {\n");
    expect(rust).toContain("        let total = self.count().await;\n        let found = self.by_author(author).await;\n");
    expect(rust).toContain("    async fn seeded() -> Catalog {\n");
    expect(rust).toContain("    let mut catalog = Catalog::seeded().await;\n");
    expect(rust).not.toContain("Promise");
  });

  it("lowers the async methods of generic classes", () => {
    const rust = compile("class Box<T> {\n  value: T;\n  constructor(value: T) {\n    this.value = value;\n  }\n  async get(): Promise<T> {\n    return this.value;\n  }\n}\n" +
      "async function main(): Promise<void> {\n  const b = new Box<int>(3);\n  console.log(await b.get());\n}\n");
    expect(rust).toContain("    async fn get(&self) -> T where T: Clone {\n");
    expect(rust).toContain('println!("{}", b.get().await);');
  });

  it("awaits methods in route handlers, and the static helpers of a controller", () => {
    const rust = compileProject(SERVER).rust;
    expect(rust).toContain("    async fn seeded() -> NoteStore {\n");
    expect(rust).toContain("    let store = NotesController::seeded().await;\n    res.json(&store.all().await);\n");
  });
});

describe("async methods: the refused uses", () => {
  it.each([
    ["class A {\n  async f(): Promise<int> {\n    return 1;\n  }\n}\nasync function main(): Promise<void> {\n  const a = new A();\n  const x = a.f();\n  console.log(x);\n}", /`A\.f` is async: await its call/],
    ["class A {\n  static async f(): Promise<int> {\n    return 1;\n  }\n}\nasync function main(): Promise<void> {\n  const x = A.f();\n  console.log(x);\n}", /`A\.f` is async: await its call/],
    ["class A {\n  f(): int {\n    return 1;\n  }\n}\nasync function main(): Promise<void> {\n  const a = new A();\n  console.log(await a.f());\n}", /`A\.f` is not async: remove await/],
    ["interface Shape {\n  area(): double;\n}\nclass Square implements Shape {\n  async area(): Promise<double> {\n    return 1.0;\n  }\n}", /the async method `area` implements a method of `Shape`/],
    ["class A {\n  async f(): int {\n    return 1;\n  }\n}", /an async method returns a Promise<T>/],
    // The errors of methods cannot reach a try yet.
    ["class A {\n  async f(): Promise<int> {\n    throw new Error(\"no\");\n  }\n}\nasync function main(): Promise<void> {\n  const a = new A();\n  try {\n    console.log(await a.f());\n  } catch (e) {\n    console.log(\"caught\");\n  }\n}", /cannot be caught yet/],
  ])("%s", (source, message) => {
    expect(compileError(source).message).toMatch(message);
  });
});

describe.skipIf(!hasRustc())("async methods: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-async-methods-"));
  const exe = (name: string) => join(dir, process.platform === "win32" ? `${name}.exe` : name);
  const servers: ChildProcess[] = [];
  const ports = { node: 0, native: 0 };

  const freePort = () => new Promise<number>(resolve => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

  function start(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<ChildProcess> {
    const child = spawn(command, args, { env: { ...process.env, ...env } });
    servers.push(child);
    let log = "";
    return new Promise((resolve, reject) => {
      child.stdout!.on("data", chunk => {
        log += chunk;
        if (log.includes("Server on")) resolve(child);
      });
      child.on("exit", code => reject(new Error(`server exited with ${code}: ${log}`)));
    });
  }

  beforeAll(async () => {
    ports.native = await freePort();
    ports.node = await freePort();
    writeFileSync(join(dir, "notes-native.ts"), SERVER.replace("app.listen(3000", `app.listen(${ports.native}`));
    writeFileSync(join(dir, "notes-node.ts"), SERVER.replace("app.listen(3000", `app.listen(${ports.node}`));
    const builds = await Promise.all([
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", "examples/async/library.ts", "--dev", "-o", exe("library")]),
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "notes-native.ts"), "--dev", "-o", exe("notes")]),
    ]);
    for (const build of builds) expect(build.stderr).not.toMatch(/warning/);
    await Promise.all([
      start(exe("notes"), [], {}),
      start(process.execPath, ["--import", "tsx", join(dir, "notes-node.ts")],
        { NODE_ENV: "production", NODE_PATH: join(process.cwd(), "node_modules") }),
    ]);
  }, 900000);

  afterAll(async () => {
    await Promise.all(servers.map(server => new Promise(resolve => {
      if (server.exitCode !== null) return resolve(null);
      server.once("exit", resolve);
      server.kill();
    })));
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it("prints what Node.js prints for the catalog example", async () => {
    const node = await run(process.execPath, ["examples/async/run.mjs", "examples/async/library.ts"]);
    const native = await run(exe("library"), []);
    expect(native.stdout).toBe(node.stdout);
    expect(native.stdout).toContain("2 of 4 books by William Gibson, 3 lookups");
  });

  it("answers like Express when the handlers await methods", async () => {
    for (const path of ["/notes", "/count"]) {
      const [a, b] = await Promise.all([ports.native, ports.node].map(async port => {
        const r = await fetch(`http://127.0.0.1:${port}${path}`);
        return { status: r.status, type: r.headers.get("content-type"), body: await r.text() };
      }));
      expect(a, path).toEqual(b);
    }
  });
});
