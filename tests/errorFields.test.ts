// Errors with fields (src/codegen/errorFields.ts), and the runtime modules of the programs of a
// folder that need different versions of them (src/runtimeVariants.ts).
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile, compileProject } from "../src/compiler.js";
import { compileFolder } from "../src/folders.js";
import { withPgErrorFields } from "../src/codegen/errorFields.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);
const HTTP = "interface HttpError extends Error { status?: int; code?: string }\n";
const support = (source: string, file: string, name: string): string =>
  compileProject(source, file).runtime.find(f => f.name === name)!.code;

describe("errors with fields: the generated code", () => {
  it("adds the fields to the type of errors", () => {
    const source = HTTP + 'try { throw Object.assign(new Error("a"), { status: 404 }); } catch (e) { console.log((e as HttpError).status ?? 500); }';
    const code = rust(source);
    expect(code).toContain("// HttpError: crate::RustTsError with status: Option<i32>, code: Option<String>");
    expect(code).toContain("error.status = Some(404);");
    expect(code).toContain("e.status.unwrap_or(500)");
    expect(code).not.toContain("struct HttpError");
    expect(support(source, "input.ts", "error")).toContain("pub status: Option<i32>,\n    pub code: Option<String>,");
  });

  it("does not change the errors of the other programs", () => {
    expect(support('try { throw new Error("a"); } catch (e) { console.log(String(e)); }', "input.ts", "error"))
      .toContain("Self { name: name.to_string(), message, report: None }");
  });

  it("throws the error that a function returns", () => {
    const code = rust(HTTP + `function fail(status: int): HttpError { return Object.assign(new TypeError("t"), { status }); }
function find(id: int): int { if (id < 0) throw fail(404); return id; }
try { console.log(find(-1)); } catch (e) { console.log(String(e)); }`);
    expect(code).toContain("fn fail(status: i32) -> crate::RustTsError {");
    expect(code).toContain("return Err(fail(404));");
  });

  it("copies the error only when the catch reads it again", () => {
    const code = (after: string) => rust(HTTP + `try { throw new Error("a"); } catch (e) { const err = e as HttpError; console.log(err.status ?? 0); ${after} }`);
    expect(code("")).toContain("let err = e;");
    expect(code("console.log(String(e));")).toContain("let err = e.clone();");
  });

  it("reads what PostgreSQL says in the declared fields", () => {
    const line = 'sqlx::Error::Database(database) => super::error::RustTsError::exit("error", database.message().to_string(), report),';
    const code = withPgErrorFields(line, new Map([["code", "Option<String>"], ["detail", "Option<String>"], ["status", "Option<i32>"]]));
    expect(code).toContain("caught.code = database.code().map(|code| code.to_string());");
    expect(code).toContain("try_downcast_ref::<sqlx::postgres::PgDatabaseError>()");
    expect(code).not.toContain("status");
    expect(withPgErrorFields(line, new Map([["code", "Option<i32>"]]))).toBe(line);
  });

  it("makes a function of the arrow that the routes call", () => {
    const code = rust(readFileSync("examples/http/errorStatus.ts", "utf8"));
    expect(code).toContain("fn fail(status: i32, code: String, message: &str) -> crate::RustTsError {");
    expect(code).not.toContain("LazyLock<impl");
  });
});

describe("errors with fields: refused programs", () => {
  it.each([
    ["interface H extends Error { status: int }", "the field `status` of an error must be optional"],
    ["interface H extends Error { user?: U }\ninterface U { a: int }", "the field `user` of an error cannot be a `U` yet"],
    ["interface H extends Error { a?: int }\ninterface G extends Error { a?: string }", "is declared with two types: i32 and String"],
    ["interface H extends Error {}", "an interface that extends Error declares optional fields only"],
    ["interface H extends Foo { a?: int }", "extends is not supported on an interface"],
    ["interface H extends Error { message?: string }", "every error already has a message"],
    ["throw Object.assign(new Error('x'), { status: 1 });", "no interface declares the field `status` of errors"],
    [HTTP + "throw Object.assign(new Error('x'), { status: 'a' });", "expected i32, found String"],
    [HTTP + "const h: HttpError = { message: 'a', name: 'b' }; console.log(h.message);", "an object literal is not an error"],
    [HTTP + "try { throw new Error('a'); } catch (e) { console.log(e as HttpError); }", "Node.js prints a caught error with its stack trace"],
    ["function n(): int { return 1; }\nthrow n();", "throw a caught error or new Error(message)"],
  ])("%s", (source, message) => {
    expect(() => compile(source)).toThrow(message);
  });
});

const MODULE = `export interface HttpError extends Error { status?: int; code?: string; }
export function fail(status: int, code: string, message: string): HttpError { return Object.assign(new Error(message), { status, code }); }
export async function failure(status: int): Promise<HttpError> { return fail(status, "ASYNC", "later"); }
`;
const MAIN = `import { readFile } from "node:fs/promises";
import { fail, failure, type HttpError } from "./errs.js";
interface RowError extends Error { line?: int; code?: string; ok?: boolean; ratio?: double; }
async function load(id: int): Promise<int> {
  await new Promise(r => setTimeout(r, 1));
  if (id < 0) throw fail(404, "MISSING", \`no \${id}\`);
  if (id === 0) throw await failure(503);
  if (id > 9) throw Object.assign(new Error("row"), { line: id, ok: false, ratio: 1.5 });
  return id;
}
class Service {
  async get(id: int): Promise<int> { try { return await load(id); } catch (e) { const err = e as HttpError; if (err.status === 404) return 0; throw err; } }
}
export async function main(): Promise<void> {
  const s = new Service();
  for (const id of [1, -1, 0, 10]) {
    try { console.log(await s.get(id)); } catch (e) {
      const err = e as HttpError; const row = e as RowError;
      console.log(err.message, err.status ?? 0, err.code ?? "none", row.line ?? 0, row.ok ?? true, row.ratio ?? 0.5);
    }
  }
  try { const t = await readFile("absent.txt", "utf8"); console.log(t); } catch (e) { if ((e as HttpError).code === "ENOENT") console.log("no file"); else console.log("other"); }
  try { const [a] = await Promise.all([load(-5), load(2)]); console.log(a); } catch (e) { console.log((e as HttpError).status!); }
  try { const o: int[] = JSON.parse("{"); console.log(o.length); } catch (e) { console.log((e as HttpError).status === undefined); }
  const list: HttpError[] = [fail(1, "a", "x"), fail(2, "b", "y")];
  for (const e of list) console.log(e.status!, e.code!, e.message);
  console.log(list.map(e => e.code).length, list.filter(e => e.status === 2).length);
}
`;
const PLACES = `/** What a route answers. */
interface HttpError extends Error {
  // the status
  status?: int;
  code?: string;
  details?: string[];
}
function fail(status: int, code: string, message: string, details?: string[]): HttpError {
  return Object.assign(new Error(message), { status, code, details });
}
const denied = (what: string): HttpError => Object.assign(new TypeError(\`denied \${what}\`), { status: 403 });
function find(id: int): int {
  if (id < 0) throw Object.assign(new Error("not found"), { status: 404, code: "NOT_FOUND" });
  if (id === 1) throw fail(400, "BAD", "bad id", ["a", "b"]);
  if (id === 2) throw new Error("plain");
  if (id === 3) throw denied("three");
  if (id === 4) { const e: HttpError = fail(409, "TWICE", "twice"); throw e; }
  if (id === 5) { let e: HttpError = new RangeError("late"); e.status = 422; e.code = "R" + id; throw e; }
  return id;
}
function describe(e: HttpError): string {
  if (e.code !== undefined) return \`\${e.code}/\${e.status ?? 500}\`;
  return e.status ? \`status \${e.status}\` : "none";
}
function again(id: int): int {
  try { return find(id); } catch (e) {
    const err = e as HttpError;
    if (err.status === 404) throw err;
    if ((e as HttpError).status === 400) throw e as Error;
    throw fail(err.status ?? 500, err.code ?? "INTERNAL", "again: " + err.message);
  }
}
for (const id of [-1, 1, 2, 3, 4, 5, 6]) {
  try { console.log(find(id)); } catch (e) {
    const err = e as HttpError;
    console.log(err.name, err.message, err.status ?? 0, err.code ?? "-", (err.details ?? []).join("+"), describe(err), String(err), e instanceof TypeError);
  }
  try { console.log(again(id)); } catch (e) { console.log(describe(e as HttpError), (e as HttpError).message); }
}
const kept = fail(1, "K", "kept");
console.log(kept.message, kept.code!.length);
`;

const LAST = `interface A extends Error { status?: int }
const n: int = 2;
console.log("start");
if (n > 1) throw Object.assign(new Error("stopped"), { status: n });
`;

describe.skipIf(!hasRustc())("errors with fields: Node and native", () => {
  let dir = "";
  const servers: ChildProcess[] = [];
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-error-fields-")); });
  afterAll(async () => {
    await Promise.all(servers.map(child => child.exitCode !== null || child.signalCode ? undefined : new Promise(resolve => { child.on("exit", resolve); child.kill(); })));
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it.each([["example", ""], ["places", PLACES]])("prints what Node.js prints: %s", async (name, source) => {
    const file = name === "example" ? "examples/errorFields.ts" : join(dir, name + ".ts");
    if (source) writeFileSync(file, source);
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file]);
    const native = compileAndRun(readFileSync(file, "utf8"));
    expect(native.stdout.replace(/\r/g, "")).toBe(node.stdout.replace(/\r/g, ""));
    expect(native.stdout).toContain("400");
  }, 120_000);

  it("stops the program when nothing catches the error", () => {
    const result = compileAndRun(LAST);
    expect([result.code, result.stdout.trim()]).toEqual([101, "start"]);
    expect(result.stderr).toContain("stopped");
  }, 120_000);

  it("gives each program of a folder its own version of a runtime module", () => {
    const input = join(dir, "app"), output = join(dir, "out");
    mkdirSync(input);
    writeFileSync(join(input, "one.ts"), 'interface A extends Error { status?: int }\ntry { throw Object.assign(new Error("a"), { status: 4 }); } catch (e) { console.log((e as A).status!); }\n');
    writeFileSync(join(input, "two.ts"), 'interface B extends Error { code?: string }\ntry { throw Object.assign(new Error("b"), { code: "z" }); } catch (e) { console.log((e as B).code!); }\n');
    compileFolder({ command: "emit", input, output, native: false, dev: false, programArgs: [] }, { build: () => {}, invoke: () => 0 });
    const read = (path: string) => readFileSync(join(output, path), "utf8");
    expect(read("rust_ts/error.rs")).toContain("pub status: Option<i32>");
    expect(read("rust_ts/error_two.rs")).toContain("pub code: Option<String>");
    expect(read("two.rs")).toContain('    #[path = "error_two.rs"]\n    pub mod error;');
    expect(read("one.rs")).not.toContain("#[path");
  });

  const build = async (file: string, exe: string): Promise<void> => {
    const { stderr } = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", file, "--dev", "-o", exe]);
    expect(stderr).not.toContain("warning:");
  };

  it("prints what Node.js prints: modules and async functions", async () => {
    const file = join(dir, "main.ts"), exe = join(dir, "main.exe");
    writeFileSync(file, MAIN);
    writeFileSync(join(dir, "errs.ts"), MODULE);
    const node = await run(process.execPath, ["--import", "tsx", "examples/async/run.mjs", file]);
    await build(file, exe);
    const native = await run(exe);
    expect(native.stdout.replace(/\r/g, "")).toBe(node.stdout.replace(/\r/g, ""));
    expect(native.stdout).toContain("no file");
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
    for (const code of ["1", "0", "x", "long1"]) {
      const response = await fetch(`http://127.0.0.1:${port}/orders/${code}`);
      out += `${response.status} ${await response.text()}\n`;
    }
    return out;
  }

  it("answers as Node.js: errorStatus", async () => {
    const source = readFileSync("examples/http/errorStatus.ts", "utf8");
    const ports = [await freePort(), await freePort()];
    const files = ports.map((port, i) => {
      const file = join(dir, `status${i}.ts`);
      writeFileSync(file, source.replace("app.listen(3000", `app.listen(${port}`));
      return file;
    });
    const exe = join(dir, "status.exe");
    await build(files[0]!, exe);
    const [native, node] = await Promise.all([answers(exe, [], ports[0]!), answers(process.execPath, ["--import", "tsx", files[1]!], ports[1]!)]);
    expect(native).toBe(node);
    expect(native).toContain('404 {"error":"no such order","code":"NOT_FOUND"}');
    expect(native).toContain('500 {"error":"broken","code":"INTERNAL"}');
  }, 600_000);
});
