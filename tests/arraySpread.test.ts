// Array spread and rest (src/codegen/arraySpread.ts): spreads in array literals, concat, push
// with several values or a spread, `const [first, ...rest] = list` and rest parameters.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { parse } from "../src/parser.js";
import { compileError, hasRustc } from "./helpers.js";

const run = promisify(execFile);

const LINE = "interface Line {\n  sku: string;\n}\n\n";

const fn = (rust: string, name: string) => rust.match(new RegExp(`fn ${name}\\b[\\s\\S]*?\\n}\\n`))![0];

describe("array spread: parsing", () => {
  it("keeps the spreads of array literals and call arguments", () => {
    const [array, call] = parse("const xs = [0, ...a];\nf(...xs);").body;
    expect(array).toMatchObject({ init: { kind: "ArrayExpr", items: [{ value: { kind: "Literal" } }, { value: { kind: "SpreadExpr", value: { name: "a" } } }] } });
    expect(call).toMatchObject({ expr: { kind: "CallExpr", args: [{ kind: "SpreadExpr", value: { name: "xs" } }] } });
  });

  it("lowers a rest element to a slice after the other bindings", () => {
    const [rest, first] = parse("const [first, ...rest] = xs;").body;
    expect(rest).toMatchObject({ kind: "LetDecl", name: "rest", init: { kind: "CallExpr", restSlice: true,
      callee: { property: "slice", object: { name: "xs" } }, args: [{ value: 1 }] } });
    expect(first).toMatchObject({ kind: "LetDecl", pattern: { kind: "ArrayPattern", elems: [{ name: "first" }] } });
  });

  it("marks a rest parameter", () => {
    const [f] = parse("function sum(base: int, ...xs: int[]): int {\n  return base;\n}").body;
    expect(f).toMatchObject({ kind: "FnDecl", params: [{ name: "base" }, { name: "xs", rest: true }] });
  });
});

describe("array spread: array literals", () => {
  it("moves an array at its last use and copies one still in use", () => {
    const rust = compile("const a: int[] = [1, 2];\nconst b: int[] = [3];\nconst c = [...a, 4, 5, ...b];\nconsole.log(c.length, b.length);\n");
    expect(rust).toContain("    let c = {\n        let mut items = a;\n        items.extend([4, 5]);\n        items.extend_from_slice(&b);\n        items\n    };\n");
  });

  it("joins arrays that stay in use in one allocation", () => {
    const rust = compile('const a: string[] = ["x"];\nconst b: string[] = ["y"];\nconst c = [...a, ...b];\nconsole.log(c.join(","), a.length, b.length);\n');
    expect(rust).toContain("    let c = [a.as_slice(), b.as_slice()].concat();\n");
  });

  it("starts with the values before the first spread", () => {
    const rust = compile("const a: int[] = [1];\nconst c = [0, ...a, 9];\nconsole.log(c.length);\n");
    expect(rust).toContain("        let mut items = vec![0];\n        items.extend(a);\n        items.push(9);\n");
  });

  it("copies the elements of a Set, in insertion order", () => {
    const rust = compile('let s = new Set<string>();\ns.add("b");\nconst xs = ["a", ...s];\nconsole.log(xs.length);\n');
    expect(rust).toContain("        items.extend(s.iter().cloned());\n");
    expect(rust).toContain("let mut s: OrderedSet<String> = OrderedSet::new();");
  });

  it("borrows a parameter that is already a reference", () => {
    const rust = compile('function cols(extra: string[]): string[] {\n  const fixed: string[] = ["id"];\n  return [...fixed, ...extra];\n}\n\nconsole.log(cols(["a"]).length);\n');
    expect(fn(rust, "cols")).toContain("        let mut items = fixed;\n        items.extend_from_slice(extra);\n");
  });

  it("copies records into a typed array", () => {
    const rust = compile(LINE + 'const ls: Line[] = [{ sku: "a" }];\nconst all: Line[] = [...ls, { sku: "b" }];\nconsole.log(all.length, ls.length);\n');
    expect(rust).toContain('        let mut items = ls.clone();\n        items.push(Line { sku: String::from("b") });\n');
  });

  it("keeps the comments of the elements", () => {
    const rust = compile("const a: int[] = [1];\nconst c = [\n  // zero\n  0,\n  ...a,\n  2, // two\n  // end\n];\nconsole.log(c.length);\n");
    expect(rust).toContain("        let mut items = vec![\n            // zero\n            0,\n        ];\n        items.extend(a);\n        items.push(2); // two\n        // end\n");
  });

  it("copies a lone spread as before", () => {
    const rust = compile("const a: int[] = [1];\nconst b: int[] = [...a];\nconsole.log(b.length, a.length);\n");
    expect(rust).toContain("    let b: Vec<i32> = a.clone();\n");
  });
});

describe("array spread: concat and push", () => {
  it("compiles concat to a new array", () => {
    const rust = compile("const ids: int[] = [1, 2];\nconst more = ids.concat([3], ids);\nconsole.log(more.length, ids.length);\n");
    expect(rust).toContain("        let mut items = ids.clone();\n        items.push(3);\n        items.extend_from_slice(&ids);\n");
  });

  it("pushes several values and the elements of an array", () => {
    const rust = compile("let a: int[] = [1];\nconst b: int[] = [2, 3];\na.push(...b);\na.push(4, 5);\nconsole.log(a.length, b.length);\n");
    expect(rust).toContain("    a.extend_from_slice(&b);\n    a.extend([4, 5]);\n");
  });

  it("keeps a single push", () => {
    expect(compile("let a: int[] = [];\na.push(1);\nconsole.log(a.length);\n")).toContain("    a.push(1);\n");
  });
});

describe("array spread: rest elements and parameters", () => {
  it("copies the elements after the first ones, none when the list is shorter", () => {
    const rust = compile('const a: string[] = ["x", "y"];\nconst [h, ...t] = a;\nconsole.log(h, t.length, a.length);\n');
    expect(rust).toContain("    let t = a.get(1..).unwrap_or_default().to_vec();\n    let h = a[0].clone();\n");
  });

  it("gathers the remaining arguments in an array", () => {
    const rust = compile('function label(prefix: string, ...parts: string[]): string {\n  return prefix + parts.join("-");\n}\n\nconsole.log(label("p:", "a", "b"), label("q"));\n');
    expect(fn(rust, "label")).toContain("fn label(prefix: &str, parts: &Vec<String>) -> String {");
    expect(rust).toContain('label("p:", &vec![String::from("a"), String::from("b")]), label("q", &vec![])');
  });

  it("passes an array spread to a rest parameter as it is", () => {
    const rust = compile("function sum(...xs: int[]): int {\n  return xs.length;\n}\n\nconst v: int[] = [4, 5];\nconsole.log(sum(...v), sum(1, ...v));\n");
    expect(rust).toContain("sum(&v), sum(&{\n        let mut items = vec![1];\n        items.extend(v);\n");
  });
});

describe("array spread: the refused uses", () => {
  it.each([
    ["function f(x: int): int {\n  return x;\n}\nconst a: int[] = [1];\nconsole.log(f(...a));\n", /a spread is only supported in an array literal, in push and for a rest parameter/],
    ["let a: int[] = [];\nconst n = a.push(1, 2);\nconsole.log(n);\n", /the length that push returns is only supported for one value/],
    ["const a: int[] = [1];\nconst b: string[] = [\"x\", ...a];\nconsole.log(b.length);\n", /mismatched types: this array holds String, the spread gives i32/],
    ["function g(): void {\n  const f = (...xs: int[]) => xs.length;\n}\n", /a rest parameter requires a function or method declaration/],
    ["function f(...[a]: int[]): int {\n  return a;\n}\n", /a rest parameter is a plain name/],
    ["const xs: int[] = [1];\nconst [a, ...[b]] = xs;\n", /the rest of an array pattern is a plain name/],
  ])("%s", (source, message) => {
    expect(compileError(source).message).toMatch(message);
  });
});

// The examples run on Node.js and natively: the output and the responses must match.
describe.skipIf(!hasRustc())("array spread: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-array-spread-"));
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
    const source = readFileSync("examples/http/tags.ts", "utf8");
    writeFileSync(join(dir, "tags-native.ts"), source.replace("app.listen(3000", `app.listen(${ports.native}`));
    writeFileSync(join(dir, "tags-node.ts"), source.replace("app.listen(3000", `app.listen(${ports.node}`));
    const builds = await Promise.all([
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", "examples/arraySpread.ts", "--dev", "-o", exe("arraySpread")]),
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "tags-native.ts"), "--dev", "-o", exe("tags")]),
    ]);
    for (const build of builds) expect(build.stderr).not.toMatch(/warning/);
    await Promise.all([
      start(exe("tags"), [], {}),
      start(process.execPath, ["--import", "tsx", join(dir, "tags-node.ts")],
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

  it("prints what Node.js prints", async () => {
    const node = await run(process.execPath, ["--import", "tsx", "examples/arraySpread.ts"]);
    const native = await run(exe("arraySpread"), []);
    expect(native.stdout).toBe(node.stdout);
    expect(native.stdout).toContain("Depot > Lyon > Paris > Depot\n");
  });

  it("answers like Express with spread arrays and rest parameters", async () => {
    const json = { "content-type": "application/json" };
    const cases: [string, string, Record<string, string>?, string?][] = [
      ["GET", "/tags"], ["GET", "/tags/a/b"], ["GET", "/tags/x/%20"],
      ["POST", "/items", json, '{"tags":["x",""]}'], ["POST", "/items", json, '{"tags":[]}'],
    ];
    for (const [method, path, headers, body] of cases) {
      const [a, b] = await Promise.all([ports.native, ports.node].map(async port => {
        const r = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers, body });
        return { status: r.status, type: r.headers.get("content-type"), body: await r.text() };
      }));
      expect(a, `${method} ${path}`).toEqual(b);
    }
  });
});
