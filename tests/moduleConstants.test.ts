// Module constants (src/codegen/moduleConstants.ts): the top-level `const` that functions,
// methods and other modules read become statics, created at startup in the order in which
// Node.js evaluates the modules.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile, compileProject } from "../src/compiler.js";
import { CompileError } from "../src/diagnostics.js";
import { compileError, hasRustc, runRust } from "./helpers.js";

const run = promisify(execFile);

/** Writes the files in a temporary folder, then compiles its main.ts. */
function compileFiles(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "rust-ts module constants "));
  try {
    for (const [name, source] of Object.entries(files)) {
      const path = join(root, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, source);
    }
    const entry = join(root, "main.ts");
    return compileProject(readFileSync(entry, "utf8"), entry);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function errorOf(files: Record<string, string>): CompileError {
  try {
    compileFiles(files);
  } catch (error) {
    if (error instanceof CompileError) return error;
    throw error;
  }
  throw new Error("a compile error was expected");
}

const project = (entry: string) => compileProject(readFileSync(entry, "utf8"), entry).rust;

const GEOMETRY = `interface Point {
  x: int;
  y: int;
}

// The origin of the plane.
const origin: Point = { x: 0, y: 0 };
const limit = 10;
const names: string[] = ["a", "b"];

function far(p: Point): boolean {
  return p.x - origin.x > limit;
}

function first(): string {
  return names[0];
}

console.log(far({ x: 20, y: 0 }));
console.log(first());
console.log(origin.y);
`;

describe("module constants: the generated code", () => {
  it("makes statics of the constants that functions read, and consts of the literals", () => {
    const rust = compile(GEOMETRY);
    expect(rust).toContain("use std::sync::LazyLock;\n\n// The origin of the plane.\nstatic ORIGIN: LazyLock<Point> = LazyLock::new(|| Point { x: 0, y: 0 });\n" +
      "const LIMIT: i32 = 10;\nstatic NAMES: LazyLock<Vec<String>> = LazyLock::new(|| vec![String::from(\"a\"), String::from(\"b\")]);\n");
    expect(rust).toContain("fn far(p: &Point) -> bool {\n    let origin = &*ORIGIN;\n    let limit = LIMIT;\n    p.x - origin.x > limit\n}");
    expect(rust).toContain("fn first() -> String {\n    let names = &*NAMES;\n    names[0].clone()\n}");
  });

  it("creates them where Node.js evaluates them: forced, or looked up when the code after reads them", () => {
    expect(compile(GEOMETRY)).toContain("fn main() {\n    let origin = &*ORIGIN;\n    LazyLock::force(&NAMES);\n    println!(\"{}\", far(&Point { x: 20, y: 0 }));");
  });

  it("forces them at the start of the user's main, and gives the other constants to their initializers", () => {
    const rust = compile('const scale = 3;\nconst label = "n";\nconst big = scale * 1000;\n\nfunction show(n: int): string {\n  return `${label}=${n * big}`;\n}\n\n' +
      "function main(): void {\n  console.log(show(2));\n}\n");
    expect(rust).toContain('const SCALE: i32 = 3;\nconst LABEL: &str = "n";\nstatic BIG: LazyLock<i32> = LazyLock::new(|| {\n    let scale = SCALE;\n    scale * 1000\n});');
    expect(rust).toContain("    let label = LABEL;\n    let big = *BIG;\n");
    expect(rust).toContain("fn main() {\n    LazyLock::force(&BIG);\n    println!(\"{}\", show(2));\n}");
  });

  it("leaves the variables that only the top-level code reads in main", () => {
    const rust = compile("function f(contacts: int): int {\n  return contacts;\n}\nconst contacts = 2;\nconsole.log(f(contacts));\n");
    expect(rust).not.toContain("CONTACTS");
    expect(rust).toContain("fn main() {\n    let contacts = 2;\n");
  });

  it("exports the constants of the modules, created by their initializers in import order", () => {
    const rust = project("examples/constants/main.ts");
    expect(rust).toContain("    /* Created when the module is evaluated, before the modules that import it. */\n" +
      "    pub(crate) static SETTINGS: LazyLock<Settings> = LazyLock::new(|| Settings { name: String::from(\"library\"), page_size: 2 });");
    expect(rust).toContain("    pub(crate) fn rust_ts_init() {\n        println!(\"config: loaded\");\n        LazyLock::force(&SETTINGS);\n    }");
    expect(rust).toContain("    /* The years before this one are classics. */\n    const CLASSIC_BEFORE: i32 = 1980;\n" +
      "    pub(crate) static BOOK_MODEL: LazyLock<BookModel> = LazyLock::new(|| BookModel::new());");
    expect(rust).toContain("        pub async fn first_page(&self) -> Vec<Book> {\n            let settings = &*crate::config::SETTINGS;");
    expect(rust).toContain("pub async fn rust_ts_async_main() {\n    crate::rust_ts_startup();\n    let books = &*crate::books::BOOK_MODEL;\n");
    expect(rust).toContain("        crate::config::rust_ts_init();\n        crate::books::rust_ts_init();\n");
    expect(rust).toContain("const SEPARATOR: &str = \", \";");
  });

  it("shares a model with the controllers of an Express application", () => {
    const rust = project("examples/http/library/server.ts");
    expect(rust).toContain("    pub(crate) static BOOK_MODEL: LazyLock<BookModel> = LazyLock::new(|| BookModel::new());");
    expect(rust).toContain("    pub(crate) async fn list() -> ExpressResponse {\n        let mut res = ExpressResponse::new();\n        let books = &*crate::books::BOOK_MODEL;\n        res.json(&books.page().await);");
    expect(rust).toContain("    #[derive(serde::Serialize)]\n    pub struct Book {");
    expect(rust).toContain("async fn describe() -> String {\n    let service = &*SERVICE;\n    let model = &*crate::books::BOOK_MODEL;\n    let settings = &*crate::config::SETTINGS;\n");
  });

  it("gives the constants to the shared statics of an application that read them", () => {
    const rust = compile('import express from "express";\n\nconst seed = 5;\nconst start: int = seed * 2;\nconst app = express();\n' +
      'app.get("/", (req, res) => {\n  res.json({ start });\n});\napp.listen(3000);\n');
    expect(rust).toContain("let seed = SEED;");
    expect(rust).not.toContain("unknown variable");
  });
});

describe("module constants: the refused uses", () => {
  it.each([
    ["let count = 0;\nfunction next(): int {\n  return count + 1;\n}\nconsole.log(next());\n",
      /`count` is a module variable that functions read: modified module state is not supported yet/],
    ["const xs = [];\nfunction size(): int {\n  return xs.length;\n}\nconsole.log(size());\n", /annotate the type of `xs`: it is a module constant/],
    ['import express from "express";\nlet hits = 0;\nfunction report(): string {\n  return `${hits}`;\n}\nconst app = express();\n' +
      'app.get("/", (req, res) => {\n  hits += 1;\n  res.send(report());\n});\napp.listen(3000);\n', /`hits` is a module variable that functions read/],
    ['import express from "express";\nconst seen: string[] = [];\nfunction report(): string {\n  return `${seen.length}`;\n}\nconst app = express();\n' +
      'app.get("/", (req, res) => {\n  seen.push("x");\n  res.send(report());\n});\napp.listen(3000);\n', /`seen` is modified by the route handlers: modified module state is not supported yet/],
    ["const limit = 3;\nfunction f(): int {\n  limit = 4;\n  return limit;\n}\nconsole.log(f());\n", /cannot modify `limit`: it is a constant/],
  ])("%s", (source, message) => {
    expect(compileError(source).message).toMatch(message);
  });

  it("refuses a module variable that its functions read", () => {
    expect(errorOf({
      "main.ts": 'import { next } from "./counter";\nconsole.log(next());\n',
      "counter.ts": "let count = 0;\n\nexport function next(): int {\n  return count + 1;\n}\n",
    }).message).toMatch(/`count` is a module variable: modified module state is not supported yet/);
  });
});

// The examples run on Node.js and natively: the output and the responses must match.
describe.skipIf(!hasRustc())("module constants: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-module-constants-"));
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
    for (const [name, port] of [["native", ports.native], ["node", ports.node]] as const) {
      cpSync("examples/http/library", join(dir, name), { recursive: true });
      const server = join(dir, name, "server.ts");
      writeFileSync(server, readFileSync(server, "utf8").replace("app.listen(3000", `app.listen(${port}`));
    }
    const builds = await Promise.all([
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", "examples/constants/main.ts", "--dev", "-o", exe("constants")]),
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "native", "server.ts"), "--dev", "-o", exe("library")]),
    ]);
    for (const build of builds) expect(build.stderr).not.toMatch(/warning/);
    await Promise.all([
      start(exe("library"), [], {}),
      start(process.execPath, ["--import", "tsx", join(dir, "node", "server.ts")],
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

  it("prints what Node.js prints, the modules evaluated in the same order", async () => {
    const node = await run(process.execPath, ["--import", "tsx", "examples/async/run.mjs", "examples/constants/main.ts"]);
    const native = await run(exe("constants"), []);
    expect(native.stdout).toBe(node.stdout);
    expect(native.stdout).toBe("config: loaded\nbooks: loaded\nlibrary: 3 books\nDune, Neuromancer\nclassics: 1\n");
  });

  it("answers like Express when the controllers read a model of another module", async () => {
    for (const path of ["/api", "/api/books", "/api/books/2", "/api/books/9"]) {
      const [a, b] = await Promise.all([ports.native, ports.node].map(async port => {
        const r = await fetch(`http://127.0.0.1:${port}${path}`);
        return { status: r.status, type: r.headers.get("content-type"), body: await r.text() };
      }));
      expect(a, path).toEqual(b);
    }
  });
});
it.skipIf(!hasRustc())("links pattern constants through imports, aliases and re-exports", () => {
  const project = compileFiles({
    "base.ts": 'export const BASE = 40; export const KEY = "go";',
    "bounds.ts": 'import { BASE as start } from "./base"; const delta = 2; export const LOW = start + delta;',
    "api.ts": 'export { LOW as MIN } from "./bounds"; export * from "./base";',
    "main.ts": `
      import { MIN as first, KEY } from "./api";
      const last = first + 2;
      function pick(n: int): int {
        return match(n, [range(first, last, x => x), otherwise(() => 0)]);
      }
      function word(w: string): int {
        return match(w, [like(KEY, () => 1), otherwise(() => 0)]);
      }
      console.log(pick(41), pick(42), pick(44), pick(45), word("go"), word("no"));
    `,
  });
  expect(runRust(project.rust)).toMatchObject({ code: 0, stdout: "0 42 44 0 1 0\n", warnings: "" });
});

it("checks imported alternatives against local values", () => {
  const error = errorOf({
    "keys.ts": "export const KEY = 7;",
    "main.ts": 'import * as keys from "./keys"; function f(n: int): int { return match(n, [oneOf([7, keys.KEY], () => 1), otherwise(() => 0)]); }',
  });
  expect(error.message).toMatch(/unreachable/);
});

it("reports a dynamic pattern initializer in its defining module", () => {
  const error = errorOf({
    "keys.ts": "function key(): int { return 7; } export const KEY = key();",
    "main.ts": 'import { KEY } from "./keys"; function f(n: int): int { return match(n, [like(KEY, () => 1), otherwise(() => 0)]); }',
  });
  expect(error.message).toMatch(/constant arithmetic/);
  expect(error.location?.file).toMatch(/keys\.ts$/);
});

it("does not substitute an imported constant for a shadowing parameter", () => {
  const error = errorOf({
    "keys.ts": "export const KEY = 7;",
    "main.ts": 'import { KEY } from "./keys"; function f(KEY: int): int { return match(KEY, [like(KEY, () => 1), otherwise(() => 0)]); }',
  });
  expect(error.message).toMatch(/preceding const/);
});
