// Express application middleware: app.use(middleware), app.use("/api", middleware, router)
// and router.use(middleware), compiled to Axum layers that run for every request under
// their path, and hand the request they filled to the route handlers.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileProject } from "../src/compiler.js";
import { hasRustc } from "./helpers.js";

const run = promisify(execFile);
const HEAD = 'import express, { type NextFunction, type Request, type Response } from "express";\n';
const USER = "interface AuthUser {\n  id: int;\n  name: string;\n}\n" +
  "declare global {\n  namespace Express {\n    interface Request {\n      user?: AuthUser;\n    }\n  }\n}\n";
const SIGN_IN = 'function authenticate(req: Request, res: Response, next: NextFunction): void {\n  req.user = { id: 1, name: "Ada" };\n  next();\n}\n';
const CLOSED = 'function closed(req: Request, res: Response, next: NextFunction): void {\n  res.status(503).send("closed");\n}\n';
const compileApp = (body: string, head = "") => compileProject(HEAD + head + "\nconst app = express();\n" + body + "\napp.listen(3000);\n");

describe("Express application middleware", () => {
  it("scopes async storage to the request and restores nested stores", () => {
    const source = readFileSync("examples/http/context.ts", "utf8");
    for (const next of ["next", "() => next()", "() => { next(); }"]) {
      const p = compileProject(source.replace("label, next", "label, " + next), "examples/http/context.ts");
      expect(p.rust).toContain("tokio::task_local!");
      expect(p.rust).toContain("scope(std::cell::RefCell::new(None), next.run(request))");
      expect(p.rust).toContain("try_with(|slot|");
      expect(p.rust).toContain("async { tokio::time::sleep");
    }
  });

  it("supports aliased storage and rejects unsupported operations", () => {
    const head = 'import { AsyncLocalStorage as Store } from "async_hooks";\nconst ids = new Store<string>();\n';
    const p = compileProject(head + 'const id = ids.run("first", () => ids.getStore() ?? "none");\nconsole.log(id);');
    expect(p.rust).toContain(".sync_scope(");
    expect(p.features.has("rt")).toBe(true);
    expect(() => compileProject(head + 'ids.enterWith("a");')).toThrow(/unsupported AsyncLocalStorage/);
    expect(() => compileProject(head + 'console.log(ids.getStore(1));')).toThrow(/getStore takes no arguments/);
    expect(() => compileProject(head + 'ids.run(1, () => 2);')).toThrow(/AsyncLocalStorage.run/);
  });

  it("turns app.use(middleware) into a layer that hands the request to the handlers", () => {
    const p = compileApp('app.use(authenticate);\napp.get("/me", (req, res) => res.send(req.user!.name));', USER + SIGN_IN);
    expect(p.rust).toContain("#[derive(Clone, Default)]\nstruct ExpressRequest {");
    expect(p.rust).toContain("async fn authenticate_layer(mut request: Request, next: Next) -> Response {\n" +
      "    let mut req: ExpressRequest = request.extensions_mut().remove().unwrap_or_default();\n" +
      "    if !authenticate(&mut req) {\n        return ExpressResponse::new().into_response();\n    }\n" +
      "    request.extensions_mut().insert(req);\n    next.run(request).await\n}");
    expect(p.rust).toContain("async fn get_me(ExpressLocals(req): ExpressLocals<ExpressRequest>) -> ExpressResponse {");
    expect(p.rust).toContain("        .fallback(express_not_found)\n        .layer(from_fn(authenticate_layer));");
    expect(p.runtime[0]!.code).toContain("pub struct ExpressLocals<T>(pub T);");
  });

  it("runs a layer with a path only under that path", () => {
    const p = compileApp('app.use("/closed", closed);\napp.get("/", (req, res) => res.send("ok"));', CLOSED);
    expect(p.rust).toContain("async fn closed_layer(request: Request, next: Next) -> Response {\n" +
      '    if !express_under(request.uri().path(), "/closed") {\n        return next.run(request).await;\n    }\n' +
      "    let mut res = ExpressResponse::new();\n    if !closed(&mut res) {\n        return res.into_response();\n    }\n    next.run(request).await\n}");
    expect(p.rust).not.toContain("ExpressLocals");
    expect(p.runtime[0]!.code).toContain("pub fn express_under(path: &str, mount: &str) -> bool {");
  });

  it("keeps the Express order of the layers, express.json() included", () => {
    const p = compileApp('app.use(express.json());\napp.use(authenticate);\napp.use("/closed", closed);\napp.get("/", (req, res) => res.send(req.user!.name));', USER + SIGN_IN + CLOSED);
    expect(p.rust).toContain("        .layer(from_fn(closed_layer))\n        .layer(from_fn(authenticate_layer))\n        .layer(from_fn(express_json));");
  });

  it("calls the middleware of app.use(\"/api\", ...middleware, router) and of router.use in one layer each", () => {
    const p = compileApp('const api = express.Router();\napi.use(check);\napi.get("/me", (req, res) => res.send(req.user!.name));\n' +
      'app.get("/", (req, res) => res.send("home"));\napp.use("/api", authenticate, api);', USER + SIGN_IN +
      'function check(req: Request, res: Response, next: NextFunction): void {\n  if (req.user!.id === 0) {\n    return res.status(401).send("no");\n  }\n  next();\n}\n');
    expect(p.rust).toContain('async fn authenticate_layer(mut request: Request, next: Next) -> Response {\n    if !express_under(request.uri().path(), "/api") {');
    expect(p.rust).toContain("async fn check_layer(mut request: Request, next: Next) -> Response {");
    expect(p.rust).toContain("    let req: ExpressRequest = request.extensions_mut().remove().unwrap_or_default();\n    let mut res = ExpressResponse::new();\n    if !check(&req, &mut res) {");
    expect(p.rust).toContain("        .layer(from_fn(check_layer))\n        .layer(from_fn(authenticate_layer));");
    expect(p.rust).toContain("async fn get_root() -> ExpressResponse {");
  });

  it("names the layer of several middleware after its path, and arrows after the layer", () => {
    const p = compileApp('app.use("/admin", authenticate, (req, res, next) => {\n  console.log(req.user!.name);\n  next();\n});\napp.get("/admin/x", (req, res) => res.send("x"));', USER + SIGN_IN);
    expect(p.rust).toContain("fn admin_middleware2(req: &ExpressRequest) -> bool {");
    expect(p.rust).toContain("async fn admin_layer(mut request: Request, next: Next) -> Response {");
    expect(p.rust).toContain("    if !authenticate(&mut req) {\n        return ExpressResponse::new().into_response();\n    }\n    if !admin_middleware2(&req) {");
  });

  it("awaits async middleware and accepts async arrows in app.use", () => {
    const p = compileApp('app.use(async (req, res, next) => {\n  next();\n});\napp.get("/", (req, res) => res.send("ok"));');
    expect(p.rust).toContain("async fn app_middleware() -> bool {");
    expect(p.rust).toContain("    if !app_middleware().await {");
  });

  it("adds route middleware after the layers", () => {
    const p = compileApp('app.use(authenticate);\napp.get("/", check, (req, res) => res.send(req.user!.name));', USER + SIGN_IN +
      'function check(req: Request, res: Response, next: NextFunction): void {\n  console.log(req.user!.id);\n  next();\n}\n');
    expect(p.rust).toContain("async fn get_root(ExpressLocals(req): ExpressLocals<ExpressRequest>) -> ExpressResponse {\n    let mut res = ExpressResponse::new();\n    if !check(&req) {");
  });
});

describe("Express application middleware: errors", () => {
  const fails = (body: string, head: string, error: RegExp) => expect(() => compileApp(body, head)).toThrow(error);

  it("declares the middleware before the routes it applies to", () => {
    fails('app.get("/api/x", (req, res) => res.send("x"));\napp.use("/api", closed);', CLOSED, /declare the middleware before the routes it applies to/);
    fails('app.get("/", (req, res) => res.send("x"));\napp.use(closed);', CLOSED, /declare the middleware before the routes it applies to/);
    fails('const api = express.Router();\napi.get("/", (req, res) => res.send("x"));\napi.use(closed);\napp.use("/api", api);', CLOSED, /declare api.use before the routes of the router/);
  });

  it("refuses the other forms of app.use and router.use", () => {
    fails('app.use(express.json(), closed);\napp.get("/", (req, res) => res.send("x"));', CLOSED, /give express.json\(\), cors\(\) and morgan\(\) alone to app.use/);
    fails('app.use("/api");\napp.get("/", (req, res) => res.send("x"));', "", /expected app.use\("\/path", middleware\)/);
    fails('const api = express.Router();\napi.use("/x", closed);\napi.get("/", (req, res) => res.send("x"));\napp.use("/api", api);', CLOSED, /paths in api.use are not supported yet/);
    fails('app.use(42);\napp.get("/", (req, res) => res.send("x"));', "", /this Express middleware is not supported yet/);
  });
});

// examples/http/layers.ts runs on Node.js (real Express) and natively: responses must match.
describe.skipIf(!hasRustc())("Express application middleware: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-layers-"));
  const exe = join(dir, process.platform === "win32" ? "layers.exe" : "layers");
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
    const source = readFileSync("examples/http/layers.ts", "utf8");
    ports.native = await freePort();
    ports.node = await freePort();
    writeFileSync(join(dir, "layers-native.ts"), source.replace("app.listen(3000", `app.listen(${ports.native}`));
    writeFileSync(join(dir, "layers-node.ts"), source.replace("app.listen(3000", `app.listen(${ports.node}`));
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "layers-native.ts"), "--dev", "-o", exe]);
    expect(build.stderr).not.toMatch(/warning/);
    await Promise.all([
      start(exe, [], {}),
      start(process.execPath, ["--import", "tsx", join(dir, "layers-node.ts")],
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

  it("isolates concurrent requests across awaits and restores the outer store like Node", async () => {
    const source = readFileSync("examples/http/context.ts", "utf8");
    const nativePort = await freePort();
    const nodePort = await freePort();
    const nativeFile = join(dir, "context-native.ts");
    const nodeFile = join(dir, "context-node.ts");
    const binary = join(dir, process.platform === "win32" ? "context.exe" : "context");
    mkdirSync(join(dir, "context"));
    writeFileSync(join(dir, "context", "trace.ts"), readFileSync("examples/http/context/trace.ts"));
    writeFileSync(nativeFile, source.replace("app.listen(3000", "app.listen(" + nativePort));
    writeFileSync(nodeFile, source.replace("app.listen(3000", "app.listen(" + nodePort));
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", nativeFile, "--dev", "-o", binary]);
    expect(build.stderr).not.toMatch(/warning/);
    await Promise.all([start(binary, [], {}), start(process.execPath, ["--import", "tsx", nodeFile],
      { NODE_PATH: join(process.cwd(), "node_modules") })]);
    await Promise.all(Array.from({ length: 24 }, async (_, i) => {
      const id = "request-" + i;
      const path = i % 5 === 0 ? "/outside" : "/api/id";
      const [native, node] = await Promise.all([nativePort, nodePort].map(port =>
        request(port, "GET", path, { "x-request-id": id })));
      expect(native).toEqual(node);
      expect(native!.body).toBe(path === "/outside" ? "outside" : JSON.stringify({ before: id, nested: "inner", after: id }));
    }));
    expect((await request(nativePort, "GET", "/api/id")).body).toBe('{"before":"anonymous","nested":"inner","after":"anonymous"}');
  }, 600000);

  it("answers like Express: layers under their path, unknown paths, OPTIONS and JSON errors", async () => {
    const json = { "content-type": "application/json" };
    const cases: [string, string, Record<string, string>?, string?][] = [
      ["GET", "/"], ["GET", "/api/me"], ["GET", "/api/stats"], ["GET", "/api/nope"], ["GET", "/api"], ["GET", "/apix"],
      ["GET", "/admin/panel"], ["GET", "/admin/unknown"], ["GET", "/admin"], ["GET", "/ADMIN/panel"],
      ["GET", "/closed"], ["GET", "/closed/x"], ["GET", "/closedx"], ["OPTIONS", "/api/me"], ["HEAD", "/api/me"],
      ["POST", "/"], ["POST", "/api/me", json, "{ bad"], ["DELETE", "/closed"],
    ];
    for (const [method, path, headers, body] of cases) {
      const [a, b] = await Promise.all([request(ports.native, method, path, headers, body), request(ports.node, method, path, headers, body)]);
      expect(a, `${method} ${path}`).toEqual(b);
    }
    expect((await request(ports.native, "GET", "/admin/unknown")).status).toBe(403);
    expect((await request(ports.native, "GET", "/api/me")).body).toBe('{"id":1,"name":"Ada","channel":"web"}');
  });
});
