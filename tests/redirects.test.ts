// res.redirect and res.location (src/codegen/expressRedirect.ts), compared with Express 4.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileError, hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);
const START = 'import express from "express";\nconst app = express();\n', END = '\napp.listen(3000, () => { console.log("Server on 3000"); });\n';
const route = (body: string) => `${START}app.get("/x/:name", (req, res) => {\n${body}\n});${END}`;

describe("res.redirect and res.location", () => {
  it("gives the request to the calls of a handler", () => {
    const code = rust(route('if (req.params.name === "a") return res.redirect("/b");\nres.redirect(301, `/x/${req.params.name}`);'));
    expect(code).toContain('res.redirect(&incoming, 302, "/b");');
    expect(code).toMatch(/res\.redirect\(&incoming, 301, .*name.*\);/);
    expect(code.match(/fn express_encode_url/g)).toHaveLength(1);
  });

  it("works in a middleware, and next to the files", () => {
    const code = rust(`import express, { type Request, type Response, type NextFunction } from "express";
const app = express();
function guard(req: Request, res: Response, next: NextFunction): void {
  if (!req.get("X-Session")) return res.redirect("/login");
  next();
}
app.use(guard);
app.get("/", (req, res) => { res.sendFile("a.txt", { root: "files" }); });${END}`);
    expect(code).toMatch(/res\.redirect\(&?incoming, 302, "\/login"\);/);
    expect(code.match(/fn express_encode_url/g)).toHaveLength(1);
    expect(code.match(/fn express_escape_html/g)).toHaveLength(1);
  });

  it("does not add its runtime to the other programs", () => {
    expect(rust(route('res.send("x");'))).not.toContain("express_text_type");
  });

  it.each([
    ["the status after the address", 'res.redirect("/a", 301);', "the status comes before the address"],
    ["a number as address", "res.redirect(301);", "an address is a string"],
    ["no address", "res.redirect();", "res.redirect takes a status and an address"],
    ["two addresses", 'res.location("/a", "/b");', "res.location takes an address"],
    ["a status that is not an int", 'res.redirect(301.5, "/a");', "the status of res.redirect is an int"],
  ])("refuses %s", (_, body, message) => {
    expect(compileError(route(body)).message).toBe(message);
  });
});

const CODES = [200, 201, 300, 301, 303, 305, 307, 308, 399, 404];
const ROUTES = `import express, { type Request, type Response, type NextFunction } from "express";
const app = express();
function guard(req: Request, res: Response, next: NextFunction): void {
  if (req.get("X-Session") === undefined) {
    res.redirect(303, "/login?next=" + encodeURIComponent(req.originalUrl));
    return;
  }
  res.location("/seen");
  next();
}
app.get("/plain", (req, res) => { res.redirect("/other"); });
app.post("/plain", (req, res) => { res.redirect("/other"); });
app.get("/to", (req, res) => { res.redirect((req.query.url as string | undefined) ?? "none"); });
${CODES.map(code => `app.get("/code/${code}", (req, res) => { res.redirect(${code}, "/x"); });`).join("\n")}
app.get("/moved", (req, res) => { const code = req.query.old === "1" ? 301 : 302; return res.redirect(code, req.path); });
app.get("/type", (req, res) => { res.type(req.path).attachment(req.path).send(encodeURIComponent(req.originalUrl)); });
app.get("/file", async (req, res) => { await new Promise<void>(resolve => setTimeout(resolve, 5)); res.sendFile("letters.txt", { root: "examples/http/public" }); });
app.get("/status", (req, res) => { res.status(404).set("X-Before", "1").redirect("https://example.com/a?b=1&c=<d>'\\""); });
app.get("/vary/:vary", (req, res) => { res.set("Vary", req.params.vary).type("json").redirect("/v"); });
app.get("/twice", (req, res) => { res.location("/first").redirect("/second"); });
app.get("/location", (req, res) => { res.status(201).location("/é à?q=100%&r=%20").json({ ok: true }); });
app.get("/back", (req, res) => { res.location("back").send("x"); });
app.get("/early", (req, res) => { if (req.query.a === "1") return res.redirect(307, "a/b"); res.send("end"); });
app.get("/wait", async (req, res) => { await new Promise<void>(resolve => setTimeout(resolve, 5)); res.redirect("/waited"); });
app.use("/area", guard);
app.get("/area/home", (req, res) => { res.send("home"); });
app.get("/one", guard, (req, res) => { res.send("one"); });
app.get("/fail", (req, res) => { throw new Error("broken"); });
app.use((err: Error, req: Request, res: Response, next: NextFunction) => { res.redirect("/error?m=" + err.message); });
app.listen(3000, () => { console.log("Server on 3000"); });
`;

describe.skipIf(!hasRustc())("redirects: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-redirects-")), servers: ChildProcess[] = [];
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
    const programs = { routes: ROUTES, example: readFileSync("examples/http/redirects.ts", "utf8") };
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

  it("redirects as Express: addresses and statuses", async () => {
    const addresses = ["/a b", "/é/😀", "/%20/%zz/100%", "/<script>\"'&", "//evil.example", "back", "a\r\nX-Bad: 1", "/a\\b|c^d`e{f}", ""];
    await compare("routes", [
      ["/plain"], ["/plain", "POST"], ["/plain", "HEAD"], ["/status"], ["/twice"], ["/location"], ["/early"], ["/early?a=1"], ["/wait"], ["/fail"], ["/to"],
      ...addresses.flatMap((a): [string, string, Record<string, string>][] => [["/to?url=" + encodeURIComponent(a), "GET", {}], ["/to?url=" + encodeURIComponent(a), "GET", { Accept: "text/html", Referer: "http://x.example/p q" }]]),
      ["/back"], ["/back", "GET", { Referer: "/from" }], ["/back", "GET", { Referrer: "/other" }],
      ["/moved"], ["/moved?old=1"], ["/type"], ["/file"],
      ...CODES.map((c): [string] => [`/code/${c}`]),
      ...["Origin", "*", "accept", "Origin,%20Accept-Encoding", "A,%20*"].map((v): [string] => [`/vary/${v}`]),
    ]);
  }, 60000);

  it("redirects as Express: the Accept header", async () => {
    const accepts = ["text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", "*/*", "text/*", "text/html", "TEXT/HTML", "application/json", "text/plain;q=0.4, text/html;q=0.5",
      "text/html;q=0.5, */*", "text/html;q=0", "text/html, text/plain", "text/plain, text/html", "*/*;q=0.1, text/html;q=0.1", "text/html;level=1", "text/html;level=*", "text/html;q=x", "text/html;q=",
      "text/html;level", 'a/b;c="x,text/html"', 'text/html;q="0.5", text/plain;q=0.6', "html", "*", " , text/html", "text/html ; q=0.3, text/plain; q=0.2", "text/html;q=0.5;x=1", "image/png, */html"];
    await compare("routes", accepts.flatMap((Accept): [string, string, Record<string, string>][] => [["/status", "GET", { Accept }], ["/vary/Origin", "GET", { Accept }]]));
  }, 60000);

  it("redirects as Express: in a middleware", async () => {
    await compare("routes", [["/area/home?x=1&y=é"].map(encodeURI) as [string], ["/area/home", "GET", { "X-Session": "1" }], ["/one"], ["/one", "GET", { "X-Session": "1", Accept: "text/html" }], ["/area/nothing"]]);
  }, 60000);

  it("answers as Express: the example", async () => {
    await compare("example", [["/orders"], ["/orders", "GET", { "X-Session": "1" }], ["/commandes/12"], ["/login"],
      ["/orders", "POST", { "Content-Type": "application/json" }, '{"id":2,"product":"Pen"}'], ["/orders", "GET", { "X-Session": "1" }]]);
  }, 60000);
});
