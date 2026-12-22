// What handlers and middleware read from the request: req.query, req.headers, req.get(),
// req.path, req.url, req.originalUrl and req.method (src/codegen/expressRequest.ts).
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { request as httpRequest } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileProject } from "../src/compiler.js";
import { CompileError } from "../src/diagnostics.js";
import { hasRustc } from "./helpers.js";

const run = promisify(execFile);

const HEAD = 'import express, { type NextFunction, type Request, type Response } from "express";\n';
const compileApp = (body: string, head = "") => compileProject(HEAD + head + "\nconst app = express();\n" + body + "\napp.listen(3000);\n");

function errorOf(body: string, head = ""): CompileError {
  try {
    compileApp(body, head);
  } catch (error) {
    if (error instanceof CompileError) return error;
    throw error;
  }
  throw new Error("a compile error was expected");
}

describe("Express request reads", () => {
  it("reads the query string with a cast, and compares it with a string", () => {
    const p = compileApp(`app.get("/products", (req, res) => {
  const search = (req.query.search as string | undefined) ?? "";
  const format = req.query.format === "csv" ? "csv" : "json";
  res.json({ search, format });
});`);
    expect(p.rust).toContain("async fn get_products(incoming: ExpressIncoming) -> ExpressResponse {");
    expect(p.rust).toContain('let search = match incoming.query("search") { Some(value) => value, None => String::from("") };');
    expect(p.rust).toContain('let format = if incoming.query("format").as_deref() == Some("csv") {');
    expect(JSON.stringify(p.runtime)).toContain("pub struct ExpressIncoming {");
  });

  it("reads the headers, the path, the URL and the method", () => {
    const p = compileApp(`app.get("/whoami", (req, res) => {
  const agent = req.get("User-Agent") ?? "unknown";
  const tenant = req.headers["x-tenant"] as string | undefined;
  const auth = req.headers.authorization;
  res.json({ agent, tenant: tenant ?? "", auth: auth ?? "", path: req.path, url: req.url, full: req.originalUrl, method: req.method });
});`);
    expect(p.rust).toContain('let agent = match incoming.get("user-agent")');
    expect(p.rust).toContain('let tenant = incoming.header("x-tenant");');
    expect(p.rust).toContain('let auth = incoming.header("authorization");');
    expect(p.rust).toContain('"path": (incoming.path()), "url": (incoming.url()), "full": (incoming.original_url()), "method": (incoming.method())');
  });

  it("gives req.path under the mount path of a router", () => {
    const p = compileApp(`const api = express.Router();
api.get("/me", (req, res) => {
  res.send(req.path);
});
app.use("/api", api);`);
    expect(p.rust).toContain("async fn get_api_me(incoming: ExpressIncoming) -> ExpressResponse {\n    let incoming = incoming.under(\"/api\");");
  });

  it("passes the request to the middleware that read it, from the handler and from the layers", () => {
    const p = compileApp(`function trace(req: Request, res: Response, next: NextFunction): void {
  console.log(\`\${req.method} \${req.path}\`);
  next();
}

function onlyJson(req: Request, res: Response, next: NextFunction): void {
  if (!(req.get("Accept") ?? "").includes("json")) {
    res.status(406).send("JSON only");
    return;
  }
  next();
}

app.use("/api", trace);
app.get("/api/items", onlyJson, (req, res) => {
  res.send("items");
});`);
    expect(p.rust).toContain("fn trace(incoming: &ExpressIncoming) -> bool {");
    expect(p.rust).toContain("fn only_json(incoming: &ExpressIncoming, res: &mut crate::ExpressResponse) -> bool {");
    expect(p.rust).toContain('    let incoming = ExpressIncoming::new(&request, "/api");\n    if !trace(&incoming) {');
    expect(p.rust).toContain("async fn get_api_items(incoming: ExpressIncoming) -> ExpressResponse {");
    expect(p.rust).toContain("    if !only_json(&incoming, &mut res) {");
  });

  it("narrows a header tested in a guard with ||", () => {
    const p = compileApp(`app.get("/me", (req, res) => {
  const header = req.headers.authorization;
  if (header === undefined || !header.startsWith("Bearer ")) {
    res.status(401).send("no token");
    return;
  }
  res.send(header.slice(7));
});`);
    expect(p.rust).toContain('    let header = incoming.header("authorization");\n    let Some(header) = header.filter(|header| header.starts_with("Bearer ")) else {');
  });

  it("refuses the query values read without a cast, and the casts that drop undefined", () => {
    expect(errorOf('app.get("/", (req, res) => {\n  const page = req.query.page;\n  res.send("x");\n});').message)
      .toMatch(/cast req\.query\.page to read it/);
    expect(errorOf('app.get("/", (req, res) => {\n  res.send(req.query.page as string);\n});').message)
      .toMatch(/req\.query\.page may be missing: cast it to string \| undefined/);
    expect(errorOf('app.get("/", (req, res) => {\n  res.send(req.get(name) ?? "");\n});\nconst name = "x";').message)
      .toMatch(/req\.get expects the name of a header/);
    // The other properties of the request keep their diagnostic.
    expect(errorOf('app.get("/", (req, res) => {\n  res.send(req.ip);\n});').message).toMatch(/only req\.params\.<name> and req\.body are supported/);
  });
});

describe("Express request reads in modules", () => {
  it("imports ExpressIncoming in the modules of the middleware and of the controllers that read the request", () => {
    const root = mkdtempSync(join(tmpdir(), "rust-ts request modules "));
    const files: Record<string, string> = {
      "main.ts": HEAD.replace(", { type NextFunction, type Request, type Response }", "") +
        'import { trace } from "./trace";\nimport routes from "./routes";\n\nconst app = express();\napp.use("/api", trace, routes);\napp.listen(3000);\n',
      "trace.ts": 'import type { NextFunction, Request, Response } from "express";\n\nexport function trace(req: Request, res: Response, next: NextFunction): void {\n' +
        "  console.log(`${req.method} ${req.path}`);\n  next();\n}\n",
      "routes.ts": 'import express from "express";\n\nconst router = express.Router();\n' +
        'router.get("/hello", (req, res) => {\n  res.send((req.query.name as string | undefined) ?? "you");\n});\n\nexport default router;\n',
    };
    try {
      for (const [name, source] of Object.entries(files)) {
        mkdirSync(dirname(join(root, name)), { recursive: true });
        writeFileSync(join(root, name), source);
      }
      const p = compileProject(files["main.ts"]!, join(root, "main.ts"));
      expect(p.rust).toContain("mod trace {\n    // Generated by rust-ts from trace.ts. Do not edit by hand.\n\n    use crate::rust_ts::express::ExpressIncoming;\n");
      expect(p.rust).toContain("    pub fn trace(incoming: &ExpressIncoming) -> bool {");
      expect(p.rust).toContain("    use crate::rust_ts::express::ExpressIncoming;\n    use crate::rust_ts::express::ExpressResponse;\n");
      expect(p.rust).toContain("    pub(crate) async fn get_api_hello(incoming: ExpressIncoming) -> ExpressResponse {\n        let incoming = incoming.under(\"/api\");");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe.skipIf(!hasRustc())("Express request reads: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-request-"));
  const exe = join(dir, process.platform === "win32" ? "request.exe" : "request");
  const servers: ChildProcess[] = [];
  const logs = { node: "", native: "" };
  const ports = { node: 0, native: 0 };

  const freePort = () => new Promise<number>(resolve => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

  // Starts a server and waits for the line printed by app.listen's callback.
  function start(command: string, args: string[], env: NodeJS.ProcessEnv, kind: "node" | "native"): Promise<ChildProcess> {
    const child = spawn(command, args, { env: { ...process.env, ...env } });
    servers.push(child);
    return new Promise((resolve, reject) => {
      child.stdout!.on("data", chunk => {
        logs[kind] += chunk;
        if (logs[kind].includes("Server on")) resolve(child);
      });
      child.on("exit", code => reject(new Error(`server exited with ${code}: ${logs[kind]}`)));
    });
  }

  // node:http sends repeated headers as separate lines (fetch would join them).
  function request(port: number, method: string, path: string, headers: Record<string, string | string[]> = {}) {
    return new Promise<{ status: number; body: string; type: string }>((resolve, reject) => {
      const r = httpRequest({ host: "127.0.0.1", port, method, path, headers }, response => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", chunk => { body += chunk; });
        response.on("end", () => resolve({ status: response.statusCode!, body, type: String(response.headers["content-type"]) }));
      });
      r.on("error", reject);
      r.end();
    });
  }

  beforeAll(async () => {
    const source = readFileSync("examples/http/request.ts", "utf8");
    ports.native = await freePort();
    ports.node = await freePort();
    writeFileSync(join(dir, "request-native.ts"), source.replace("app.listen(3000", `app.listen(${ports.native}`));
    writeFileSync(join(dir, "request-node.ts"), source.replace("app.listen(3000", `app.listen(${ports.node}`));
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "request-native.ts"), "--dev", "-o", exe]);
    expect(build.stderr).not.toMatch(/warning/);
    await Promise.all([
      start(exe, [], {}, "native"),
      start(process.execPath, ["--import", "tsx", join(dir, "request-node.ts")],
        { NODE_ENV: "production", NODE_PATH: join(process.cwd(), "node_modules") }, "node"),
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

  it("answers like Express: query strings, headers, paths and methods", async () => {
    const bearer = { authorization: "Bearer abc" };
    const cases: [string, string, Record<string, string | string[]>?][] = [
      ["GET", "/api/health"], ["GET", "/api/products"], ["GET", "/api/products", { authorization: "Basic x" }],
      ["GET", "/api/products", bearer], ["GET", "/api/products?search=red+pen&page=2&format=csv", bearer],
      ["GET", "/api/products?search=caf%C3%A9&format=json", bearer], ["GET", "/api/products?search=100%&page", bearer],
      ["GET", "/api/products?search=%E9", bearer], ["GET", "/api/products?=x&format=csv&", bearer],
      ["GET", "/api/whoami", bearer], ["GET", "/api/whoami?x=1", { ...bearer, "user-agent": "tester/1", "x-tenant": "acme" }],
      ["GET", "/api/whoami", { ...bearer, "x-tenant": ["a", "b"] }], ["HEAD", "/api/whoami", bearer],
      ["GET", "/echo"], ["GET", "/echo?name=Ada"], ["GET", "/echo?name="], ["GET", "/echo?name=%20x+y"],
    ];
    for (const [method, path, headers] of cases) {
      const [a, b] = await Promise.all([request(ports.native, method, path, headers), request(ports.node, method, path, headers)]);
      expect(a, `${method} ${path}`).toEqual(b);
    }
    await request(ports.node, "GET", "/api/products?search=red+pen&page=2&format=csv", bearer);
    expect((await request(ports.native, "GET", "/api/products?search=red+pen&page=2&format=csv", bearer)).body)
      .toBe('{"search":"red pen","page":"2","format":"csv","token":"abc"}');
    // A repeated key: Node.js gives an array (that the cast hides), the native server its first value.
    expect((await request(ports.native, "GET", "/api/products?search=a&search=b", bearer)).body)
      .toBe('{"search":"a","page":"1","format":"json","token":"abc"}');
    await request(ports.node, "GET", "/api/products?search=a&search=b", bearer);
    // trace logs the method and the path under /api, with the original URL.
    await new Promise(resolve => setTimeout(resolve, 200));
    expect(logs.native).toBe(logs.node);
    expect(logs.native).toContain("GET /products (/api/products?search=red+pen&page=2&format=csv)\n");
  });
});
