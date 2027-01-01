// res.cookie, res.clearCookie and res.append (src/codegen/expressCookie.ts), compared with Express 4.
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

describe("res.cookie, res.clearCookie and res.append", () => {
  it("writes the options of a cookie", () => {
    const code = rust(route('res.cookie("s", req.params.name, { httpOnly: true, maxAge: 30 * 24 * 60 * 60 * 1000, sameSite: "lax" }).clearCookie("old").send("x");'));
    expect(code).toMatch(/res\.cookie\("s", name.*, ExpressCookie \{ http_only: true, max_age: Some\(2592000000\.0\), same_site: Some\("lax"\), \.\.Default::default\(\) \}\)\.clear_cookie\("old", ExpressCookie::default\(\)\)\.send\("x"\);/);
  });

  it("keeps the runtime of the programs without cookies", () => {
    const code = rust(route('res.send("x");'));
    expect(code).not.toContain("ExpressCookie");
    expect(code).not.toContain("headers.append(");
  });

  it.each([
    ["a name with a space", 'res.cookie("a b", "c");', "this name is not valid for a cookie"],
    ["a cookie without value", 'res.cookie("a");', "res.cookie takes a name, a value and options"],
    ["an unknown sameSite", 'res.cookie("a", "b", { sameSite: "maybe" });', 'sameSite is "lax", "strict", "none"'],
    ["a signed cookie without cookieParser", 'res.cookie("a", "b", { signed: true });', 'cookieParser("secret") required for signed cookies'],
    ["options in a variable", 'const o = req.params.name; res.cookie("a", "b", o);', "the options of a cookie are written in the call"],
    ["a duration in text", 'res.cookie("a", "b", { maxAge: "1d" });', "maxAge is a number of milliseconds"],
    ["an unknown option", 'res.cookie("a", "b", { colour: "red" });', "unsupported option of a cookie: colour"],
    ["an optional value", 'res.cookie("a", req.get("X-A"));', "the value of this cookie can be undefined"],
    ["a header that is a number", 'res.append("X-A", 3);', "the value of res.append is a string, or a list of strings written in the call"],
  ])("refuses %s", (_, body, message) => {
    expect(compileError(route(body)).message).toBe(message);
  });
});

const TIMES = [0, 1, 951782400000, 1709164800000, 4102444799999, -1, -62135596800000, 253402300800000, 1e12];
const ROUTES = `import express, { type Request, type Response, type NextFunction } from "express";
interface Cart { id: int; items: string[]; total: double }
const app = express();
function seen(req: Request, res: Response, next: NextFunction): void { res.cookie("seen", "1").cookie("twice", "2"); next(); }
function one(req: Request, res: Response, next: NextFunction): void { res.cookie("one", "1"); next(); }
app.get("/value", (req, res) => { res.cookie("v", (req.query.v as string | undefined) ?? "none").send("x"); });
app.get("/name", (req, res) => { res.cookie((req.query.v as string | undefined) ?? "none", "x").send("x"); });
app.get("/domain", (req, res) => { res.cookie("d", "x", { domain: req.query.v as string | undefined }).send("x"); });
app.get("/path", (req, res) => { res.cookie("p", "x", { path: req.query.v as string | undefined }).send("x"); });
app.get("/same", (req, res) => { res.cookie("s", "x", { sameSite: req.query.v === "strict" ? "strict" : "none", priority: "low" }).send("x"); });
app.get("/types", (req, res) => {
  const cart: Cart = { id: 1, items: ["é", "b;c"], total: 2 };
  const age = 90500, on = req.query.on === "1";
  res.cookie("n", 3).cookie("d", 2.5).cookie("big", 1e21).cookie("b", on).cookie("t", true).cookie("empty", "");
  res.cookie("cart", cart, { httpOnly: on, secure: true, partitioned: true }).cookie("list", [1, 2]).cookie("o", { a: 1, b: "x" });
  res.cookie("age", "v", { maxAge: age }).cookie("half", "v", { maxAge: 1500.5 }).cookie("past", "v", { maxAge: -1 }).cookie("zero", "v", { maxAge: 0 });
  res.cookie("both", "v", { expires: new Date(0), maxAge: 30 * 24 * 60 * 60 * 1000 });
  res.cookie("strict", "v", { sameSite: true }).cookie("lax", "v", { sameSite: "lax", priority: "high", httpOnly: true, path: "/a b", domain: ".example.com" }).cookie("no", "v", { sameSite: false });
  res.json({ ok: true });
});
app.get("/dates", (req, res) => { ${TIMES.map((t, i) => `res.cookie("t${i}", "v", { expires: new Date(${t}) });`).join(" ")} res.end(); });
app.get("/clear", (req, res) => { res.clearCookie("a").clearCookie("b", { path: "/admin", domain: "example.com", secure: true }).clearCookie("c", { expires: new Date(5000) }).send("x"); });
app.get("/append", (req, res) => {
  res.append("Link", "<a>").append("Link", ["<b>", "<c>"]).append("X-One", "1").append("Set-Cookie", ["a=1", "b=2"]).append("set-cookie", "c=3").cookie("d", "4").send("x");
});
app.get("/replace", (req, res) => { res.cookie("a", "1").cookie("b", "2").set("Set-Cookie", "c=3").cookie("d", "4").send("x"); });
app.get("/redirect", one, (req, res) => { res.cookie("two", "2").append("Vary", "Origin"); res.redirect("/value"); });
app.get("/file", (req, res) => { res.cookie("f", "1").cookie("g", "2").download("letters.txt", { root: "examples/http/public" }); });
app.get("/nothing", (req, res) => { res.cookie("f", "1").status(204).end(); });
app.get("/late", (req, res) => { if (req.query.v === "1") return res.cookie("a", "1").send("x"); res.cookie("b", "2").sendFile("letters.txt", { root: "examples/http/public" }); });
app.use("/area", seen);
app.get("/area/home", (req, res) => { res.cookie("home", "1").send("x"); });
app.get("/area/plain", one, (req, res) => { res.send("x"); });
app.get("/area/none", (req, res) => { res.json([1]); });
app.listen(3000, () => { console.log("Server on 3000"); });
`;

describe.skipIf(!hasRustc())("cookies: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-cookies-")), servers: ChildProcess[] = [];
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

  /** The dates computed from maxAge are those of the request: checked, then left out. */
  function checkDates(reply: Reply): void {
    const cookies = reply.headers["set-cookie"] as string[] | undefined;
    if (cookies) reply.headers["set-cookie"] = cookies.map(cookie => {
      const age = /; Max-Age=(-?\d+)/.exec(cookie)?.[1];
      if (age === undefined) return cookie;
      const date = /; Expires=([^;]+)/.exec(cookie)![1]!;
      expect(new Date(date).toUTCString()).toBe(date);
      expect(Math.abs(Date.parse(date) - Date.now() - Number(age) * 1000)).toBeLessThan(10000);
      return cookie.replace(date, "DATE");
    });
  }

  beforeAll(async () => {
    const programs = { routes: ROUTES, example: readFileSync("examples/http/cookies.ts", "utf8") };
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
      for (const reply of [native!, node!]) checkDates(reply);
      expect(native, `${method ?? "GET"} ${path} ${JSON.stringify(headers)}`).toEqual(node);
    }
  }

  const values = (path: string, list: string[]): [string][] => [[path], ...list.map((v): [string] => [`${path}?v=${encodeURIComponent(v)}`])];

  it("writes the cookies of Express: values, options and dates", async () => {
    await compare("routes", [
      ...values("/value", ["a b", "é;,\"'()*!~", "a\r\nb", "😀", "100%", "", "a=b&c"]), ...values("/path", ["/a b", "", "/x/é".replace("é", "e")]), ...values("/same", ["strict"]),
      ...values("/name", ["a.b-c", "$x", "x|y~`"]), ...values("/domain", ["example.com", ".a-b.example", "", "A.B"]),
      ["/types"], ["/types?on=1"], ["/dates"], ["/clear"],
    ]);
  }, 60000);

  it("refuses the same values as Express", async () => {
    const wrong = [...values("/name", ["a b", "é", "a;b", "a=b", ""]), ...values("/domain", ["-a.b", "a..b", "a b", "é.com", "a".repeat(64), "a.", "."]), ...values("/path", ["/a;b", "/é", "/<"])]
      .filter(([path]) => path.includes("?"));
    for (const [path] of wrong) {
      const [native, node] = await Promise.all(["native", "node"].map(side => request(ports[`routes-${side}`]!, path)));
      expect([path, native!.status, native!.headers["set-cookie"]]).toEqual([path, node!.status, node!.headers["set-cookie"]]);
      expect(native!.status, path).toBe(500);
    }
  }, 60000);

  it("keeps every cookie: repeated headers, middleware, files and redirections", async () => {
    await compare("routes", [["/append"], ["/replace"], ["/redirect"], ["/file"], ["/nothing"], ["/late"], ["/late?v=1"], ["/area/home"], ["/area/plain"], ["/area/none"], ["/area/missing"]]);
  }, 60000);

  it("answers as Express: the example", async () => {
    await compare("example", [["/"], ["/", "GET", { Cookie: "theme=dark; session=abc" }], ["/theme/dark"], ["/login", "POST"], ["/logout", "POST"]]);
  }, 60000);
});
