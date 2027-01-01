// res.sendStatus (src/codegen/expressStatus.ts), compared with Express 4.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http, { STATUS_CODES } from "node:http";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileError, hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);
const START = 'import express from "express";\nconst app = express();\n', END = '\napp.listen(3000, () => { console.log("Server on 3000"); });\n';
const route = (body: string) => `${START}app.get("/x/:name", (req, res) => {\n${body}\n});${END}`;

describe("res.sendStatus", () => {
  it("sends the reply, and can be returned", () => {
    const code = rust(route('if (req.params.name === "a") return res.sendStatus(404);\nres.set("X-A", "1").sendStatus(200);'));
    expect(code).toMatch(/res\.send_status\(404\);\s+return res;/);
    expect(code).toContain('res.set("X-A", "1").send_status(200);');
    expect(rust(route('res.send("x");'))).not.toContain("send_status");
  });

  it.each([
    ["no status", "res.sendStatus();", "res.sendStatus takes a status"],
    ["a text", 'res.sendStatus("404");', "a status code is an int"],
    ["a number that HTTP does not have", "res.sendStatus(42);", "42 is not a status of HTTP"],
  ])("refuses %s", (_, body, message) => {
    expect(compileError(route(body)).message).toBe(message);
  });
});

/** Every status with a name, from 200, and some without. */
const CODES = [...Object.keys(STATUS_CODES).map(Number).filter(code => code >= 200), 299, 306, 419, 599, 999];
const ROUTES = `import express, { type Request, type Response, type NextFunction } from "express";
const app = express();
function closed(req: Request, res: Response, next: NextFunction): void { res.sendStatus(503); }
function open(req: Request, res: Response, next: NextFunction): void { if (!req.get("X-Key")) return res.sendStatus(401); next(); }
${CODES.map(code => `app.get("/code/${code}", (req, res) => { res.sendStatus(${code}); });`).join("\n")}
app.get("/variable", (req, res) => { const code = req.query.ok === "1" ? 202 : 418; return res.sendStatus(code); });
app.get("/chain", (req, res) => { res.status(500).type("json").set("X-A", "1").cookie("a", "b").sendStatus(403); });
app.get("/wait", async (req, res) => { await new Promise<void>(resolve => setTimeout(resolve, 5)); res.sendStatus(201); });
app.get("/open", open, (req, res) => { res.sendStatus(200); });
app.use("/closed", closed);
app.get("/closed/a", (req, res) => { res.send("never"); });
app.listen(3000, () => { console.log("Server on 3000"); });
`;

describe.skipIf(!hasRustc())("sendStatus: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-send-status-")), servers: ChildProcess[] = [];
  const exe = (name: string) => join(dir, process.platform === "win32" ? `${name}.exe` : name);
  const ports: Record<string, number> = {};
  const freePort = () => new Promise<number>(resolve => {
    const probe = createServer().listen(0, "127.0.0.1", () => { const { port } = probe.address() as AddressInfo; probe.close(() => resolve(port)); });
  });
  const start = (command: string, args: string[], env: NodeJS.ProcessEnv = {}) => new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { env: { ...process.env, ...env } });
    servers.push(child);
    child.stderr!.resume();
    child.stdout!.on("data", text => { if (String(text).includes("Server on")) resolve(); });
    child.on("exit", code => reject(new Error(`the server ended: ${code}`)));
  });
  type Reply = { status?: number; body: string; headers: Record<string, unknown> };
  const request = (port: number, path: string, method = "GET", headers: Record<string, string> = {}, body = "") => new Promise<Reply>((resolve, reject) => {
    http.request({ host: "127.0.0.1", port, method, path, headers }, res => {
      const chunks: Buffer[] = [];
      res.on("data", chunk => chunks.push(chunk));
      // The ETag of a body made by the program is not supported yet.
      res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString("latin1"),
        headers: Object.fromEntries(Object.entries(res.headers).filter(([k, v]) => !["date", "connection", "keep-alive"].includes(k) && !(k === "etag" && /^W\/"[0-9a-f]+-[A-Za-z0-9+/]{27}"$/.test(String(v)))).sort()) }));
    }).on("error", reject).end(body);
  });

  beforeAll(async () => {
    const programs = { routes: ROUTES, example: readFileSync("examples/http/statuses.ts", "utf8") };
    await Promise.all(Object.entries(programs).map(async ([name, source]) => {
      for (const side of ["native", "node"]) {
        ports[`${name}-${side}`] = await freePort();
        writeFileSync(join(dir, `${name}-${side}.ts`), source.replace("app.listen(3000", `app.listen(${ports[`${name}-${side}`]}`));
      }
      const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, `${name}-native.ts`), "--dev", "-o", exe(name)]);
      expect(build.stderr).not.toMatch(/warning/);
      await start(exe(name), []);
      await start(process.execPath, ["--import", "tsx", join(dir, `${name}-node.ts`)], { NODE_ENV: "production", NODE_PATH: join(process.cwd(), "node_modules") });
    }));
  }, 600000);

  afterAll(async () => {
    await Promise.all(servers.map(server => new Promise(resolve => {
      if (server.exitCode !== null) return resolve(null);
      server.removeAllListeners("exit");
      server.once("exit", resolve);
      server.kill();
    })));
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  async function compare(name: string, cases: [string, string?, Record<string, string>?, string?][]) {
    for (const [path, method, headers, body] of cases) {
      const [native, node] = await Promise.all(["native", "node"].map(side => request(ports[`${name}-${side}`]!, path, method, headers, body)));
      expect(native, `${method ?? "GET"} ${path} ${JSON.stringify(headers)}`).toEqual(node);
    }
  }

  it("answers as Express: every status", async () => {
    await compare("routes", CODES.map((code): [string] => [`/code/${code}`]));
    // Axum gives a Content-Length to the HEAD replies without a body, Node.js does not.
    await compare("routes", CODES.filter(code => code !== 204 && code !== 304).map((code): [string, string] => [`/code/${code}`, "HEAD"]));
  }, 60000);

  it("answers as Express: variables, chains and middleware", async () => {
    await compare("routes", [["/variable"], ["/variable?ok=1"], ["/chain"], ["/wait"], ["/open"], ["/open", "GET", { "X-Key": "1" }], ["/closed/a"], ["/closed/b"]]);
  }, 60000);

  it("answers as Express: the example", async () => {
    const key = { "X-Key": "demo" };
    await compare("example", [["/health"], ["/tasks/test", "DELETE"], ["/tasks/test", "DELETE", key], ["/tasks/test", "DELETE", key]]);
  }, 60000);
});
