// Express routers and handlers given by reference: Router(), app.use("/api", router),
// functions and controller methods given to the routes, typed Request/Response.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileProject } from "../src/compiler.js";
import { hasRustc } from "./helpers.js";

const run = promisify(execFile);
const HEAD = 'import express, { Router, type Request, type Response } from "express";\n';
const compileApp = (body: string, head = "") => compileProject(HEAD + head + "\nconst app = express();\n" + body + "\napp.listen(3000);\n");
const products = "interface Product {\n  id: int;\n  name: string;\n}\nconst products: Product[] = [];\n";

describe("Express routers", () => {
  it("adds the routes of a mounted router under its path, in Express order", () => {
    const p = compileApp('app.get("/", (req, res) => res.send("home"));\n// API.\napp.use("/api", router);\napp.get("/after", (req, res) => res.send("after"));',
      'const router = express.Router();\nrouter.get("/", (req, res) => res.send("api"));\nrouter.get("/users/:id", (req, res) => res.send(req.params.id));\n');
    expect(p.rust).toContain('.route("/", express_route(get(get_root), "GET,HEAD"))\n        // API.\n' +
      '        .route("/api", express_route(get(get_api), "GET,HEAD"))\n' +
      '        .route("/api/users/{id}", express_route(get(get_api_users_id), "GET,HEAD"))\n' +
      '        .route("/after", express_route(get(get_after), "GET,HEAD"))');
    expect(p.rust).not.toContain("router");
  });

  it("supports Router() imported by name, a router without prefix and routes declared after the mount", () => {
    const p = compileApp('app.use(router);\nrouter.post("/items", (req, res) => res.status(201).send("ok"));',
      "const router = Router();\n");
    expect(p.rust).toContain('.route("/items", express_route(post(post_items), "POST"))');
  });

  it("keeps the comments of a router before its first route", () => {
    const p = compileApp('// Mounted on /v1.\napp.use("/v1", api);', '// The version 1 API.\nconst api = express.Router();\napi.get("/ping", (req, res) => res.send("pong"));\n');
    expect(p.rust).toContain('        // The version 1 API.\n        // Mounted on /v1.\n        .route("/v1/ping"');
  });
});

describe("Express handlers given by reference", () => {
  it("turns a function into a handler named after it", () => {
    const p = compileApp('app.get("/products", listProducts);',
      products + "// Lists the products.\nfunction listProducts(req: Request, res: Response): void {\n  res.json(products);\n}\n");
    expect(p.rust).toContain("// Lists the products.\nasync fn list_products() -> ExpressResponse {");
    expect(p.rust).toContain('.route("/products", express_route(get(list_products), "GET,HEAD"))');
    expect(p.rust.match(/fn list_products/g)).toHaveLength(1);
  });

  it("gives each route its own copy of a function used twice", () => {
    const p = compileApp('app.get("/a/:id", show);\napp.get("/b/:id", show);',
      "function show(req: Request, res: Response): void {\n  res.send(req.params.id);\n}\n");
    expect(p.rust).toContain("async fn show(Path(id): Path<String>) -> ExpressResponse {");
    expect(p.rust).toContain("async fn show_2(Path(id): Path<String>) -> ExpressResponse {");
    expect(p.rust).toContain('.route("/b/{id}", express_route(get(show_2), "GET,HEAD"))');
  });

  it("turns async controller methods into handlers and removes the controller", () => {
    const p = compileApp('app.get("/products", products.list);\napp.get("/count", ProductsController.count);',
      "interface Product {\n  id: int;\n  name: string;\n}\nconst items: Product[] = [];\n" +
      "// The products controller.\nclass ProductsController {\n  // Lists them.\n  async list(req: Request, res: Response): Promise<void> {\n    res.json(items);\n  }\n\n" +
      "  static count(req: Request, res: Response): void {\n    res.json({ count: items.length });\n  }\n}\n// Its instance.\nconst products = new ProductsController();\n");
    expect(p.rust).toContain("// The products controller.\n// Its instance.\n// Lists them.\nasync fn products_list() -> ExpressResponse {");
    expect(p.rust).toContain("async fn products_controller_count() -> ExpressResponse {");
    expect(p.rust).not.toContain("struct ProductsController");
  });

  it("keeps a controller whose other methods are still used", () => {
    const p = compileApp('console.log(products.describe());\napp.get("/", products.list);',
      'class ProductsController {\n  list(req: Request, res: Response): void {\n    res.send("list");\n  }\n\n  describe(): string {\n    return "products";\n  }\n}\nconst products = new ProductsController();\n');
    expect(p.rust).toContain("async fn products_list() -> ExpressResponse {");
    expect(p.rust).toContain("struct ProductsController;");
    expect(p.rust).toContain("fn describe(&self) -> String {");
    expect(p.rust).not.toContain("fn list(");
  });

  it("accepts arrow handlers with typed parameters", () => {
    const p = compileApp('app.get("/", (req: Request, res: Response) => {\n  res.send("typed");\n});');
    expect(p.rust).toContain('res.send("typed");');
  });
});

describe("Express router diagnostics", () => {
  const head = products +
    "function list(req: Request, res: Response): void {\n  res.json(products);\n}\n" +
    "class Ctrl {\n  show(req: Request, res: Response): void {\n    res.send(\"x\");\n  }\n}\nconst ctrl = new Ctrl();\n";
  it.each([
    ['const router = express.Router();\nrouter.use(express.json());\nrouter.get("/", list);\napp.use(router);', /router.use is not supported yet/],
    ['const router = express.Router();\nrouter.all("/", list);\napp.use(router);', /router.all is not supported yet/],
    ['const router = express.Router();\nrouter.get("/", list);', /mount `router` on the application/],
    ['const router = express.Router();\nrouter.get("/", list);\napp.use("/a", router);\napp.use("/b", router);', /`router` is already mounted/],
    ['const router = express.Router();\napp.use("/a", router);', /`router` has no routes/],
    ['const router = express.Router();\nrouter.get("/", list);\napp.use("/users/:id", router);', /parameters in a mount path are not supported yet/],
    ['const base = "/a";\nconst router = express.Router();\nrouter.get("/", list);\napp.use(base, router);', /expected app.use\("\/path", router\)/],
    ['const router = express.Router();\nrouter.get("/", list);\nconsole.log(router);\napp.use(router);', /`router` can only declare routes, then be mounted/],
    ['const router = express.Router({ caseSensitive: true });\nrouter.get("/", list);\napp.use(router);', /Router options are not supported yet/],
    ['let router = express.Router();\nrouter.get("/", list);\napp.use(router);', /create the router with const router = express.Router\(\)/],
    ['const router = express.Router();\nrouter.get("users", list);\napp.use("/api", router);', /a route path starts with \//],
    ['const router = express.Router();\nrouter.get("/", list);\napp.use("/api", router);\napp.post("/api", list);', /\/api is declared in router and on the application/],
    ['app.get("/", missing);', /`missing` is not a function declared in this file/],
    ['app.get("/", ctrl.hide);', /Ctrl has no method hide/],
    ['app.get("/", Ctrl.show);', /Ctrl has no static method show/],
    ['app.get("/", products.length);', /is not a method of a class declared in this file/],
    ['app.get("/", list);\nlist();', /`list` is a route handler: only Express can call it/],
  ])("diagnoses %s", (body, message) => {
    expect(() => compileApp(body, head)).toThrow(message);
  });

  it.each([
    ['class C {\n  n = 1;\n  show(req: Request, res: Response): void {\n    res.send("x");\n  }\n}\nconst c = new C();\n', 'app.get("/", c.show);', /a controller given to the routes has only methods/],
    ['class C {\n  show(req: Request, res: Response): void {\n    res.send(this.name());\n  }\n\n  name(): string {\n    return "c";\n  }\n}\nconst c = new C();\n', 'app.get("/", c.show);', /`this` is undefined there/],
    ['function show(req: Request, res: Response): int {\n  res.send("x");\n  return 1;\n}\n', 'app.get("/", show);', /a route handler returns no value/],
    ['function show(req: string, res: Response): void {\n  res.send("x");\n}\n', 'app.get("/", show);', /expected req: Request/],
    ['interface Params {\n  id: string;\n}\nfunction show(req: Request<Params>, res: Response): void {\n  res.send("x");\n}\n', 'app.get("/", show);', /type arguments of Request are not supported yet/],
    ['function reply(res: Response): void {\n  res.send("x");\n}\n', 'app.get("/", (req, res) => res.send("x"));', /the Express Response type can only annotate a route handler parameter/],
    ['interface Loader {\n  load(): int;\n}\nclass C implements Loader {\n  async load(): Promise<int> {\n    return 1;\n  }\n}\n', 'app.get("/", (req, res) => res.send("x"));', /the async method `load` implements a method of `Loader`/],
  ])("diagnoses %s", (head, body, message) => {
    expect(() => compileApp(body, head)).toThrow(message);
  });

  it("supports only Router and the handler types among the named exports of express", () => {
    expect(() => compileProject('import express, { json } from "express";\nconst app = express();\napp.listen(3000);\n'))
      .toThrow(/json is not supported yet/);
  });
});

// examples/http/router.ts runs on Node.js (real Express) and natively: responses must match.
describe.skipIf(!hasRustc())("Express routers: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-router-"));
  const exe = join(dir, process.platform === "win32" ? "router.exe" : "router");
  const servers: ChildProcess[] = [];
  const ports = { node: 0, native: 0 };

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
    let log = "";
    return new Promise((resolve, reject) => {
      child.stdout!.on("data", chunk => {
        log += chunk;
        if (log.includes("Server on")) resolve(child);
      });
      child.on("exit", code => reject(new Error(`server exited with ${code}: ${log}`)));
    });
  }

  async function request(port: number, method: string, path: string, headers?: Record<string, string>, body?: string) {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers, body });
    const kept = [...r.headers].filter(([k]) => !["date", "connection", "keep-alive", "etag"].includes(k));
    return { status: r.status, headers: Object.fromEntries(kept), body: await r.text() };
  }

  beforeAll(async () => {
    const source = readFileSync("examples/http/router.ts", "utf8");
    ports.native = await freePort();
    ports.node = await freePort();
    writeFileSync(join(dir, "router-native.ts"), source.replace("app.listen(3000", `app.listen(${ports.native}`));
    writeFileSync(join(dir, "router-node.ts"), source.replace("app.listen(3000", `app.listen(${ports.node}`));
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "router-native.ts"), "--dev", "-o", exe]);
    expect(build.stderr).not.toMatch(/warning/);
    await Promise.all([
      start(exe, [], {}),
      start(process.execPath, ["--import", "tsx", join(dir, "router-node.ts")],
        { NODE_ENV: "production", NODE_PATH: join(process.cwd(), "node_modules") }),
    ]);
  }, 600000);

  afterAll(async () => {
    await Promise.all(servers.map(server => new Promise(resolve => {
      if (server.exitCode !== null) return resolve(null);
      server.once("exit", resolve);
      server.kill();
    })));
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it("answers like Express: mounted routes, controllers, OPTIONS and 404", async () => {
    const json = { "content-type": "application/json" };
    const cases: [string, string, Record<string, string>?, string?][] = [
      ["GET", "/"], ["GET", "/api"], ["GET", "/api/products"], ["GET", "/api/products/2"], ["GET", "/api/products/9"],
      ["GET", "/api/products/count"], ["POST", "/api/products", json, '{"id":3,"name":"Ink","price":7}'],
      ["GET", "/api/products"], ["GET", "/api/products/count"], ["OPTIONS", "/api/products"], ["OPTIONS", "/api"],
      ["PUT", "/api/products"], ["GET", "/api/nope"], ["GET", "/apix"], ["HEAD", "/api/products/1"],
      ["POST", "/api/products", json, "{ bad"],
    ];
    for (const [method, path, headers, body] of cases) {
      const [a, b] = await Promise.all([request(ports.native, method, path, headers, body), request(ports.node, method, path, headers, body)]);
      expect(a, `${method} ${path}`).toEqual(b);
    }
    expect((await request(ports.native, "GET", "/api/products/3")).body).toBe('{"id":3,"name":"Ink","price":7}');
  });
});
