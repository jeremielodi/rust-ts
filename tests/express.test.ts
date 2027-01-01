import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileProject } from "../src/compiler.js";
import { hasRustc } from "./helpers.js";

const run = promisify(execFile);
const compileApp = (body: string, head = "") => compileProject('import express from "express";\n' + head + "\nconst app = express();\n" + body + "\napp.listen(3000);\n");
const users = "interface User {\n  id: int;\n  name: string;\n}\n";
// main style, shared counter, let-else, PUT/DELETE, numbers in JSON.
const inventory = "import express from \"express\";\n\ninterface Item {\n  id: int;\n  label: string;\n  price: double;\n  tags: string[];\n}\n\nexport function main(): void {\n  let hits = 0;\n  const items: Item[] = [{ id: 1, label: \"pen\", price: 2.0, tags: [\"office\"] }];\n  const app = express();\n  app.use(express.json());\n  app.get(\"/hits\", (req, res) => {\n    hits += 1;\n    res.json({ hits: hits, message: `visit ${hits}`, big: 1e21, tiny: 0.0000001 });\n  });\n  app.get(\"/items/:id\", (req, res) => {\n    const item = items.find(i => `${i.id}` === req.params.id);\n    if (!item) {\n      res.status(404).send(\"missing\");\n      return;\n    }\n    res.json(item);\n  });\n  app.put(\"/items/:id\", (req, res) => {\n    const item: Item = req.body;\n    items.push(item);\n    res.status(204).send(\"\");\n  });\n  app.delete(\"/items/:id\", (req, res) => {\n    const before = items.length;\n    const index = items.findIndex(i => `${i.id}` === req.params.id);\n    if (index >= 0) {\n      items.pop();\n    }\n    res.json([before, items.length]);\n  });\n  app.listen(3000, () => {\n    console.log(\"listening\");\n  });\n}\n";

describe("Express routes", () => {
  it("turns a GET route into an Axum handler and router", () => {
    const p = compileApp('// Greets.\napp.get("/hello", (req, res) => {\n  res.json({ message: "Hello", count: 3, nested: { ok: true, list: [1, 2] } });\n});');
    expect(p.features.has("http")).toBe(true);
    expect(p.rust).toContain("// Greets.\nasync fn get_hello() -> ExpressResponse {\n    let mut res = ExpressResponse::new();");
    expect(p.rust).toContain('res.json(&serde_json::json!({ "message": "Hello", "count": 3, "nested": { "ok": true, "list": [1, 2] } }));');
    expect(p.rust).toContain('let app = Router::new()\n        .route("/hello", express_route(get(get_hello), "GET,HEAD"))\n        .fallback(express_not_found);');
    expect(p.rust).toContain("express_listen(app, 3000, || {});");
  });

  it("supports an application declared in main", () => {
    const p = compileProject('import express from "express";\nexport function main(): void {\n  const app = express();\n  app.get("/", (req, res) => res.send("home"));\n  app.listen(8080, () => {\n    console.log("ready");\n  });\n}\n');
    expect(p.rust).toContain('async fn get_root() -> ExpressResponse {\n    let mut res = ExpressResponse::new();\n    res.send("home");');
    expect(p.rust).toContain('express_listen(app, 8080, || {\n        println!("ready");\n    });');
  });

  it("extracts path parameters by position and avoids name clashes", () => {
    const p = compileApp('app.get("/users/:id/posts/:post", (req, res) => {\n  const id = req.params.id;\n  res.send(`${id} ${req.params.post}`);\n});');
    expect(p.rust).toContain("async fn get_users_id_posts_post(Path((id_param, post)): Path<(String, String)>) -> ExpressResponse {");
    expect(p.rust).toContain('.route("/users/{id}/posts/{post}"');
    expect(p.rust).toContain("let id = id_param;");
  });

  it("groups the methods of a path and lists them for OPTIONS", () => {
    const p = compileApp(users + 'app.get("/users", (req, res) => res.send("list"));\napp.post("/users", (req, res) => res.send("added"));\napp.delete("/users/:id", (req, res) => res.send(req.params.id));\napp.put("/users/:id", (req, res) => res.send(req.params.id));');
    expect(p.rust).toContain('.route("/users", express_route(get(get_users).post(post_users), "GET,HEAD,POST"))');
    expect(p.rust).toContain('.route("/users/{id}", express_route(delete(delete_users_id).put(put_users_id), "DELETE,PUT"))');
  });

  it("splits `return res...` into the reply and a return of the response", () => {
    const p = compileApp('app.get("/a/:x", (req, res) => {\n  if (req.params.x === "0") {\n    return res.status(404).json({ error: "Not found" });\n  }\n  return res.send("ok");\n});');
    expect(p.rust).toContain('res.status(404).json(&serde_json::json!({ "error": "Not found" }));\n        return res;');
    expect(p.rust).toContain('res.send("ok");\n    res\n}');
  });

  it("serializes local interfaces with Serde and decodes req.body", () => {
    const p = compileApp('app.use(express.json());\napp.post("/users", (req, res) => {\n  const user: User = req.body;\n  res.status(201).json(user);\n});', users);
    expect(p.rust).toContain("#[derive(serde::Deserialize, serde::Serialize)]\nstruct User {");
    expect(p.rust).toContain("async fn post_users(body: ExpressBody) -> ExpressResponse {");
    expect(p.rust).toContain("let user: User = match body.decode::<User>() {\n        Some(value) => value,\n        None => return ExpressResponse::error(400),\n    };");
    expect(p.rust).toContain("res.status(201).json(&user);");
    expect(p.rust).toContain(".layer(from_fn(express_json));");
  });

  it("applies middleware in Express order", () => {
    const p = compileApp('app.use(morgan("tiny"));\napp.use(cors());\napp.use(express.json());\napp.get("/", (req, res) => res.send("x"));',
      'import cors from "cors";\nimport morgan from "morgan";');
    expect(p.rust).toContain(".fallback(express_not_found)\n        .layer(from_fn(express_json))\n        .layer(from_fn(express_cors))\n        .layer(from_fn(express_morgan_tiny));");
  });

  it("shares top-level variables between handlers behind a Mutex", () => {
    const p = compileApp('let hits = 0;\nconst names: string[] = ["a"];\napp.get("/hit", (req, res) => {\n  hits += 1;\n  names.push(`hit ${hits}`);\n  res.json(names);\n});\napp.get("/names", (req, res) => res.json(names));');
    expect(p.rust).toContain("static HITS: LazyLock<Mutex<i32>> = LazyLock::new(|| Mutex::new(0));");
    expect(p.rust).toContain('static NAMES: LazyLock<Mutex<Vec<String>>> = LazyLock::new(|| Mutex::new(vec![String::from("a")]));');
    expect(p.rust).toContain("    let mut hits = HITS.lock().unwrap_or_else(PoisonError::into_inner);\n    let mut names_guard = NAMES.lock().unwrap_or_else(PoisonError::into_inner);\n    let names = &mut *names_guard;");
    expect(p.rust).toContain("*hits += 1;");
    expect(p.rust).toContain("    let names_guard = NAMES.lock().unwrap_or_else(PoisonError::into_inner);\n    let names = &*names_guard;");
    expect(p.rust).not.toMatch(/fn main\(\) \{\n\s+let (hits|names)/);
  });

  it("awaits in async handlers", () => {
    const p = compileApp('app.get("/n", async (req, res) => {\n  const n = await count();\n  res.json(n);\n});', "async function count(): Promise<int> {\n  return 2;\n}\n");
    expect(p.rust).toContain("async fn get_n() -> ExpressResponse {\n    let mut res = ExpressResponse::new();\n    let n = count().await;\n    res.json(&n);");
  });

  it("shares read-only variables without a Mutex", () => {
    const p = compileApp('const greeting = "hello";\nconst limit = 3;\napp.get("/", (req, res) => res.send(`${greeting} ${limit}`));');
    expect(p.rust).toContain('static GREETING: LazyLock<String> = LazyLock::new(|| String::from("hello"));');
    expect(p.rust).toContain("static LIMIT: LazyLock<i32> = LazyLock::new(|| 3);");
    expect(p.rust).toContain("    let greeting = &*GREETING;\n    let limit = *LIMIT;");
    expect(p.rust).not.toContain("Mutex");
  });

  it("unlocks shared variables during the awaits of a handler, as Node runs other requests", () => {
    const p = compileApp('let hits = 0;\nlet names: string[] = [];\napp.get("/", async (req, res) => {\n  hits += 1;\n  const label = `visit ${hits}`;\n  const n = await count();\n  names.push(label);\n  res.json({ hits: hits, n: n, names: names });\n});\napp.get("/hits", (req, res) => res.json(hits));',
      "async function count(): Promise<int> {\n  return 2;\n}\n");
    expect(p.rust).toContain("static HITS: LazyLock<tokio::sync::Mutex<i32>> = LazyLock::new(|| tokio::sync::Mutex::new(0));");
    expect(p.rust).toContain([
      "    let mut hits_guard = HITS.lock().await;", "    let hits = &mut *hits_guard;", "    *hits += 1;",
      '    let label = format!("visit {}", *hits);', "    drop(hits_guard);", "    let n = count().await;",
      "    let mut hits_guard = HITS.lock().await;", "    let hits = &mut *hits_guard;",
      "    let mut names_guard = NAMES.lock().await;", "    let names = &mut *names_guard;", "    names.push(label);",
    ].join("\n"));
    // A handler without await keeps its variables locked from start to end.
    expect(p.rust).toContain("async fn get_hits() -> ExpressResponse {\n    let hits = HITS.lock().await;");
  });

  it("finds the shared variables of a handler by name, whatever their order of use", () => {
    const p = compileApp('let first = 0;\nlet second: string[] = [];\napp.get("/", (req, res) => {\n  second.push("x");\n  first += 1;\n  res.json(second);\n});');
    expect(p.rust).toContain("    let mut first = FIRST.lock().unwrap_or_else(PoisonError::into_inner);\n    let mut second_guard = SECOND.lock().unwrap_or_else(PoisonError::into_inner);\n    let second = &mut *second_guard;");
  });

  it("narrows an Option with `if (!x)` into let-else, also outside Express", () => {
    const p = compileProject("function first(values: int[]): int {\n  const found = values.find(v => v > 1);\n  if (!found) {\n    return -1;\n  }\n  return found * 2;\n}\nconsole.log(first([1, 5]));\n");
    expect(p.rust).toMatch(/let Some\(found\) = values\.iter\(\)\.find\([^]*\)\.copied\(\)\.filter\(\|&found\| found != 0\) else \{\n        return -1;\n    \};\n    found \* 2/);
    expect(() => compileProject("function f(values: int[]): void {\n  const found = values.find(v => v > 1);\n  if (!found) {\n    console.log(1);\n  }\n}\n"))
      .toThrow(/the block must leave/);
  });
});

describe("Express diagnostics", () => {
  it.each([
    ['app.use(helmet());', /this Express middleware is not supported yet/],
    ['app.get("/", (req, res) => res.send("x"));\napp.use(express.json());', /declare middleware before the routes/],
    ['app.all("/", (req, res) => res.send("x"));', /app.all is not supported yet/],
    ['app.get("/users/:id", (req, res) => res.send("a"));\napp.get("/users/new", (req, res) => res.send("b"));', /unreachable/],
    ['app.get("/users/new", (req, res) => res.send("b"));\napp.get("/users/:id", (req, res) => res.send("a"));\napp.post("/users/:id", (req, res) => res.send("c"));', /POST \/users\/new would run the \/users\/:id handler/],
    ['app.get("/a/:x", (req, res) => res.send("a"));\napp.get("/:y/b", (req, res) => res.send("b"));', /match the same paths in different ways/],
    ['app.get("/Users", (req, res) => res.send("a"));\napp.post("/users", (req, res) => res.send("b"));', /write \/users exactly like \/Users/],
    ['app.get("/files/*", (req, res) => res.send("a"));', /unsupported route path segment/],
    ['app.post("/u", (req, res) => {\n  const user: User = req.body;\n  res.json(user);\n});', /needs app.use\(express.json\(\)\)/],
    ['app.use(express.json());\napp.post("/u", (req, res) => {\n  const user = req.body;\n  res.send("x");\n});', /req.body needs an explicit type/],
    ['app.get("/", (req, res) => res.send(req.ip));', /only req.params.<name> and req.body/],
    ['app.get("/", (req, res) => res.sendStatus(404));', /res.sendStatus is not supported yet/],
    ['app.get("/", (req, res) => {\n  reply(res);\n});', /the response can only be used to send a reply/],
    ['app.get("/", (req, res) => {\n  return 5;\n});', /a route handler returns no value/],
    ['app.get("/", (req, res, next) => res.send("x"));', /next\(\) is not supported/],
    ['app.get("/", (req, res) => res.send(5));', /res.send expects a string/],
    ['app.get("/", (req, res) => res.json(new Map<string, int>()));', /turns a Map or a Set into \{\}/],
    ['app.get("/:id", (req, res) => res.send(req.params.name));', /`name` is not a parameter of \/:id/],
    ['let items: int[] = [];\nconsole.log(items.length);\napp.get("/", (req, res) => res.json(items));', /shared by the route handlers: only they can use it/],
    ['const items: int[] = [];\nconsole.log(items.length);\napp.get("/", (req, res) => {\n  items.push(1);\n  res.json(items);\n});', /`items` is modified, so only the route handlers can use it/],
    ['let users: User[] = [];\napp.get("/", async (req, res) => {\n  users.push(await load());\n  res.json(users);\n});', /this await is in a statement that uses the shared variable `users`/],
    ['let users: User[] = [];\napp.get("/", async (req, res) => {\n  for (const u of users) {\n    await load();\n  }\n  users.push({ id: 2, name: "b" });\n  res.send("x");\n});', /its condition cannot use the shared variable `users`/],
    ['let hits = 0;\napp.get("/", async (req, res) => {\n  if (hits > 1) {\n    await load();\n  }\n  hits += 1;\n  res.send("x");\n});', /its condition cannot use the shared variable `hits`/],
    ['const doubled = [1, 2].map(async x => x * 2);\napp.get("/", (req, res) => res.send("x"));', /async callbacks are not supported yet/],
    ['if (true) {\n  const n = 1;\n}\napp.get("/", (req, res) => res.json(n));', /declared in a nested block/],
  ])("diagnoses %s", (body, message) => {
    expect(() => compileApp(body, users + "function reply(x: int): void {}\nasync function load(): Promise<User> {\n  return { id: 1, name: \"a\" };\n}\n")).toThrow(message);
  });

  it("requires app.listen as the last statement", () => {
    expect(() => compileProject('import express from "express";\nconst app = express();\napp.listen(3000);\nconsole.log("after");\n'))
      .toThrow(/app.listen must be the last statement/);
  });

  it("supports only the default export of express", () => {
    expect(() => compileProject('import { json } from "express";\nconsole.log(1);\n')).toThrow(/only the default export of express/);
  });
});

// The same file runs on Node.js (real Express) and natively: responses must match.
describe.skipIf(!hasRustc())("Express: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-express-"));
  const exe = (name: string) => join(dir, process.platform === "win32" ? name + ".exe" : name);
  const servers: ChildProcess[] = [];
  const logs = new Map<ChildProcess, string>();
  const ports: Record<string, { node: number; native: number }> = {};

  const freePort = () => new Promise<number>(resolve => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

  // Starts a server and waits for the line printed by app.listen's callback.
  function start(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<ChildProcess> {
    const child = spawn(command, args, { env: { ...process.env, ...env } });
    servers.push(child);
    logs.set(child, "");
    return new Promise((resolve, reject) => {
      child.stdout!.on("data", chunk => {
        logs.set(child, logs.get(child) + chunk);
        if (/listening|Server on/.test(logs.get(child)!)) resolve(child);
      });
      child.on("exit", code => reject(new Error(`server exited with ${code}: ${logs.get(child)}`)));
    });
  }

  async function launch(name: string, source = readFileSync(`examples/http/${name}.ts`, "utf8")): Promise<[ChildProcess, ChildProcess]> {
    const native = await freePort();
    const node = await freePort();
    ports[name] = { node, native };
    writeFileSync(join(dir, `${name}-native.ts`), source.replace("app.listen(3000", `app.listen(${native}`));
    writeFileSync(join(dir, `${name}-node.ts`), source.replace("app.listen(3000", `app.listen(${node}`));
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, `${name}-native.ts`), "--dev", "-o", exe(name)]);
    expect(build.stderr).not.toMatch(/warning/);
    return Promise.all([
      start(exe(name), [], { NO_COLOR: "1" }),
      // Like rust-ts, call main when the file declares one.
      start(process.execPath, ["--import", "tsx", join(dir, "run.mjs"), pathToFileURL(join(dir, `${name}-node.ts`)).href],
        { NODE_ENV: "production", NO_COLOR: "1", NODE_PATH: join(process.cwd(), "node_modules") }),
    ]);
  }

  async function request(port: number, method: string, path: string, headers?: Record<string, string>, body?: string) {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers, body });
    const kept = [...r.headers].filter(([k]) => !["date", "connection", "keep-alive", "etag"].includes(k));
    // hyper never sends content-length with a 204 reply (RFC 9110); Node sends `0`.
    const comparable = r.status === 204 ? kept.filter(([k]) => k !== "content-length") : kept;
    return { status: r.status, headers: Object.fromEntries(comparable), body: await r.text() };
  }

  let hello: [ChildProcess, ChildProcess];
  let api: [ChildProcess, ChildProcess];
  beforeAll(async () => {
    writeFileSync(join(dir, "run.mjs"), 'const m = await import(process.argv[2]);\nif (typeof m.main === "function") m.main();\n');
    [hello, api] = await Promise.all([launch("server"), launch("users"), launch("inventory", inventory)]);
  }, 600000);

  afterAll(async () => {
    await Promise.all(servers.map(server => new Promise(resolve => {
      if (server.exitCode !== null) return resolve(null);
      server.once("exit", resolve);
      server.kill();
    })));
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it.each([
    ["GET", "/hello"], ["GET", "/users/42"], ["GET", "/users/caf%C3%A9"], ["GET", "/nope"], ["GET", "/a%zz%20b?x=1"],
    ["GET", "/"], ["POST", "/hello"], ["OPTIONS", "/hello"], ["HEAD", "/hello"], ["DELETE", "/users/1"],
  ])("hello server: %s %s", async (method, path) => {
    const { node, native } = ports.server!;
    expect(await request(native, method, path)).toEqual(await request(node, method, path));
  });

  it("users API: same responses and morgan lines", async () => {
    const { node, native } = ports.users!;
    const json = { "content-type": "application/json" };
    const cases: [string, string, Record<string, string>?, string?][] = [
      ["GET", "/users"], ["GET", "/users/2"], ["GET", "/users/9"], ["GET", "/nope"],
      ["POST", "/users", json, '{"id":3,"name":"Grace"}'], ["GET", "/users"], ["GET", "/users/3"],
      ["POST", "/public", json, '{"z":1,"password":"hidden","a":[null,{"x":true}],"token":"private"}'],
      ["POST", "/public", json, '{"password":"only"}'], ["POST", "/public", json, '[1,2]'],
      ["POST", "/users", json, "{ bad"], ["POST", "/users", json, '"text"'],
      ["POST", "/users", { "content-type": "application/json; charset=latin1" }, "{}"],
      ["POST", "/users", json, "x".repeat(200000)],
      ["OPTIONS", "/users", { origin: "http://a", "access-control-request-method": "POST", "access-control-request-headers": "content-type" }],
      ["OPTIONS", "/nope"], ["DELETE", "/users"], ["HEAD", "/users/1"],
    ];
    for (const [method, path, headers, body] of cases) {
      const [a, b] = await Promise.all([request(native, method, path, headers, body), request(node, method, path, headers, body)]);
      expect(a, `${method} ${path}`).toEqual(b);
    }
    const lines = (server: ChildProcess) => logs.get(server)!.replace(/\d+\.\d{3} ms/g, "<ms> ms").trim().split(/\r?\n/).slice(1);
    // morgan writes its line once the response is sent: wait for the last ones.
    for (let i = 0; i < 50 && (lines(api[0]).length < cases.length || lines(api[1]).length < cases.length); i++)
      await new Promise(resolve => setTimeout(resolve, 100));
    expect(lines(api[0])).toEqual(lines(api[1]));
    expect(lines(api[0])).toContain("POST /users 201 <ms> ms - 23");
  });

  it("inventory: shared state, PUT/DELETE and JSON numbers", async () => {
    const { node, native } = ports.inventory!;
    const json = { "content-type": "application/json" };
    const cases: [string, string, Record<string, string>?, string?][] = [
      ["GET", "/hits"], ["GET", "/hits"], ["GET", "/items/1"], ["GET", "/items/7"],
      ["PUT", "/items/2", json, '{"id":2,"label":"cup","price":3.5,"tags":[]}'], ["GET", "/items/2"],
      ["DELETE", "/items/2"], ["GET", "/items/2"], ["OPTIONS", "/items/2"], ["POST", "/items/2"],
    ];
    for (const [method, path, headers, body] of cases) {
      const [a, b] = await Promise.all([request(native, method, path, headers, body), request(node, method, path, headers, body)]);
      expect(a, `${method} ${path}`).toEqual(b);
    }
    expect((await request(native, "GET", "/items/1")).body).toBe('{"id":1,"label":"pen","price":2,"tags":["office"]}');
  });

  it("decodes req.body into the declared type, more strictly than Node", async () => {
    const r = await request(ports.users!.native, "POST", "/users", { "content-type": "application/json" }, '{"id":"x"}');
    expect(r.status).toBe(400);
    expect(r.body).toContain("<pre>Bad Request</pre>");
    void hello;
  });
});
