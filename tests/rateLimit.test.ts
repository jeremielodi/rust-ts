// express-rate-limit 6 (src/codegen/expressRateLimit.ts): the options read by the compiler,
// compared with what rateLimit() itself resolves and prints for the same options, the
// options and uses it refuses, then examples/http/limits.ts compared with Express under
// Node.js: the counts, the headers, the replies past the limit and the warnings.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import rateLimit from "express-rate-limit";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { compileProject } from "../src/compiler.js";
import { CompileError } from "../src/diagnostics.js";
import { hasRustc } from "./helpers.js";

const run = promisify(execFile);
const header = 'import express from "express";\nimport rateLimit from "express-rate-limit";\n\nconst app = express();\n';
const route = 'app.get("/", (req, res) => {\n  res.json({});\n});\napp.listen(3000);\n';
const compileApp = (body: string) => compileProject(header + body + "\n" + route);

function errorOf(compile: () => unknown): CompileError {
  try {
    compile();
  } catch (error) {
    if (error instanceof CompileError) return error;
    throw error;
  }
  throw new Error("a compile error was expected");
}

/** Writes the files in a temporary folder, then compiles its main.ts. */
function compileFiles(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "rust-ts rate limit "));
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

interface Config {
  windowMs: unknown;
  max: unknown;
  message: unknown;
  statusCode: unknown;
  legacyHeaders: unknown;
  standardHeaders: unknown;
  validate: unknown;
}

/** The limiter that the compiler makes of `rateLimit(options)`: its settings, and the warnings it prints when it starts. */
function compiled(options: string) {
  const rust = compileApp(`const limiter = rateLimit(${options});\napp.use(limiter);`).rust;
  const start = rust.indexOf("static LIMITER: LazyLock<ExpressRateLimit>");
  const builder = rust.slice(start, rust.indexOf(");\n", rust.indexOf("ExpressRateLimit::new()", start)));
  const config: Config = { windowMs: 60000, max: 5, message: "Too many requests, please try again later.", statusCode: 429,
    legacyHeaders: true, standardHeaders: false, validate: true };
  const warnings: string[] = [];
  for (const [, name, arg] of builder.matchAll(/\.(\w+)\(((?:"(?:[^"\\]|\\.)*")|[^()"]*)\)/g)) {
    if (name === "window_ms") config.windowMs = Number(arg);
    else if (name === "max") config.max = Number(arg);
    else if (name === "message") config.message = JSON.parse(arg!);
    else if (name === "json_message") config.message = JSON.parse(JSON.parse(arg!) as string);
    else if (name === "status_code") config.statusCode = Number(arg);
    else if (name === "legacy_headers") config.legacyHeaders = arg === "true";
    else if (name === "standard_headers") config.standardHeaders = JSON.parse(arg!);
    else if (name === "validate") config.validate = arg === "true";
    else if (name === "draft_polli_ratelimit_headers") { if (config.validate) warnings.push("WRN_ERL_DEPRECATED_DRAFT_POLLI_HEADERS"); }
    else if (name !== "new") throw new Error("unexpected call " + name);
  }
  return { config, warnings };
}

/** What rateLimit() resolves for the same options (the init of a store gets it), and what it prints. */
function actual(options: string) {
  const warnings: string[] = [];
  const spy = vi.spyOn(console, "warn").mockImplementation((error: { code: string }) => { warnings.push(error.code); });
  try {
    const [value] = new Function(`return [${options}];`)() as [Record<string, unknown> | undefined];
    let resolved: Record<string, unknown> = {};
    const store = {
      init: (o: Record<string, unknown>) => { resolved = o; },
      increment: async () => ({ totalHits: 1, resetTime: undefined }),
      decrement: async () => {},
      resetKey: async () => {},
    };
    rateLimit({ ...value, store });
    const { windowMs, max, message, statusCode, legacyHeaders, standardHeaders, validate } = resolved;
    return { config: { windowMs, max, message, statusCode, legacyHeaders, standardHeaders, validate } as Config, warnings };
  } finally {
    spy.mockRestore();
  }
}

const ACCEPTED = [
  "",
  "{}",
  "{ windowMs: 15 * 60 * 1000, max: 100, standardHeaders: true, legacyHeaders: false }",
  '{ windowMs: 60 * 60 * 1000, max: 5, message: { error: "Too many login attempts" } }',
  "{ max: 0 }",
  '{ max: 3, standardHeaders: "draft-7", message: "Slow down", statusCode: 503 }',
  '{ standardHeaders: "draft-6", headers: false }',
  "{ headers: false, legacyHeaders: true }",
  "{ standardHeaders: false, legacyHeaders: true, validate: false, draft_polli_ratelimit_headers: true }",
  "{ draft_polli_ratelimit_headers: true }",
  '{ draft_polli_ratelimit_headers: false, requestPropertyName: "limit", skipFailedRequests: false, skipSuccessfulRequests: false }',
  '{ message: ["slow", "down", 1.5, true] }',
  '{ message: { nested: { list: [1, 2], "2": "two" }, a: -1 } }',
  "{ windowMs: 2147483647, max: 9007199254740991 }",
  '{ message: "Trop de requêtes — réessayez" + " plus tard" }',
  "{ windowMs: 1000 * 60 / 2, max: 10 % 7, statusCode: 400 + 29 }",
];

const RANGE = "rateLimit expects an integer from 1 to 2147483647 (milliseconds) for windowMs";
const REFUSED: [string, string][] = [
  ["{ windowMs: 0 }", RANGE],
  ["{ windowMs: 1.5 }", RANGE],
  ['{ windowMs: "60000" }', RANGE],
  ["{ windowMs: 2147483648 }", RANGE],
  ["{ max: -1 }", "rateLimit expects an integer from 0 for max"],
  ["{ max: 2.5 }", "rateLimit expects an integer from 0 for max"],
  ["{ max: (req) => 5 }", "functions in the options of rateLimit are not supported yet"],
  ["{ message: 42 }", "rateLimit expects a string or an object for message"],
  ["{ message: true }", "rateLimit expects a string or an object for message"],
  ["{ statusCode: 99 }", "rateLimit expects an HTTP status code from 100 to 999 for statusCode"],
  ["{ statusCode: 1000 }", "rateLimit expects an HTTP status code from 100 to 999 for statusCode"],
  ['{ legacyHeaders: "yes" }', "rateLimit expects true or false for legacyHeaders"],
  ["{ headers: 1 }", "rateLimit expects true or false for headers"],
  ['{ standardHeaders: "draft-8" }', 'rateLimit expects true, false, "draft-6" or "draft-7" for standardHeaders'],
  ["{ validate: { xForwardedForHeader: false } }", "rateLimit expects true or false for validate"],
  ["{ requestPropertyName: 1 }", "rateLimit expects a string for requestPropertyName"],
  ["{ skipFailedRequests: true }", "the option skipFailedRequests of rateLimit is not supported yet"],
  ["{ skipSuccessfulRequests: true }", "the option skipSuccessfulRequests of rateLimit is not supported yet"],
  ['{ keyGenerator: (req) => "key" }', "the option keyGenerator of rateLimit is not supported yet"],
  ["{ handler: (req, res) => {} }", "the option handler of rateLimit is not supported yet"],
  ["{ skip: () => false }", "the option skip of rateLimit is not supported yet"],
  ["{ store: undefined }", "the option store of rateLimit is not supported yet"],
  ["{ onLimitReached: () => {} }", "the option onLimitReached of rateLimit is not supported yet"],
  ["{ requestWasSuccessful: () => true }", "the option requestWasSuccessful of rateLimit is not supported yet"],
  ["{ limit: 5 }", "rateLimit has no option limit"],
  ["{ max: 5 * window }", "the options of rateLimit are literals yet"],
];

describe("express-rate-limit: the options", () => {
  it.each(ACCEPTED)("resolves rateLimit(%s) as express-rate-limit does", options => {
    expect(compiled(options)).toEqual(actual(options));
  });

  it.each(REFUSED)("refuses rateLimit(%s)", (options, message) => {
    expect(errorOf(() => compileApp(`const window = 60000;\nconst limiter = rateLimit(${options});\napp.use(limiter);`)).message).toBe(message);
  });

  it("refuses what it cannot translate", () => {
    expect(errorOf(() => compileApp("let limiter = rateLimit();\napp.use(limiter);")).message).toBe("declare the rate limiter with const");
    expect(errorOf(() => compileApp("app.use(rateLimit);")).message).toBe("`rateLimit` makes a rate limiter: call it");
    expect(errorOf(() => compileApp("const options = { max: 5 };\napp.use(rateLimit(options));")).message).toBe("expected rateLimit() or rateLimit({ ... })");
    expect(errorOf(() => compileApp("app.use(rateLimit({}, {}));")).message).toBe("expected rateLimit() or rateLimit({ ... })");
    expect(errorOf(() => compileApp("const limiter = rateLimit();\nconsole.log(limiter);\napp.use(limiter);")).message)
      .toBe("`limiter` is a rate limiter: it can only be given to app.use(...) and to the routes");
    expect(errorOf(() => compileApp('const limiter = rateLimit();\napp.get("/reset", (req, res) => {\n  limiter.resetKey("::1");\n  res.send("ok");\n});')).message)
      .toBe("`limiter` is a rate limiter: it can only be given to app.use(...) and to the routes");
    expect(errorOf(() => compileApp('app.get("/x", (req, res) => {\n  res.send("x");\n});\napp.use(rateLimit());')).message)
      .toBe("declare the middleware before the routes it applies to");
    expect(errorOf(() => compileProject('import rateLimit from "express-rate-limit";\n\nconsole.log("no server");\n')).message)
      .toBe('express-rate-limit needs an Express application: import express from "express";');
    expect(errorOf(() => compileProject('import express from "express";\nimport { rateLimit } from "express-rate-limit";\n\nconst app = express();\n' + route)).message)
      .toBe("only the default export of express-rate-limit is supported");
  });

  it("refuses the limiters of the other modules, and in the routes of their handlers", () => {
    const types = 'import type { Request, Response } from "express";\n';
    const ping = types + 'export function ping(req: Request, res: Response): void {\n  res.send("pong");\n}\n';
    const main = (body: string) => header + 'import { ping } from "./ping";\n' + body + "\napp.listen(3000);\n";
    expect(errorOf(() => compileFiles({ "main.ts": main('const limiter = rateLimit();\napp.get("/ping", limiter, ping);'), "ping.ts": ping })).message)
      .toBe("a rate limiter is not supported yet in a route whose handler is in another module");
    expect(errorOf(() => compileFiles({
      "main.ts": main('import { limiter } from "./limits";\napp.use(limiter);\napp.get("/ping", ping);'), "ping.ts": ping,
      "limits.ts": 'import rateLimit from "express-rate-limit";\n\nexport const limiter = rateLimit();\n',
    })).message).toBe("declare express-rate-limit in the entry file, with app.use(...)");
    // A layer before the router of a module is fine.
    const routes = 'import { Router } from "express";\nimport { ping } from "./ping";\n\nconst router = Router();\nrouter.get("/ping", ping);\n\nexport default router;\n';
    const p = compileFiles({ "main.ts": header + 'import routes from "./routes";\nconst limiter = rateLimit();\napp.use("/api", limiter, routes);\napp.listen(3000);\n',
      "routes.ts": routes, "ping.ts": ping });
    expect(p.rust).toContain("    if !LIMITER.check(&incoming, &mut res) {\n        return res.into_response();\n    }\n    express_carry(res, next.run(request).await)\n");
  });
});

describe("express-rate-limit: the generated code", () => {
  const p = compileProject(readFileSync("examples/http/limits.ts", "utf8"));

  it("makes a static of each limiter, started with the server", () => {
    expect(p.rust).toContain("// The whole API: 100 requests per 15 minutes, announced by the RateLimit headers.\n" +
      "static API_LIMITER: LazyLock<ExpressRateLimit> = LazyLock::new(|| {\n    ExpressRateLimit::new()\n        .window_ms(900000)\n" +
      '        .max(100)\n        .legacy_headers(false)\n        .standard_headers("draft-6")\n});\n');
    expect(p.rust).toContain('        .json_message("{\\"error\\":\\"Too many login attempts, please try again in an hour\\"}")\n');
    expect(p.rust).toContain("static RATE_LIMIT: LazyLock<ExpressRateLimit> = LazyLock::new(|| {\n    ExpressRateLimit::new()\n        .window_ms(60000)\n");
    expect(p.rust).toContain("fn main() {\n    LazyLock::force(&API_LIMITER);\n    LazyLock::force(&LOGIN_LIMITER);\n    LazyLock::force(&RATE_LIMIT);\n    let app = Router::new()\n");
  });

  it("checks them in the layers and in the handlers", () => {
    expect(p.rust).toContain('async fn api_limiter_layer(request: Request, next: Next) -> Response {\n    if !express_under(request.uri().path(), "/api") {\n');
    expect(p.rust).toContain("async fn post_api_login(incoming: ExpressIncoming, body: ExpressBody) -> ExpressResponse {\n    let mut res = ExpressResponse::new();\n" +
      "    if !LOGIN_LIMITER.check(&incoming, &mut res) {\n        return res;\n    }\n");
    // The header that apiVersion sets before next() stays on the replies after it.
    expect(p.rust).toContain("    if !api_version(&mut res) {\n        return res.into_response();\n    }\n    express_carry(res, next.run(request).await)\n}");
    const express = p.runtime.find(f => f.name === "express")!.code;
    expect(express).toContain("pub struct ExpressRateLimit {");
    expect(express).toContain("pub fn express_carry(");
    expect(express).toContain("app.into_make_service_with_connect_info::<std::net::SocketAddr>()");
  });

  it("leaves the runtime of the limiters out of the other applications", () => {
    const plain = compileProject('import express from "express";\n\nconst app = express();\n' + route);
    const express = plain.runtime.find(f => f.name === "express")!.code;
    expect(express).not.toContain("ExpressRateLimit");
    expect(express).not.toContain("express_carry");
    // A middleware that sets no header keeps the reply as it comes.
    const quiet = compileApp('app.use((req, res, next) => {\n  if (req.path === "/closed") {\n    res.status(404).send("closed");\n    return;\n  }\n  next();\n});');
    expect(quiet.rust).not.toContain("express_carry");
  });
});

describe.skipIf(!hasRustc())("express-rate-limit: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-limits-"));
  const exe = join(dir, process.platform === "win32" ? "limits.exe" : "limits");
  const servers: ChildProcess[] = [];
  const logs = { node: "", native: "" };
  const ports = { node: 0, native: 0 };

  const freePort = () => new Promise<number>(resolve => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
  const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

  function start(name: "node" | "native", command: string, args: string[], env: NodeJS.ProcessEnv): Promise<ChildProcess> {
    const child = spawn(command, args, { env: { ...process.env, ...env } });
    servers.push(child);
    let out = "";
    child.stderr!.on("data", chunk => { logs[name] += chunk; });
    return new Promise((resolve, reject) => {
      child.stdout!.on("data", chunk => {
        out += chunk;
        if (out.includes("Server on")) resolve(child);
      });
      child.on("exit", code => reject(new Error(`server exited with ${code}: ${out}`)));
    });
  }

  type Reply = { status: number; headers: Record<string, string>; body: string };

  /** A request and its reply, without the per-connection headers. */
  function request(port: number, method: string, path: string, headers: Record<string, string> = {}, body?: string) {
    return new Promise<Reply>((resolve, reject) => {
      const req = http.request({ host: "127.0.0.1", port, method, path, headers }, res => {
        const chunks: Buffer[] = [];
        res.on("data", chunk => chunks.push(chunk));
        res.on("end", () => {
          // Express also gives res.json and res.send replies an ETag of their body: not supported yet.
          const etag = /^W\/"[0-9a-f]+-[A-Za-z0-9+/]{27}"$/;
          const kept = Object.entries(res.headers).filter(([k, v]) => !["date", "connection", "keep-alive"].includes(k) && !(k === "etag" && etag.test(String(v))));
          resolve({ status: res.statusCode!, headers: Object.fromEntries(kept.sort(([a], [b]) => (a < b ? -1 : 1))) as Record<string, string>,
            body: Buffer.concat(chunks).toString("latin1") });
        });
      });
      req.on("error", reject);
      req.end(body);
    });
  }

  beforeAll(async () => {
    // A limiter that never refuses (max: 0), with the deprecated option, and one of a short window.
    const source = readFileSync("examples/http/limits.ts", "utf8").replace('app.listen(3000, () => console.log("Server on :3000"));',
      'app.get("/open", rateLimit({ max: 0, draft_polli_ratelimit_headers: true }), (req, res) => {\n  res.send("open");\n});\n\n' +
      'app.get("/burst", rateLimit({ windowMs: 1500, max: 1 }), (req, res) => {\n  res.send("burst");\n});\n\n' +
      'app.listen(3000, () => console.log("Server on :3000"));');
    expect(source).toContain('app.get("/burst"');
    ports.native = await freePort();
    ports.node = await freePort();
    writeFileSync(join(dir, "limits-native.ts"), source.replace("app.listen(3000", `app.listen(${ports.native}`));
    writeFileSync(join(dir, "limits-node.ts"), source.replace("app.listen(3000", `app.listen(${ports.node}`));
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "limits-native.ts"), "--dev", "-o", exe]);
    expect(build.stderr).not.toMatch(/warning/);
    await Promise.all([
      start("native", exe, [], {}),
      start("node", process.execPath, ["--import", "tsx", join(dir, "limits-node.ts")],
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

  /**
   * The same requests to both servers, in order. Their windows start with each server, a
   * few seconds apart: the times of the resets can differ by as much.
   */
  async function compare(cases: [string, string, Record<string, string>?, string?][]) {
    const close = (a: string | undefined, b: string | undefined) => a !== undefined && b !== undefined && Math.abs(Number(a) - Number(b)) <= 5;
    for (const [method, path, headers, body] of cases) {
      const [a, b] = await Promise.all([request(ports.native, method, path, headers, body), request(ports.node, method, path, headers, body)]);
      for (const name of ["x-ratelimit-reset", "ratelimit-reset", "retry-after"]) if (close(a.headers[name], b.headers[name])) b.headers[name] = a.headers[name]!;
      const draft7 = (h: Record<string, string>) => /reset=(\d+)$/.exec(h.ratelimit ?? "")?.[1];
      if (close(draft7(a.headers), draft7(b.headers))) b.headers.ratelimit = a.headers.ratelimit!;
      expect(a, `${method} ${path} ${JSON.stringify(headers ?? {})}`).toEqual(b);
    }
  }

  const json = { "Content-Type": "application/json" };
  const login = (password: string): [string, string, Record<string, string>, string] =>
    ["POST", "/api/login", json, JSON.stringify({ email: "ada@example.com", password })];

  it("counts the requests of the client and refuses them past the limit, as express-rate-limit", async () => {
    await compare([
      // The first request of the API limiter checks its X-Forwarded-For header.
      ["GET", "/api/status", { "X-Forwarded-For": "203.0.113.7" }], ["GET", "/api/status"], ["HEAD", "/api/status"],
      ["GET", "/api/missing"], ["POST", "/api/status", json, "{bad"],
      login("secret"), login("wrong"), login("secret"), login("secret"), login("secret"), login("secret"), login("secret"),
      ["GET", "/search"], ["GET", "/search"], ["GET", "/search"], ["GET", "/search"], ["HEAD", "/search"],
      ["GET", "/open"], ["GET", "/open"], ["GET", "/nope"], ["OPTIONS", "/api/status"],
    ]);
    const refused = await request(ports.native, "POST", "/api/login", json, JSON.stringify({ email: "ada@example.com", password: "secret" }));
    expect(refused.status).toBe(429);
    expect(JSON.parse(refused.body)).toEqual({ error: "Too many login attempts, please try again in an hour" });
    expect(refused.headers["x-ratelimit-limit"]).toBe("5");
    expect(refused.headers["ratelimit-policy"]).toBe("100;w=900");
    expect(refused.headers["x-api-version"]).toBe("2");
  });

  it("starts a new window when the last one ends", async () => {
    for (const port of [ports.native, ports.node]) {
      let refused: Reply | undefined;
      for (let tries = 0; tries < 5 && !refused; tries++) {
        const first = await request(port, "GET", "/burst");
        const second = first.status === 200 ? await request(port, "GET", "/burst") : first;
        if (first.status === 200 && second.status === 429) refused = second;
        else await sleep(Number(second.headers["retry-after"] ?? 0) * 1000 + 100);
      }
      expect(refused?.body).toBe("Too many requests, please try again later.");
      const wait = Number(refused!.headers["retry-after"]);
      expect(wait).toBeGreaterThanOrEqual(0);
      expect(wait).toBeLessThanOrEqual(2);
      await sleep(wait * 1000 + 200);
      const again = await request(port, "GET", "/burst");
      expect(again.status).toBe(200);
      expect(again.headers["x-ratelimit-remaining"]).toBe("0");
    }
  }, 30000);

  it("prints the warnings and the errors of express-rate-limit", () => {
    // Its blocks, without their stacks: the native one names the limiter in their place.
    const blocks = (log: string) => log.split(/\r?\n/).filter(line => /^(ValidationError|ChangeWarning): |^ {2}(code|help): |^}$/.test(line));
    expect(blocks(logs.native)).toEqual(blocks(logs.node));
    expect(blocks(logs.native).filter(line => line.startsWith("  code: "))).toEqual([
      "  code: 'WRN_ERL_DEPRECATED_DRAFT_POLLI_HEADERS',", "  code: 'ERR_ERL_UNEXPECTED_X_FORWARDED_FOR',", "  code: 'WRN_ERL_MAX_ZERO',",
    ]);
  });
});
