// P7-7b: async generators (`async function*` with `yield`) and `for await`, as rust-ts
// runtime streams: the generated Rust, the refusals, and two programs compared with Node.js.

import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { parse } from "../src/parser.js";
import { compileError, hasRustc } from "./helpers.js";

const run = promisify(execFile);
const TICKS = "async function* ticks(n: int, label: string): AsyncGenerator<string> {\n  for (let i = 0; i < n; i++) {\n    await new Promise(resolve => setTimeout(resolve, 5));\n    yield label + \" \" + i;\n  }\n}\n\n";
const main = (body: string, head = TICKS) => compile(head + `async function main(): Promise<void> {\n${body}\n}\n`);

describe("async streams: parsing", () => {
  it("reads an async generator, its yields and for await", () => {
    const [fn, loop] = parse(TICKS + "async function main(): Promise<void> {\n  for await (const t of ticks(2, \"a\")) console.log(t);\n}\n").body;
    expect(fn).toMatchObject({ kind: "FnDecl", name: "ticks", generator: true, returnType: { name: "AsyncGenerator" } });
    expect(JSON.stringify(fn)).toContain('"kind":"YieldStmt"');
    expect(loop).toMatchObject({ kind: "FnDecl", body: { body: [{ kind: "ForOfStmt", await: true, name: "t" }] } });
  });

  it("refuses what is not supported yet, with a hint", () => {
    expect(() => parse("function* g() {\n  yield 1;\n}\n")).toThrow("a generator requires an explicit Generator<T> return type");
    expect(() => parse("async function* g() {\n  yield 1;\n}\n")).toThrow("an async generator requires an explicit AsyncGenerator<T> return type");
    expect(() => parse("class A {\n  async *g(): AsyncGenerator<int> {\n    yield 1;\n  }\n}\n")).toThrow("async generators are function declarations for now");
    expect(() => parse("async function* g(): AsyncGenerator<int> {\n  const x = yield 1;\n}\n")).toThrow("yield is a statement in rust-ts: it gives no value back");
  });

  it("explains await and for await outside an async function", () => {
    expect(compileError("function f(): void {\n  for await (const x of g()) console.log(x);\n}\n").message).toBe("for await requires an async function");
    expect(compileError("function f(): void {\n  await g();\n}\n").message).toBe("await requires an async function");
  });
});

describe("async streams: generated Rust", () => {
  it("returns a stream whose body runs inside it, and owns its parameters", () => {
    const rust = main("  const name = \"tick\";\n  for await (const t of ticks(3, name)) console.log(t);\n  console.log(name);");
    expect(rust).toContain("fn ticks(n: i32, label: String) -> RustTsStream<String> {\n    RustTsStream::new(move |rust_ts_yield| async move {");
    expect(rust).toContain("rust_ts_yield.send(format!(\"{label} {i}\")).await;");
    expect(rust).toContain("let mut __stream = ticks(3, name.clone());\n    while let Some(t) = __stream.next().await {");
    expect(rust).toContain("use rust_ts::stream::RustTsStream;");
    expect(rust).toContain("pub struct RustTsStream<T> {");
    // No dependency: the stream is rust-ts runtime code on std and Tokio.
    expect(rust).not.toMatch(/async_stream|futures::/);
  });

  it("moves a mutated parameter into the body, and lets a generator read another stream", () => {
    const rust = compile("interface Row {\n  id: int;\n  name: string;\n}\n\n" +
      "async function* rows(ids: int[], prefix: string): AsyncGenerator<Row> {\n  prefix += \":\";\n  for (const id of ids) {\n    if (id < 0) return;\n    yield { id, name: prefix + id };\n  }\n}\n\n" +
      "async function* names(source: AsyncGenerator<Row>): AsyncGenerator<string> {\n  for await (const row of source) yield row.name;\n}\n\n" +
      "async function main(): Promise<void> {\n  for await (const n of names(rows([1, 2], \"a\"))) console.log(n);\n}\n");
    expect(rust).toContain("fn rows(ids: Vec<i32>, mut prefix: String) -> RustTsStream<Row> {");
    expect(rust).toContain("            if id < 0 {\n                return;\n            }");
    expect(rust).toContain("fn names(source: RustTsStream<Row>) -> RustTsStream<String> {");
    expect(rust).toContain("let mut __stream = source;\n        while let Some(row) = __stream.next().await {\n            rust_ts_yield.send(row.name).await;");
    expect(rust).toContain("let mut __stream = names(rows(vec![1, 2], String::from(\"a\")));");
  });

  it("ignores the yielder of a generator that yields nothing, and an unread loop value", () => {
    const rust = main("  let n = 0;\n  for await (const x of none()) n++;\n  console.log(n);",
      "async function* none(): AsyncGenerator<int> {\n  console.log(\"nothing\");\n}\n\n");
    expect(rust).toContain("RustTsStream::new(move |_| async move {");
    expect(rust).toContain("while let Some(_) = __stream.next().await {");
  });

  it("yields inside a try block of the generator", () => {
    const rust = compile("function boom(n: int): int {\n  if (n > 1) throw new Error(\"big\");\n  return n;\n}\n\n" +
      "async function* g(): AsyncGenerator<int> {\n  try {\n    yield boom(1);\n  } catch (e) {\n    console.log(\"skipped\");\n  }\n}\n");
    expect(rust).toContain("rust_ts_yield.send(match boom(1) {");
    expect(rust).toContain("Err(error) => break 'try_1 Err(error),\n            }).await;");
  });
});

describe("async streams: refusals", () => {
  const G = "async function* g(): AsyncGenerator<int> {\n  yield 1;\n}\n\n";
  it("checks the yielded values", () => {
    expect(compileError("async function* g(): AsyncGenerator<int> {\n  yield \"a\";\n}\n").message)
      .toBe("mismatched types for the yielded value: expected i32, found String");
  });

  it("reads a stream with for await only, and for await reads streams only", () => {
    const plain = compileError(G + "function main(): void {\n  for (const x of g()) console.log(x);\n}\n");
    expect(plain.message).toBe("the values of an async generator arrive one by one");
    expect(plain.hint).toBe("for await (const x of stream) { ... }");
    expect(compileError("async function main(): Promise<void> {\n  for await (const x of [1, 2]) console.log(x);\n}\n").message)
      .toBe("for await iterates the values of an async generator");
    expect(compileError("async function* g(): AsyncGenerator<[int, int]> {\n  yield [1, 2];\n}\n" +
      "async function main(): Promise<void> {\n  for await (const [a, b] of g()) console.log(a, b);\n}\n").message)
      .toBe("a pattern in for await is not supported yet");
  });

  it("refuses main as a generator, and errors that leave a generator", () => {
    expect(compileError("async function* main(): AsyncGenerator<int> {\n  yield 1;\n}\n").message).toBe("`main` cannot be a generator");
    const leaving = compileError("function boom(): int {\n  throw new Error(\"x\");\n}\n\nasync function* g(): AsyncGenerator<int> {\n  yield boom();\n}\n\n" +
      "async function main(): Promise<void> {\n  try {\n    for await (const x of g()) console.log(x);\n  } catch (e) {\n    console.log(\"caught\");\n  }\n}\n");
    expect(leaving.message).toBe("the errors of the async generator `g` reach a try/catch");
    expect(leaving.hint).toBe("catch them inside the generator");
  });
});

// A program for the order of the work: each value is made when the loop asks for it.
const ORDER = `async function* ticks(n: int, label: string): AsyncGenerator<string> {
  label += "!";
  for (let i = 0; i < n; i++) {
    await new Promise(resolve => setTimeout(resolve, 5));
    console.log("made " + i);
    yield label + " " + i;
  }
  console.log("ticks done");
}

async function* none(): AsyncGenerator<int> {
  console.log("nothing");
}

function boom(n: int): int {
  if (n > 1) throw new Error("big");
  return n;
}

async function* guarded(): AsyncGenerator<int> {
  for (let i = 0; i < 3; i++) {
    try {
      yield boom(i);
    } catch (e) {
      console.log("skipped " + String(e));
    }
  }
}

export async function main(): Promise<void> {
  const name = "tick";
  const stream = ticks(2, name);
  console.log("created");
  for await (const t of stream) console.log("got " + t);
  for await (const t of ticks(5, name)) {
    if (t === "tick! 1") break;
    console.log("early " + t);
  }
  for await (const x of none()) console.log(x);
  for await (const x of guarded()) console.log(x);
  console.log(name);
}
`;

// yield* of an asynchronous generator, a generic one, and iterators held in fields.
const DELEGATED = `
async function* ticks(n: int): AsyncGenerator<int> { for (let i = 0; i < n; i++) yield i; }
async function* both(): AsyncGenerator<int> { yield* ticks(2); yield* [8, 9]; }
async function* same<T>(x: T, n: int): AsyncGenerator<T> { for (let i = 0; i < n; i++) yield x; }
class Box<T> {
  private items: T[];
  constructor(items: T[]) { this.items = items; }
  *[Symbol.iterator](): Generator<T> { for (const x of this.items) { yield x; yield x; } }
}
class Reader {
  source: Generator<int>;
  constructor(source: Generator<int>) { this.source = source; }
  two(): int[] { let out: int[] = []; for (const x of this.source) { out.push(x); if (out.length === 2) break; } return out; }
  one(): int { return this.source.next().value ?? -1; }
}
function* count(): Generator<int> { let i = 0; while (true) { yield i; i++; } }
export async function main(): Promise<void> {
  for await (const x of both()) console.log(x);
  for await (const s of same("hi", 2)) console.log(s);
  console.log([...new Box(["a", "b"])].join(""));
  for (const n of new Box([1.5])) console.log(n);
  let r = new Reader(count());
  console.log(r.one(), r.one(), r.two().join(), r.one());
}
`;

describe.skipIf(!hasRustc())("async streams: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-streams-"));
  const exe = (name: string) => join(dir, process.platform === "win32" ? `${name}.exe` : name);
  const order = join(dir, "order.ts");
  const delegated = join(dir, "delegated.ts");

  beforeAll(async () => {
    writeFileSync(order, ORDER);
    writeFileSync(delegated, DELEGATED);
    const builds = await Promise.all([
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", "examples/asyncStreams.ts", "--dev", "-o", exe("example")]),
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", order, "--dev", "-o", exe("order")]),
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", delegated, "--dev", "-o", exe("delegated")]),
    ]);
    for (const build of builds) expect(build.stderr).not.toMatch(/warning/);
  }, 900000);

  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  it("makes each value when the loop asks for it, and stops with the loop", async () => {
    const node = await run(process.execPath, ["--import", "tsx", "examples/async/run.mjs", order]);
    const native = await run(exe("order"), []);
    expect(native.stdout).toBe(node.stdout);
    expect(native.stdout).toContain("created\nmade 0\ngot tick! 0\nmade 1\ngot tick! 1\nticks done\n");
    expect(native.stdout).toContain("early tick! 0\nmade 1\nnothing\n0\n1\nskipped Error: big\ntick\n");
  });

  it("delegates to other generators as Node.js does", async () => {
    const node = await run(process.execPath, ["--import", "tsx", "examples/async/run.mjs", delegated]);
    expect((await run(exe("delegated"), [])).stdout).toBe(node.stdout);
    expect(node.stdout).toContain("0 1 2,3 -1\n");
  });

  it("prints what Node.js prints for the example, and fetches no page after the break", async () => {
    const node = await run(process.execPath, ["--import", "tsx", "examples/async/run.mjs", "examples/asyncStreams.ts"]);
    const native = await run(exe("example"), []);
    expect(native.stdout).toBe(node.stdout);
    const afterBreak = native.stdout.slice(native.stdout.indexOf("bob spent"));
    expect(afterBreak).not.toContain("page 2 fetched");
    expect(readFileSync("examples/asyncStreams.ts", "utf8")).toContain("async function*");
  });
});
