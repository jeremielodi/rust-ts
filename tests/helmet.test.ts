// helmet 7 (src/codegen/expressHelmet.ts): the options read by the compiler, compared with
// what helmet itself sets, refuses and prints for the same options, then
// examples/http/security.ts compared with Express under Node.js.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import helmet from "helmet";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { compileProject } from "../src/compiler.js";
import { CompileError } from "../src/diagnostics.js";
import { hasRustc } from "./helpers.js";

const run = promisify(execFile);
const header = 'import express from "express";\nimport helmet from "helmet";\n\nconst app = express();\n';
const route = 'app.get("/", (req, res) => {\n  res.json({});\n});\napp.listen(3000);\n';
const compileApp = (body: string) => compileProject(header + body + "\n" + route);

function errorOf(body: string): CompileError {
  try {
    compileApp(body);
  } catch (error) {
    if (error instanceof CompileError) return error;
    throw error;
  }
  throw new Error("a compile error was expected");
}

/** What the layer of `helmet(options)` sets: its headers, X-Powered-By and the warnings printed at startup. */
function compiled(options: string) {
  const rust = compileApp(`app.use(helmet(${options}));`).rust;
  const call = rust.slice(rust.indexOf("ExpressHelmet::new("), rust.indexOf("express_helmet,\n"));
  const text = (literal: string) => JSON.parse(`"${literal}"`) as string;
  const headers = [...call.matchAll(/^ +\("((?:[^"\\]|\\.)*)", "((?:[^"\\]|\\.)*)"\),$/gm)].map(m => [text(m[1]!), text(m[2]!)]);
  const warn = /\.warn\(&\[(.*)\]\),$/m.exec(call)?.[1] ?? "";
  const warnings = [...warn.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(m => text(m[1]!));
  return { headers, hidePoweredBy: !call.includes(".keep_powered_by()"), warnings };
}

/** What helmet sets for the same options, on a response that records it. */
function actual(options: string) {
  const warnings: string[] = [];
  const spy = vi.spyOn(console, "warn").mockImplementation((message: string) => { warnings.push(message); });
  try {
    const args = new Function("helmet", `return [${options}];`)(helmet) as Parameters<typeof helmet>;
    const middleware = helmet(...args);
    const headers: string[][] = [];
    let hidePoweredBy = false;
    const res = {
      setHeader: (name: string, value: string) => { headers.push([name.toLowerCase(), value]); },
      removeHeader: (name: string) => { if (name === "X-Powered-By") hidePoweredBy = true; },
    };
    middleware({} as never, res as never, (error?: unknown) => { if (error) throw error; });
    return { headers, hidePoweredBy, warnings };
  } finally {
    spy.mockRestore();
  }
}

function thrownBy(options: string): string {
  try {
    actual(options);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("helmet accepted " + options);
}

// Options that helmet accepts: the defaults, each header off, the legacy names, policies,
// Content-Security-Policy directives, and the options that make helmet print a warning.
const ACCEPTED = [
  "",
  "{}",
  `{ contentSecurityPolicy: false, crossOriginEmbedderPolicy: true, crossOriginOpenerPolicy: false, crossOriginResourcePolicy: false,
    originAgentCluster: false, referrerPolicy: false, strictTransportSecurity: false, xContentTypeOptions: false,
    xDnsPrefetchControl: false, xDownloadOptions: false, xFrameOptions: false, xPermittedCrossDomainPolicies: false,
    xPoweredBy: false, xXssProtection: false }`,
  `{ contentSecurityPolicy: true, originAgentCluster: true, hsts: { maxAge: 100.7, includeSubDomains: false },
    noSniff: false, dnsPrefetchControl: { allow: true }, ieNoOpen: false, frameguard: { action: "same-origin" },
    permittedCrossDomainPolicies: { permittedPolicies: "by-content-type" }, hidePoweredBy: false, xssFilter: false }`,
  `{ crossOriginEmbedderPolicy: { policy: "credentialless" }, crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
    crossOriginResourcePolicy: { policy: "cross-origin" }, referrerPolicy: { policy: "" }, xDnsPrefetchControl: {},
    xFrameOptions: { action: "DENY" }, xPermittedCrossDomainPolicies: { permittedPolicies: "all" } }`,
  `{ crossOriginEmbedderPolicy: {}, crossOriginOpenerPolicy: {}, referrerPolicy: { policy: ["origin", "unsafe-url"] },
    strictTransportSecurity: { maxAge: 0, preload: true }, xFrameOptions: {}, xPermittedCrossDomainPolicies: {} }`,
  `{ contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: "'self'",
    "script-src": ["'self'", "https://cdn.example.com"], upgradeInsecureRequests: [] } } }`,
  `{ contentSecurityPolicy: { reportOnly: true, directives: {
    defaultSrc: helmet.contentSecurityPolicy.dangerouslyDisableDefaultSrc, imgSrc: ["*"] } } }`,
  `{ contentSecurityPolicy: { useDefaults: false } }`,
  `{ contentSecurityPolicy: { directives: { scriptSrc: ["self", "nonce-abc", "'strict-dynamic'", "sha256-xyz"], styleSrc: [""] } } }`,
  // Arithmetic and concatenations, computed when the options are read.
  `{ strictTransportSecurity: { maxAge: 365 * 24 * 60 * 60 }, contentSecurityPolicy: { directives: {
    connectSrc: ["'self'", "https://api." + "example.com"] } } }`,
  `{ originAgentCluster: {}, xContentTypeOptions: {}, xDownloadOptions: "yes", xPoweredBy: 1, xXssProtection: [],
    hsts: { includeSubdomains: false } }`,
];

// Options that helmet refuses when it reads them.
const REFUSED = [
  `{ contentSecurityPolicy: { directives: { "img src": ["'self'"] } } }`,
  `{ contentSecurityPolicy: { directives: { "": ["'self'"] } } }`,
  `{ contentSecurityPolicy: { directives: { defaultSrc: "'self'", "default-src": "'none'" } } }`,
  `{ contentSecurityPolicy: { directives: { defaultSrc: ["'self'; script-src *"] } } }`,
  `{ contentSecurityPolicy: { directives: { defaultSrc: "a,b" } } }`,
  `{ contentSecurityPolicy: { directives: { defaultSrc: false } } }`,
  `{ contentSecurityPolicy: { directives: { scriptSrc: helmet.contentSecurityPolicy.dangerouslyDisableDefaultSrc } } }`,
  `{ contentSecurityPolicy: { useDefaults: false, directives: {} } }`,
  `{ contentSecurityPolicy: { useDefaults: false, directives: { scriptSrc: ["'self'"] } } }`,
  `{ crossOriginEmbedderPolicy: { policy: "same-origin" } }`,
  `{ crossOriginOpenerPolicy: { policy: "cross-origin" } }`,
  `{ crossOriginResourcePolicy: { policy: "none" } }`,
  `{ referrerPolicy: { policy: [] } }`,
  `{ referrerPolicy: { policy: "nope" } }`,
  `{ referrerPolicy: { policy: ["origin", "origin"] } }`,
  `{ strictTransportSecurity: { maxAge: -1 } }`,
  `{ strictTransportSecurity: { maxAge: "100" } }`,
  `{ hsts: { maxage: 100 } }`,
  `{ strictTransportSecurity: true, hsts: true }`,
  `{ xContentTypeOptions: true, noSniff: true }`,
  `{ xDnsPrefetchControl: true, dnsPrefetchControl: true }`,
  `{ xDownloadOptions: true, ieNoOpen: true }`,
  `{ xFrameOptions: true, frameguard: true }`,
  `{ xPermittedCrossDomainPolicies: true, permittedCrossDomainPolicies: true }`,
  `{ xPoweredBy: true, hidePoweredBy: true }`,
  `{ xXssProtection: true, xssFilter: true }`,
  `{ xFrameOptions: { action: "allow-from" } }`,
  `{ xFrameOptions: { action: 1 } }`,
  `{ xPermittedCrossDomainPolicies: { permittedPolicies: "some" } }`,
];

describe("helmet", () => {
  it("adds helmet() as a layer in Express order, with its headers", () => {
    const p = compileApp("app.use(helmet());\napp.use(express.json());");
    expect(p.rust).toContain("        .layer(from_fn(express_json))\n" +
      "        .layer(from_fn_with_state(\n" +
      "            ExpressHelmet::new(&[\n" +
      '                ("content-security-policy", "default-src \'self\';base-uri \'self\';font-src \'self\' https: data:;form-action \'self\';' +
      "frame-ancestors 'self';img-src 'self' data:;object-src 'none';script-src 'self';script-src-attr 'none';" +
      "style-src 'self' https: 'unsafe-inline';upgrade-insecure-requests\"),\n");
    expect(p.rust).toContain('                ("x-xss-protection", "0"),\n            ]),\n            express_helmet,\n        ));');
    const runtime = p.runtime.find(f => f.path === "rust_ts/express.rs")!.code;
    expect(runtime).toContain("pub async fn express_helmet(");
    // The other applications keep the runtime they had.
    const plain = compileProject('import express from "express";\n\nconst app = express();\n' + route);
    expect(plain.runtime.find(f => f.path === "rust_ts/express.rs")!.code).not.toContain("ExpressHelmet");
  });

  it("sets the headers that helmet sets for the same options, and prints its warnings", () => {
    for (const options of ACCEPTED) expect(compiled(options), options).toEqual(actual(options));
    expect(compiled(ACCEPTED.at(-1)!).warnings).toHaveLength(6);
  });

  it("refuses the options that helmet refuses, with its messages", () => {
    for (const options of REFUSED) expect(errorOf(`app.use(helmet(${options}));`).message, options).toBe(thrownBy(options));
  });

  it("refuses what it cannot translate", () => {
    expect(errorOf("app.use(helmet);").message).toBe("It appears you have done something like `app.use(helmet)`, but it should be `app.use(helmet())`.");
    expect(errorOf("const strict = true;\napp.use(helmet({ strictTransportSecurity: strict }));").message).toBe("the options of helmet are literals yet");
    expect(errorOf('app.use(helmet({ contentSecurityPolicy: { directives: { scriptSrc: ["\'self\'", () => "\'nonce-1\'"] } } }));').message)
      .toBe("functions in the options of helmet are not supported yet");
    const spread = errorOf("app.use(helmet({ contentSecurityPolicy: { directives: {\n  ...helmet.contentSecurityPolicy.getDefaultDirectives(),\n" +
      '  imgSrc: ["\'self\'", "blob:"],\n} } }));');
    expect(spread.message).toBe("the spread of getDefaultDirectives() is not supported yet");
    expect(spread.hint).toMatch(/helmet adds its default directives itself/);
    expect(errorOf("app.use(helmet({ frameGuard: false }));").message).toBe("helmet has no option frameGuard");
    expect(errorOf('app.use(helmet({ referrerPolicy: { polcy: "origin" } }));').message).toBe("referrerPolicy has no option polcy");
    expect(errorOf('app.use(helmet({ contentSecurityPolicy: { directives: { imgSrc: ["https://café.example"] } } }));').message)
      .toBe("the directive img-src of Content-Security-Policy can only hold ASCII characters yet");
    expect(errorOf('app.use(helmet.frameguard({ action: "deny" }));').message).toBe("helmet.frameguard() is not supported yet");
    expect(errorOf('app.use("/api", helmet());').message).toBe("give helmet() alone to app.use, before the routes");
    expect(errorOf('app.get("/admin", helmet(), (req, res) => {\n  res.json({});\n});').message).toBe("give helmet() alone to app.use, before the routes");
    expect(errorOf("app.use(helmet());\napp.use(helmet());").message).toBe("this middleware is already used");
    expect(() => compileProject('import helmet from "helmet";\n\nconsole.log("no server");\n'))
      .toThrow(/helmet needs an Express application: import express from "express";/);
    expect(() => compileProject('import express from "express";\nimport { contentSecurityPolicy } from "helmet";\n\nconst app = express();\n' + route))
      .toThrow(/only the default export of helmet is supported/);
  });
});

describe.skipIf(!hasRustc())("helmet: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-helmet-"));
  const exe = join(dir, process.platform === "win32" ? "security.exe" : "security");
  const servers: ChildProcess[] = [];
  const logs = { node: "", native: "" };
  const ports = { node: 0, native: 0 };

  const freePort = () => new Promise<number>(resolve => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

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

  /** A request and its reply, without the per-connection headers. */
  function request(port: number, method: string, path: string, headers: Record<string, string> = {}, body?: string) {
    return new Promise<{ status: number; headers: Record<string, unknown>; body: string }>((resolve, reject) => {
      const req = http.request({ host: "127.0.0.1", port, method, path, headers }, res => {
        const chunks: Buffer[] = [];
        res.on("data", chunk => chunks.push(chunk));
        res.on("end", () => {
          // Express also gives res.json and res.send replies an ETag of their body: not supported yet.
          const etag = /^W\/"[0-9a-f]+-[A-Za-z0-9+/]{27}"$/;
          const kept = Object.entries(res.headers).filter(([k, v]) => !["date", "connection", "keep-alive"].includes(k) && !(k === "etag" && etag.test(String(v))));
          resolve({ status: res.statusCode!, headers: Object.fromEntries(kept.sort(([a], [b]) => (a < b ? -1 : 1))), body: Buffer.concat(chunks).toString("latin1") });
        });
      });
      req.on("error", reject);
      req.end(body);
    });
  }

  beforeAll(async () => {
    // A directive that helmet warns about, printed by both servers when they start.
    const source = readFileSync("examples/http/security.ts", "utf8")
      .replace('workerSrc: ["\'self\'", "blob:"],', 'workerSrc: ["\'self\'", "blob:"],\n        manifestSrc: ["self"],');
    expect(source).toContain('manifestSrc: ["self"]');
    ports.native = await freePort();
    ports.node = await freePort();
    writeFileSync(join(dir, "security-native.ts"), source.replace("app.listen(3000", `app.listen(${ports.native}`));
    writeFileSync(join(dir, "security-node.ts"), source.replace("app.listen(3000", `app.listen(${ports.node}`));
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "security-native.ts"), "--dev", "-o", exe]);
    expect(build.stderr).not.toMatch(/warning/);
    await Promise.all([
      start("native", exe, [], {}),
      start("node", process.execPath, ["--import", "tsx", join(dir, "security-node.ts")],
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

  async function compare(cases: [string, string, Record<string, string>?, string?][]) {
    for (const [method, path, headers, body] of cases) {
      const [a, b] = await Promise.all([request(ports.native, method, path, headers, body), request(ports.node, method, path, headers, body)]);
      expect(a, `${method} ${path} ${JSON.stringify(headers ?? {})}`).toEqual(b);
    }
  }

  it("sets the headers on the replies of the routes and the middleware, and removes X-Powered-By", async () => {
    await compare([
      ["GET", "/api/status"], ["HEAD", "/api/status"], ["GET", "/widget"], ["GET", "/admin"], ["GET", "/admin", { "X-Api-Key": "secret" }],
      ["POST", "/api/orders", { "Content-Type": "application/json" }, '{"product":"pen","quantity":2}'],
      ["OPTIONS", "/api/status"], ["OPTIONS", "/api/orders"],
    ]);
    const { headers } = await request(ports.native, "GET", "/api/status");
    expect(headers["x-powered-by"]).toBeUndefined();
    expect(headers["x-frame-options"]).toBe("DENY");
    // The handler's header replaces the one of helmet.
    expect((await request(ports.native, "GET", "/widget")).headers["x-frame-options"]).toBe("SAMEORIGIN");
  });

  it("keeps them on static files and error pages, whose Content-Security-Policy replaces the one of helmet", async () => {
    await compare([
      ["GET", "/"], ["GET", "/style.css"], ["HEAD", "/index.html"], ["GET", "/docs"], ["GET", "/images/"], ["GET", "/missing.txt"],
      ["GET", "/%zz"], ["DELETE", "/api/status"], ["PUT", "/api/orders"],
      ["POST", "/api/orders", { "Content-Type": "application/json" }, "{bad"],
    ]);
    const page = await request(ports.native, "GET", "/missing.txt");
    expect(page.status).toBe(404);
    expect(page.headers["content-security-policy"]).toBe("default-src 'none'");
    expect(page.headers["strict-transport-security"]).toBe("max-age=31536000; includeSubDomains; preload");
  });

  it("prints the warnings of helmet when the server starts", () => {
    const warnings = (log: string) => log.split(/\r?\n/).filter(line => line.startsWith("Content-Security-Policy"));
    expect(warnings(logs.native)).toEqual(warnings(logs.node));
    expect(warnings(logs.native)).toEqual([
      "Content-Security-Policy got directive value `self` which should be single-quoted and changed to `'self'`. This will be an error in future versions of Helmet.",
    ]);
  });
});
