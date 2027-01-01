// The errors that routes and middleware throw reach app.use((err, req, res, next) => ...) (src/codegen/expressThrown.ts), compared with Node.js.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileProject } from "../src/compiler.js";
import { CompileError } from "../src/diagnostics.js";
import { hasRustc } from "./helpers.js";

const root = join(import.meta.dirname, "..");
const run = promisify(execFile);
const freePort = () => new Promise<number>(resolve => {
  const s = createServer().listen(0, () => { const { port } = s.address() as { port: number }; s.close(() => resolve(port)); });
});

const HEAD = 'import express, { type NextFunction, type Request, type Response } from "express";\n';
const STRICT = 'function strict(n: int): int { if (n > 3) throw new RangeError("big " + n); return n; }\n';
const HANDLER = "app.use((err: Error, req: Request, res: Response, next: NextFunction) => {\n  res.status(500).json({ name: err.name, message: err.message });\n});\n";
const app = (body: string, head = STRICT, handler = HANDLER) =>
  HEAD + head + "const app = express();\n" + body + "\n" + handler + "app.listen(3000);\n";
const rust = (source: string) => compileProject(source).rust;
const message = (source: string): string => {
  try { rust(source); } catch (e) { if (e instanceof CompileError) return e.message; throw e; }
  return "compiled";
};

/** The places where an error can start, and the handlers that read the reply or throw. */
const PLACES = `${HEAD}
interface HttpError extends Error { status?: int }
const fail = (status: int, text: string): HttpError => Object.assign(new Error(text), { status });
${STRICT}
function apply(f: (n: int) => int, n: int): int { return f(n); }
function makeCheck(max: int): (n: int) => int { return n => { if (n > max) throw new Error("over " + max); return n; }; }
function* count(to: int): Generator<int> { for (let i = 0; i < to; i++) { if (i === 3) throw new Error("gen"); yield i; } }
async function slow(id: string): Promise<string> {
  await new Promise<void>(r => setTimeout(r, 1));
  if (id === "0") throw fail(409, "slow zero");
  return "slow " + id;
}
const app = express();
let hits: int = 0;
let names: string[] = [];
function need(max: int) { return (req: Request, res: Response, next: NextFunction) => { res.set("X-Need", "" + max); if (req.path.length > max) throw new Error("long path"); next(); }; }
async function gate(req: Request, res: Response, next: NextFunction): Promise<void> {
  const word = await slow((req.query.id as string | undefined) ?? "1");
  if (word === "slow 5") { res.status(403).send("no five"); return; }
  next();
}
app.get("/need/:id", need(8), (req, res) => { res.json(strict(req.params.id.length)); });
app.get("/gate", gate, (req, res) => { res.send("open"); });
app.get("/arrow", (req, res) => { const f = (n: int): int => { if (n > 1) throw new Error("local"); return n; }; res.json(f(1) + f(2)); });
app.get("/map", (req, res) => { res.json([1, 2, 9].map(n => strict(n))); });
app.get("/named", (req, res) => { res.json([1, 2, 9].map(strict)); });
app.get("/apply", (req, res) => { res.json(apply(strict, 9)); });
app.get("/made", (req, res) => { const c = makeCheck(2); res.json(c(5)); });
app.get("/gen", (req, res) => { let t = 0; for (const i of count(5)) t += i; res.json(t); });
app.get("/all", async (req, res) => { const [a, b] = await Promise.all([slow("1"), slow("0")]); res.send(a + b); });
app.get("/shared/:id", async (req, res) => {
  hits++;
  const text = await slow(req.params.id);
  names.push(text);
  res.json({ text, hits, count: names.length });
});
app.get("/switch/:n", (req, res) => {
  switch (req.params.n.length) { case 1: throw new TypeError("one"); case 2: return res.send("two"); default: res.send("more"); }
});
app.get("/caught", (req, res) => { try { strict(9); } catch (e) { return res.send("caught " + e.message); } res.send("no"); });
app.get("/finally", (req, res) => { try { strict(9); } finally { hits += 10; } res.send("no"); });
app.get("/header", (req, res) => { res.set("X-Before", "1"); res.status(202); strict(7); res.send("no"); });
app.get("/sent", (req, res) => { res.send("first " + res.headersSent); strict(7); });
app.get("/next", (req, res, next) => { if (req.query.a === "1") return next(new Error("given")); strict(8); res.send("no"); });
app.get("/twice", (req, res) => { throw new Error("twice"); });
app.get("/last", (req, res) => { throw new Error("last"); });
const router = express.Router();
router.get("/in/:id", (req, res) => { if (req.params.id === "0") throw fail(410, "gone"); res.send("in"); });
app.use("/r", router);
app.use((err: HttpError, req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(err);
  if (err.message === "twice") throw new Error("from the handler");
  if (err.message === "last") return next(err);
  res.status(err.status ?? 500).json({ name: err.name, error: err.message, path: req.path, url: req.url });
});
app.use((err: HttpError, req: Request, res: Response, next: NextFunction) => {
  if (err.message === "last") throw new Error("nobody");
  res.status(503).send("second " + err.message);
});
app.get("/after", (req, res) => { throw new Error("after"); });
app.listen(Number(process.env.PORT ?? "3000"), () => console.log("ready"));
`;
const PLACE_PATHS = ["/need/1", "/need/12345", "/need/123456789", "/gate", "/gate?id=0", "/gate?id=5", "/arrow", "/map", "/named", "/apply", "/made", "/gen", "/all", "/shared/1", "/shared/0",
  "/finally", "/shared/2", "/switch/1", "/switch/12", "/switch/123", "/caught", "/header", "/sent", "/next", "/next?a=1", "/twice", "/last", "/r/in/1", "/r/in/0", "/after"];

/** Routes and a middleware of a module, whose handler is in the file of the application. */
const MODULES = {
  "errors.ts": "export interface HttpError extends Error { status?: int }\nexport function fail(status: int, text: string): HttpError { return Object.assign(new Error(text), { status }); }\n",
  "service.ts": 'import { fail } from "./errors";\nexport async function load(id: string): Promise<string> {\n  await new Promise<void>(r => setTimeout(r, 1));\n  if (id === "0") throw fail(404, "nothing");\n  return "item " + id;\n}\n',
  "routes.ts": `${HEAD}import { load } from "./service";\n${"// Further in its file than the error handler in the other.\n".repeat(20)}
function key(req: Request, res: Response, next: NextFunction) { if (req.query.key === "bad") throw new Error("bad key"); next(); }
export async function show(req: Request, res: Response): Promise<void> { res.json({ item: await load(req.params.id) }); }
const router = express.Router();
router.use(key);
router.get("/items/:id", show);
router.get("/given", (req, res, next) => next(new Error("given")));
export default router;
`,
  "main.ts": `${HEAD}import routes from "./routes";\nimport { type HttpError } from "./errors";
const app = express();
app.use("/api", routes);
app.use((err: HttpError, req: Request, res: Response, next: NextFunction) => {
  res.status(err.status ?? 500).json({ error: err.message, path: req.path });
});
app.listen(Number(process.env.PORT ?? "3000"), () => console.log("ready"));
`,
};

describe("error handlers in Rust", () => {
  it("runs the handler where the route fails", () => {
    const code = rust(app('app.get("/", (req, res) => {\n  res.json(strict(9));\n  // The end.\n});'));
    expect(code).toContain("fn strict(n: i32) -> Result<i32, crate::RustTsError> {");
    expect(code).toContain("if let Err(__express_error1) = attempt {\n        res.status(500).json(");
    expect(code).toContain("        // The end.\n        Ok(())\n    };");
  });

  it("leaves the routes that cannot fail as they were", () => {
    const route = 'app.get("/a/:id", (req, res) => {\n  const text = label(req.params.id);\n  res.send(text);\n  // The end.\n});';
    const head = "function label(s: string): string { return s.replace(\"a\", \"b\"); }\n";
    const body = (code: string) => code.slice(code.indexOf("async fn get_a_id"), code.indexOf("fn main"));
    const handler = "app.use((err: Error, req: Request, res: Response, next: NextFunction) => {\n  total++;\n  res.status(500).send(req.path + total);\n});\n";
    expect(body(rust("let total: int = 0;\n" + app(route, head, handler)))).toBe(body(rust("let total: int = 0;\n" + app(route, head, ""))));
  });

  it("keeps the type of a function that is also used as a value", () => {
    const code = rust(app('app.get("/", (req, res) => { const f = req.path.length > 50 ? strict : loose; res.json(f(9) + strict(1)); });',
      STRICT + "function loose(n: int): int { return n; }\n"));
    expect(code).toContain("fn strict(n: i32) -> i32 {");
  });

  it("answers with the 500 page where no try can catch the error yet, which a try still refuses", () => {
    const head = STRICT + "class Keeper { constructor(private f: (n: int) => int) {} run(n: int): int { return this.f(n); } }\n";
    const route = (body: string) => app(`app.get("/", (req, res) => { ${body} });`, head);
    const kept = "const late: string[] = []; setTimeout(() => { late.push(\"a\" + strict(9)); }, 1); res.json(strict(1));";
    expect(message(route(kept))).toBe("compiled");
    expect(message(route(`try { ${kept} } catch (e) { res.send(e.message); }`))).toContain("cannot be caught yet");
  });

  it("explains what a handler cannot read", () => {
    expect(message(HEAD + 'const app = express();\nlet failures: int = 0;\napp.use((req, res, next) => { if (req.path === "/x") throw new Error("x"); next(); });\n' +
      'app.get("/", (req, res) => { res.send("ok"); });\n' + HANDLER.replace("  res", "  failures++;\n  res") + "app.listen(3000);\n"))
      .toContain("the error handler gets the errors of a middleware: it cannot use `failures` yet");
  });
});

describe.skipIf(!hasRustc())("error handlers: Node and native", () => {
  let dir = "", nodeDir = "";
  const servers: ChildProcess[] = [];
  const start = async (command: string, args: string[]) => {
    const port = await freePort();
    const child = spawn(command, args, { cwd: root, env: { ...process.env, PORT: String(port), NODE_ENV: "production" }, stdio: ["ignore", "pipe", "pipe"] });
    servers.push(child);
    let errors = "";
    child.stderr!.on("data", data => { errors += data; });
    await new Promise((resolve, reject) => { child.stdout!.once("data", resolve); child.once("exit", code => reject(new Error(`exit ${code}: ${errors}`))); });
    return async (path: string) => {
      const r = await fetch(`http://127.0.0.1:${port}${path}`);
      const headers = ["content-type", "content-security-policy", "x-need", "x-before"].map(name => r.headers.get(name));
      return [path, r.status, ...headers, await r.text()];
    };
  };
  const build = (source: string, exe: string) => run(process.execPath, ["--import", "tsx", "src/index.ts", "build", source, "--dev", "-o", exe], { cwd: root });
  const compare = async (exe: string, source: string, paths: string[]) => {
    const [native, node] = await Promise.all([start(join(dir, exe), []), start(process.execPath, ["--require", join(dir, "rejections.cjs"), "--import", "tsx", source])]);
    for (const path of paths) expect(await native(path)).toEqual(await node(path));
    return native;
  };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "rust-ts-handlers-"));
    // Node.js finds express from a folder of the project.
    mkdirSync(join(root, "node_modules", ".cache"), { recursive: true });
    nodeDir = mkdtempSync(join(root, "node_modules", ".cache", "rust-ts-handlers-"));
    writeFileSync(join(nodeDir, "places.ts"), PLACES);
    for (const [name, text] of Object.entries(MODULES)) writeFileSync(join(nodeDir, name), text);
    // Express 4, with what Express 5 does of the promise of a handler.
    writeFileSync(join(dir, "rejections.cjs"), `const Layer = require(${JSON.stringify(join(root, "node_modules/express/lib/router/layer.js"))});
Layer.prototype.handle_request = function (req, res, next) {
  if (this.handle.length > 3) return next();
  try { const r = this.handle(req, res, next); if (r && typeof r.then === "function") r.then(null, next); } catch (e) { next(e); }
};\n`);
    for (const [source, exe] of [["examples/http/errorHandler.ts", "example.exe"], [join(nodeDir, "places.ts"), "places.exe"], [join(nodeDir, "main.ts"), "modules.exe"]] as const)
      expect((await build(source, join(dir, exe))).stderr).not.toContain("warning");
  }, 600_000);
  afterAll(async () => {
    for (const s of servers) if (s.exitCode === null) await new Promise(resolve => { s.once("exit", resolve); s.kill(); });
    rmSync(dir, { recursive: true, force: true });
    rmSync(nodeDir, { recursive: true, force: true });
  });

  it("answers as Express does: the example", async () => {
    const native = await compare("example.exe", "examples/http/errorHandler.ts", ["/orders/7", "/orders/9", "/orders/8?key=bad", "/orders/7/price", "/orders/9/price", "/ids", "/ids?list=nope", "/orders/8"]);
    expect((await native("/orders/9")).slice(0, 2)).toEqual(["/orders/9", 404]);
  }, 120_000);

  it("answers as Express does: every place where an error starts", async () => {
    const native = await compare("places.exe", join(nodeDir, "places.ts"), PLACE_PATHS);
    expect((await native("/all")).slice(0, 2)).toEqual(["/all", 409]);
  }, 120_000);

  it("answers as Express does: routes in modules", async () => {
    await compare("modules.exe", join(nodeDir, "main.ts"), ["/api/items/1", "/api/items/0", "/api/given", "/api/items/1?key=bad"]);
  }, 120_000);
});
