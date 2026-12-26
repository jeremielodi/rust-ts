// Destructuring (src/destructuring.ts, src/codegen/patterns.ts): default values, nested patterns,
// destructured parameters and callbacks, and req.params / req.query in route handlers.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileError, hasRustc } from "./helpers.js";

const run = promisify(execFile);

const TYPES = "interface Options {\n  page?: int;\n  sort?: string;\n  size: int;\n}\n\ninterface Customer {\n  name: string;\n  city: string;\n}\n\n" +
  "interface Order {\n  id: int;\n  customer: Customer;\n}\n\n";

const fn = (rust: string, name: string) => rust.match(new RegExp(`(?:async )?fn ${name}\\b[\\s\\S]*?\\n}\\n`))![0];

describe("destructuring: default values", () => {
  it("unwraps an optional field with its default, and drops the default of a field never missing", () => {
    const rust = compile(TYPES + 'function describe(o: Options): string {\n  const { page = 1, sort = "name", size = 10 } = o;\n  return `${page} ${sort} ${size}`;\n}\n\nconsole.log(describe({ size: 2 }));\n');
    expect(fn(rust, "describe")).toContain("    let page = o.page.unwrap_or(1);\n" +
      '    let sort = match o.sort.clone() { Some(value) => value, None => String::from("name") };\n    let size = o.size;\n');
  });

  it("keeps a plain pattern for the bindings without default, after the defaults", () => {
    const rust = compile(TYPES + "function total(o: Options): int {\n  const { page = 1, size } = o;\n  return page * size;\n}\n\nconsole.log(total({ size: 2 }));\n");
    expect(fn(rust, "total")).toContain("    let page = o.page.unwrap_or(1);\n    let &Options { size, .. } = o;\n");
  });

  it("names the value of a call before reading its fields", () => {
    const rust = compile(TYPES + "function load(): Options {\n  return { size: 3 };\n}\n\nlet { page = 1, size } = load();\npage += 1;\nconsole.log(page, size);\n");
    expect(rust).toContain("    let record = load();\n    let mut page = record.page.unwrap_or(1);\n    let Options { size, .. } = record;\n");
  });

  it("gives an element past the end of an array its default", () => {
    const rust = compile('const xs: int[] = [5];\nconst [a = 1, b = 2] = xs;\nconst names: string[] = [];\nconst [first = "none"] = names;\nconsole.log(a, b, first);\n');
    expect(rust).toContain("    let a = xs.get(0).copied().unwrap_or(1);\n    let b = xs.get(1).copied().unwrap_or(2);\n");
    expect(rust).toContain('    let first = names.get(0).cloned().unwrap_or_else(|| String::from("none"));\n');
  });

  it("puts the defaults after the pattern when they read its bindings", () => {
    const rust = compile(TYPES + "function f(o: Options): int {\n  const { size, page = size } = o;\n  return page;\n}\n\nconsole.log(f({ size: 2 }));\n");
    expect(fn(rust, "f")).toContain("    let &Options { size, .. } = o;\n    let page = match o.page { Some(value) => value, None => size };\n");
  });
});

describe("destructuring: nested patterns and parameters", () => {
  it("names the field of a nested pattern after its key", () => {
    const rust = compile(TYPES + "function city(order: Order): string {\n  const { customer: { city }, id } = order;\n  return `${city} ${id}`;\n}\n\nconsole.log(city({ id: 1, customer: { name: \"a\", city: \"b\" } }));\n");
    expect(fn(rust, "city")).toContain("    let &Order { ref customer, id } = order;\n    let &Customer { ref city, .. } = customer;\n");
  });

  it("names a destructured parameter after its type", () => {
    const rust = compile(TYPES + "// The label of an order.\nfunction label({ id, customer }: Order): string {\n  return `#${id} ${customer.name}`;\n}\n\nconsole.log(label({ id: 1, customer: { name: \"a\", city: \"b\" } }));\n");
    expect(rust).toContain("// The label of an order.\nfn label(order: &Order) -> String {\n    let &Order { id, ref customer } = order;\n");
  });

  it("gives a destructured parameter its default value", () => {
    const rust = compile("interface P {\n  x: int;\n  y: int;\n}\n\nfunction f({ x, y }: P = { x: 0, y: 0 }): int {\n  return x + y;\n}\n\nconsole.log(f());\n");
    expect(fn(rust, "f")).toContain("fn f(p: Option<P>) -> i32 {\n    let p = match p { Some(value) => value, None => P { x: 0, y: 0 } };\n    let P { x, y } = p;\n");
  });

  it("destructures the parameters of callbacks, and leaves out the bindings never read", () => {
    const rust = compile(TYPES + 'const orders: Order[] = [{ id: 1, customer: { name: "a", city: "b" } }];\nconst names = orders.map(({ customer }) => customer.name);\n' +
      'const pairs: [string, int][] = [["a", 1]];\nconst big = pairs.filter(([k, v]) => v > 0).length;\nconsole.log(names.length, big);\n');
    expect(rust).toContain("    let names = orders.iter().map(|item| {\n        let &Order { ref customer, .. } = item;\n        customer.name.clone()\n    }).collect::<Vec<_>>();\n");
    expect(rust).toContain("filter(|pair| {\n        let &(_, v) = pair;\n        v > 0\n    })");
  });

  it("destructures the items of for...of with defaults and nested patterns in the loop body", () => {
    const rust = compile("interface Line {\n  item: string;\n  quantity?: int;\n}\n\nconst lines: Line[] = [{ item: \"a\" }];\nfor (const { item, quantity = 1 } of lines) {\n  console.log(item, quantity);\n}\n");
    expect(rust).toContain("    for item2 in lines.iter() {\n        let quantity = item2.quantity.unwrap_or(1);\n        let &Line { ref item, .. } = item2;\n");
  });
});

describe("destructuring: route handlers", () => {
  const EXPRESS = 'import express from "express";\n\ninterface BookQuery {\n  q?: string;\n  page?: string;\n}\n\nconst app = express();\n';
  const handler = (body: string, path = "/") =>
    compile(EXPRESS + `app.get("${path}", (req, res) => {\n${body}\n});\napp.listen(3000);\n`);

  it("reads the query string with the defaults of the pattern", () => {
    const rust = handler('  const { q, page = "1" } = req.query as BookQuery;\n  res.send((q ?? "") + page);');
    expect(rust).toContain('    let q = incoming.query("q");\n    let page = match incoming.query("page") { Some(value) => value, None => String::from("1") };\n');
  });

  it("reads the path parameters", () => {
    const rust = handler("  const { id, author: name } = req.params;\n  res.send(id + name);", "/:author/:id");
    expect(rust).toContain("Path((author, id_param)): Path<(String, String)>");
    expect(rust).toContain("    let id = id_param;\n    let name = author;\n");
  });

  it.each([
    ['  const { q } = req.query;\n  res.send(q ?? "");', /cast req.query to an interface of optional strings/],
    ['  const { lang } = req.query as BookQuery;\n  res.send("x");', /`lang` is not a field of `BookQuery`/],
  ])("refuses %s", (body, message) => {
    expect(() => handler(body)).toThrow(message);
  });

  it("refuses a query interface whose values are not optional strings", () => {
    expect(() => compile('import express from "express";\n\ninterface Q {\n  page?: int;\n}\n\nconst app = express();\n' +
      'app.get("/", (req, res) => {\n  const { page } = req.query as Q;\n  res.send("x");\n});\napp.listen(3000);\n'))
      .toThrow(/the values of req.query are optional strings: declare page\?: string in Q/);
  });
});

describe("destructuring: the refused uses", () => {
  it.each([
    ["interface A {\n  b?: B;\n}\ninterface B {\n  c: int;\n}\nfunction f(a: A): int {\n  const { b: { c } = { c: 1 } } = a;\n  return c;\n}\n", /a default value for a nested pattern is not supported yet/],
    ["const xs: int[] = [1];\nfor (let [a = 1] = xs; a < 3; a++) {\n  console.log(a);\n}\n", /default values and nested patterns are not supported in a for loop/],
    ["function f({ x, y }: { x: int; y: int }): int {\n  return x + y;\n}\n", /an object type must be declared with a name/],
  ])("%s", (source, message) => {
    expect(compileError(source).message).toMatch(message);
  });
});

// The examples run on Node.js and natively: the output and the responses must match.
describe.skipIf(!hasRustc())("destructuring: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-destructuring-"));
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
    const source = readFileSync("examples/http/search.ts", "utf8");
    writeFileSync(join(dir, "search-native.ts"), source.replace("app.listen(3000", `app.listen(${ports.native}`));
    writeFileSync(join(dir, "search-node.ts"), source.replace("app.listen(3000", `app.listen(${ports.node}`));
    const builds = await Promise.all([
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", "examples/destructuring.ts", "--dev", "-o", exe("destructuring")]),
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "search-native.ts"), "--dev", "-o", exe("search")]),
    ]);
    for (const build of builds) expect(build.stderr).not.toMatch(/warning/);
    await Promise.all([
      start(exe("search"), [], {}),
      start(process.execPath, ["--import", "tsx", join(dir, "search-node.ts")],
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
    const node = await run(process.execPath, ["--import", "tsx", "examples/destructuring.ts"]);
    const native = await run(exe("destructuring"), []);
    expect(native.stdout).toBe(node.stdout);
    expect(native.stdout).toContain("page 1, 20 per page, by name\npage 3, 20 per page, by date\n");
  });

  it("answers like Express with destructured parameters, query strings and bodies", async () => {
    const json = { "content-type": "application/json" };
    const cases: [string, string, Record<string, string>?, string?][] = [
      ["GET", "/books"], ["GET", "/books?q=dune&page=2&sort=title"], ["GET", "/books?page="],
      ["GET", "/authors/herbert/books/7"], ["POST", "/books", json, '{"title":"Dune","author":"Herbert"}'],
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
