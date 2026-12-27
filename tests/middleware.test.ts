// Express route middleware: functions run before a route handler, next(), early
// replies, and the fields of the request declared by the Express augmentation.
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
const HEAD = 'import express, { type NextFunction, type Request, type Response } from "express";\n';
const USER = "interface AuthUser {\n  id: int;\n  name: string;\n}\n" +
  "declare global {\n  namespace Express {\n    interface Request {\n      user?: AuthUser;\n    }\n  }\n}\n";
const SIGN_IN = 'function authenticate(req: Request, res: Response, next: NextFunction): void {\n  req.user = { id: 1, name: "Ada" };\n  next();\n}\n';
const compileApp = (body: string, head = "") => compileProject(HEAD + head + "\nconst app = express();\n" + body + "\napp.listen(3000);\n");

describe("Express middleware", () => {
  it("passes caught errors to a named handler with its own parameter names", () => {
    const p = compileApp(`
      app.get("/fail", (req, res, next) => {
        try { throw new Error("bad"); } catch (reason) { return next(reason); }
      });
      app.use(report);
    `, `function report(err: Error, request: Request, reply: Response, forward: NextFunction): void {
      reply.status(422).json({ message: err.message, path: request.path });
    }`);
    expect(p.rust).toContain('RustTsError::new("Error", String::from("bad"))');
    expect(p.rust).toContain("res.status(422).json");
    expect(p.rust).toContain("incoming.path()");
    expect(p.rust).not.toContain("fn report(");
  });

  it("dispatches application middleware errors and skips earlier error handlers", () => {
    const p = compileApp(`
      app.use((err, req, res, next) => res.status(409).send(err.message));
      app.use((req, res, next) => next(new RangeError("outside")));
      app.get("/", (req, res) => res.send("ok"));
      app.use((err, req, res, next) => res.status(400).send(err.message));
    `);
    expect(p.rust).not.toContain("status(409)");
    expect(p.rust).toContain("res.status(400).send");
    expect(p.rust).toContain("return false;");
  });

  it("fails closed when no following error middleware is registered", () => {
    const p = compileApp('app.get("/", (req, res, next) => next(new Error("private")));');
    expect(p.rust).toContain("res.internal_error();");
  });

  it("accepts a local error handler stored in a constant", () => {
    const p = compileApp(`
      const report = (err: Error, req: Request, res: Response, next: NextFunction) => {
        res.status(422).send(err.message);
      };
      app.get("/", (req, res, next) => next(new Error("bad")));
      app.use(report);
    `);
    expect(p.rust).toContain("res.status(422).send");
    expect(p.rust).not.toContain("let report");
  });

  it("does not silently reuse a middleware with a different error destination", () => {
    expect(() => compileApp(`
      app.get("/a", check, (req, res) => res.send("ok"));
      app.use((err, req, res, next) => res.status(400).send(err.message));
      app.get("/b", check, (req, res) => res.send("ok"));
    `, 'function check(req: Request, res: Response, next: NextFunction) { next(new Error("bad")); }'))
      .toThrow(/different handlers/);
  });

  it("turns a middleware into a function that returns true where it calls next()", () => {
    const p = compileApp('app.get("/me", authenticate, (req, res) => {\n  res.send(req.user!.name);\n});', USER + SIGN_IN);
    expect(p.rust).toContain("struct ExpressRequest {\n    #[allow(dead_code)]\n    user: Option<AuthUser>,\n}");
    expect(p.rust).toContain('fn authenticate(req: &mut ExpressRequest) -> bool {\n    req.user = Some(AuthUser { id: 1, name: String::from("Ada") });\n    true\n}');
    expect(p.rust).toContain("async fn get_me() -> ExpressResponse {\n    let mut res = ExpressResponse::new();\n" +
      "    let mut req: ExpressRequest = ExpressRequest { user: None };\n    if !authenticate(&mut req) {\n        return res;\n    }\n" +
      "    res.send(&req.user.as_ref().expect(\"TypeError: Cannot read properties of undefined (reading 'name')\").name);\n    res\n}");
  });

  it("stops the request where the middleware replies or returns", () => {
    const p = compileApp('app.get("/", guard, (req, res) => res.send("ok"));', USER +
      'function guard(req: Request, res: Response, next: NextFunction): void {\n  if (req.user!.id < 0) {\n    return;\n  }\n' +
      '  if (req.user!.id === 0) {\n    return res.status(403).json({ message: "Forbidden" });\n  }\n  next();\n}\n');
    expect(p.rust).toContain("fn guard(req: &ExpressRequest, res: &mut crate::ExpressResponse) -> bool {");
    expect(p.rust).toContain('        res.status(403).json(&serde_json::json!({ "message": "Forbidden" }));\n        return false;\n');
    expect(p.rust).toContain("    true\n}");
    expect(p.rust).toContain("    if !guard(&req, &mut res) {\n        return res;\n    }");
  });

  it("returns false after a middleware that falls off its end", () => {
    const p = compileApp('app.get("/", only, (req, res) => res.send("ok"));', USER +
      'function only(req: Request, res: Response, next: NextFunction): void {\n  if (req.user!.name === "Ada") {\n    next();\n  } else {\n    res.status(401).send("no");\n  }\n}\n');
    expect(p.rust).toContain('    if req.user.as_ref().expect("TypeError: Cannot read properties of undefined (reading \'name\')").name == "Ada" {\n' +
      "        return true;\n    } else {\n        res.status(401).send(\"no\");\n    }\n    false\n}");
  });

  it("turns `return next()` anywhere and `next(); return;` into return true", () => {
    const p = compileApp('app.get("/", pick, (req, res) => res.send("ok"));', USER +
      "function pick(req: Request, res: Response, next: NextFunction): void {\n  for (const n of [1, 2]) {\n    if (req.user!.id === n) {\n      return next();\n    }\n  }\n" +
      '  if (req.user!.id === 3) {\n    next();\n    return;\n  }\n  res.status(403).send("no");\n}\n');
    expect(p.rust.match(/return true;/g)).toHaveLength(2);
    expect(p.rust).toContain('    res.status(403).send("no");\n    false\n}');
  });

  it("makes one function of a factory, its arguments first", () => {
    const p = compileApp('app.get("/a", authenticate, requireName("Ada"), (req, res) => res.send("a"));\n' +
      'app.get("/b", authenticate, requireName("Bob"), (req, res) => res.send("b"));', USER + SIGN_IN +
      "// Only one user.\nfunction requireName(name: string) {\n  return (req: Request, res: Response, next: NextFunction) => {\n" +
      '    if (req.user!.name !== name) {\n      return res.status(403).send("no");\n    }\n    next();\n  };\n}\n');
    expect(p.rust).toContain("// Only one user.\nfn require_name(name: &str, req: &ExpressRequest, res: &mut crate::ExpressResponse) -> bool {");
    expect(p.rust).toContain('    if !require_name("Ada", &req, &mut res) {');
    expect(p.rust).toContain('    if !require_name("Bob", &req, &mut res) {');
    expect(p.rust.match(/fn require_name/g)).toHaveLength(1);
  });

  it("awaits an async middleware and makes its handler async", () => {
    const p = compileApp('app.get("/", closed, (req, res) => res.send("never"));',
      'async function closed(req: Request, res: Response, next: NextFunction): Promise<void> {\n  res.status(503).send("closed");\n}\n');
    expect(p.rust).toContain("async fn closed(res: &mut crate::ExpressResponse) -> bool {");
    expect(p.rust).toContain("    if !closed(&mut res).await {\n        return res;\n    }");
    expect(p.rust).not.toContain("ExpressRequest");
  });

  it("accepts async factories and async arrows written in place", () => {
    const p = compileApp('app.get("/", async (req, res, next) => {\n  next();\n}, tagged("x"), (req, res) => res.send("ok"));',
      'function tagged(tag: string) {\n  return async (req: Request, res: Response, next: NextFunction) => {\n    console.log(tag);\n    next();\n  };\n}\n');
    expect(p.rust).toContain("async fn get_root_middleware1() -> bool {\n    true\n}");
    expect(p.rust).toContain("async fn tagged(tag: &str) -> bool {");
    expect(p.rust).toContain('    if !get_root_middleware1().await {\n        return res;\n    }\n    if !tagged("x").await {');
  });

  it("declares a middleware written in place before its handler", () => {
    const p = compileApp('// Guests.\napp.get("/guest", (req, res, next) => {\n  req.user = { id: 0, name: "Guest" };\n  next();\n}, (req, res) => {\n  res.send(req.user!.name);\n});', USER);
    expect(p.rust).toContain("fn get_guest_middleware(req: &mut ExpressRequest) -> bool {\n");
    expect(p.rust).toContain("}\n\n// Guests.\nasync fn get_guest() -> ExpressResponse {");
  });

  it("runs the middleware of router routes", () => {
    const p = compileApp('const api = express.Router();\napi.get("/me", authenticate, (req, res) => res.send(req.user!.name));\napp.use("/api", api);', USER + SIGN_IN);
    expect(p.rust).toContain("async fn get_api_me() -> ExpressResponse {\n    let mut res = ExpressResponse::new();\n    let mut req: ExpressRequest");
    expect(p.rust).toContain('.route("/api/me", express_route(get(get_api_me), "GET,HEAD"))');
  });

  it("names the request of a handler that does not declare it", () => {
    const p = compileApp('app.get("/", authenticate, (_req, res) => res.send("ok"));\napp.get("/b", authenticate, (request, res) => res.send(request.user!.name));', USER + SIGN_IN);
    expect(p.rust).toContain("    let mut _req: ExpressRequest = ExpressRequest { user: None };\n    if !authenticate(&mut _req) {");
    expect(p.rust).toContain("    let mut request: ExpressRequest = ExpressRequest { user: None };\n    if !authenticate(&mut request) {");
  });

  it("drops the request of an application that never creates one", () => {
    const p = compileApp('app.get("/", (req, res) => res.send("ok"));', USER);
    expect(p.rust).not.toContain("ExpressRequest");
  });

  it("reads and writes the fields of an optional value with !", () => {
    const p = compileApp('app.get("/", (req, res, next) => {\n  req.user = { id: 1, name: "Ada" };\n  req.user!.name = "Grace";\n  next();\n}, (req, res) => res.send(req.user!.name));', USER);
    expect(p.rust).toContain("    req.user.as_mut().expect(\"TypeError: Cannot read properties of undefined (reading 'name')\").name = String::from(\"Grace\");");
  });
});

describe("Express middleware: errors", () => {
  const fails = (body: string, head: string, error: RegExp) => expect(() => compileApp(body, head)).toThrow(error);

  it("supports next() without an error, at the end of the middleware", () => {
    fails('app.get("/", (req, res, next) => next(1), (req, res) => res.send("ok"));', "", /next\(error\) expects/);
    fails('app.get("/", (req, res, next) => {\n  next();\n  console.log("after");\n}, (req, res) => res.send("ok"));', "", /call next\(\) at the end of the middleware/);
    fails('app.get("/", (req, res, next) => {\n  const go = next;\n  go();\n}, (req, res) => res.send("ok"));', "", /call next\(\) to run the rest of the route/);
  });

  it("reads only the fields of the augmentation", () => {
    fails('app.get("/", (req, res, next) => {\n  console.log(req.ip);\n  next();\n}, (req, res) => res.send("ok"));', USER, /only reads and sets the fields of the Request augmentation/);
    fails('app.get("/", (req, res, next) => {\n  console.log(req.ip);\n  next();\n}, (req, res) => res.send("ok"));', "", /declare the fields that middleware sets on the request/);
  });

  it("checks the augmentation", () => {
    fails('app.get("/", (req, res) => res.send("ok"));', "declare global {\n  namespace Express {\n    interface Request {\n      user: string;\n    }\n  }\n}\n", /make `user` optional/);
    fails('app.get("/", (req, res) => res.send("ok"));', "declare global {\n  namespace Express {\n    interface Request {\n      path?: string;\n    }\n  }\n}\n", /`path` is a property of Express's Request/);
    expect(() => compileProject(USER + "console.log(1);\n")).toThrow(/the Request augmentation needs an Express application/);
    fails('app.get("/", (req, res) => res.send("ok"));', "declare global {\n  interface Window {\n    x?: string;\n  }\n}\n", /declare global only supports the fields of Express's Request/);
  });

  it("calls factories with literal arguments", () => {
    const factory = 'function role(name: string) {\n  return (req: Request, res: Response, next: NextFunction) => {\n    console.log(name);\n    next();\n  };\n}\n';
    fails('const name = "x";\napp.get("/", role(name), (req, res) => res.send("ok"));', factory, /the arguments of a middleware factory are literals yet/);
    fails('app.get("/", role, (req, res) => res.send("ok"));', factory, /`role` makes a middleware: call it/);
    fails('app.get("/", role("a", "b"), (req, res) => res.send("ok"));', factory, /role expects 1 argument/);
    fails('app.get("/", authenticate(), (req, res) => res.send("ok"));', USER + SIGN_IN, /`authenticate` is not a middleware factory/);
  });

  it("refuses other middleware and shared variables", () => {
    fails('app.get("/", express.json(), (req, res) => res.send("ok"));', "", /this Express middleware is not supported yet/);
    fails('let count = 0;\napp.get("/", (req, res, next) => {\n  count++;\n  next();\n}, (req, res) => res.send("ok"));', "", /a middleware cannot use `count` yet/);
    fails('app.get("/", (req, res, next) => {\n  return 5;\n}, (req, res) => res.send("ok"));', "", /a middleware returns no value/);
    fails('app.get("/", (req) => {\n  console.log("x");\n}, (req, res) => res.send("ok"));', "", /neither replies nor calls next/);
  });

  it("supports ! only before a field of an optional value", () => {
    fails('app.get("/", authenticate, (req, res) => res.json(req.user!));', USER + SIGN_IN, /non-null assertion ! is only supported before a field access/);
    fails('const a: AuthUser = { id: 1, name: "Ada" };\nconsole.log(a!.id);', USER, /applies to an optional value/);
  });
});

// examples/http/middleware.ts runs on Node.js (real Express) and natively: responses must match.
describe.skipIf(!hasRustc())("Express middleware: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-middleware-"));
  const exe = join(dir, process.platform === "win32" ? "middleware.exe" : "middleware");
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

  async function request(port: number, method: string, path: string) {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { method });
    const kept = [...r.headers].filter(([k]) => !["date", "connection", "keep-alive", "etag"].includes(k));
    return { status: r.status, headers: Object.fromEntries(kept), body: await r.text() };
  }

  beforeAll(async () => {
    const source = readFileSync("examples/http/middleware.ts", "utf8");
    ports.native = await freePort();
    ports.node = await freePort();
    writeFileSync(join(dir, "middleware-native.ts"), source.replace("app.listen(3000", `app.listen(${ports.native}`));
    writeFileSync(join(dir, "middleware-node.ts"), source.replace("app.listen(3000", `app.listen(${ports.node}`));
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "middleware-native.ts"), "--dev", "-o", exe]);
    expect(build.stderr).not.toMatch(/warning/);
    await Promise.all([
      start(exe, [], {}),
      start(process.execPath, ["--import", "tsx", join(dir, "middleware-node.ts")],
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

  it("answers like Express: next(), early replies, factories and router routes", async () => {
    const cases: [string, string][] = [
      ["GET", "/me"], ["GET", "/editor"], ["GET", "/admin"], ["GET", "/closed"], ["GET", "/guest"],
      ["GET", "/reports/summary"], ["HEAD", "/me"], ["OPTIONS", "/admin"], ["POST", "/me"], ["GET", "/nope"],
      ["GET", "/missing"], ["GET", "/private"], ["GET", "/unhandled"],
    ];
    for (const [method, path] of cases) {
      const [a, b] = await Promise.all([request(ports.native, method, path), request(ports.node, method, path)]);
      expect(a, `${method} ${path}`).toEqual(b);
    }
    expect((await request(ports.native, "GET", "/admin")).status).toBe(403);
    expect((await request(ports.native, "GET", "/private")).status).toBe(401);
    expect((await request(ports.native, "GET", "/missing")).status).toBe(404);
    const unhandled = await request(ports.native, "GET", "/unhandled");
    expect(unhandled.status).toBe(500);
    expect(unhandled.body).not.toContain("private detail");
    expect((await request(ports.native, "GET", "/editor")).body).toBe("Welcome, Ada");
  });
});
