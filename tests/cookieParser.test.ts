// cookie-parser (src/codegen/expressCookieParser.ts), compared with cookie-parser 1.4 and Express 4.
import { createHmac } from "node:crypto";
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
const START = 'import express from "express";\nimport cookieParser from "cookie-parser";\nconst app = express();\n', END = '\napp.listen(3000, () => { console.log("Server on 3000"); });\n';
const program = (use: string, body: string) => `${START}${use}\napp.get("/x/:name", (req, res) => {\n${body}\n});${END}`;
const PLAIN = "app.use(cookieParser());", SIGNED = 'app.use(cookieParser("secret"));';

describe("cookie-parser", () => {
  it("reads the cookies from the header, without a layer", () => {
    const code = rust(program(PLAIN, 'res.send(req.cookies.theme ?? "light");'));
    expect(code).toContain('incoming.cookie("theme")');
    expect(code).not.toContain("express_cookie_secrets");
    expect(code).not.toContain("sha2");
    expect(code).not.toContain(".layer(from_fn(");
  });

  it("keeps the secrets at the start of the server", () => {
    const code = rust(program('const KEY = process.env.KEY ?? "k";\napp.use(cookieParser([KEY, "old"]));', 'res.cookie("a", "b", { signed: true }).send(req.signedCookies.a ?? "");'));
    expect(code).toContain('express_cookie_secrets(&[Some(KEY.as_str()), Some("old")]);');
    expect(code).toContain('incoming.signed_cookie("a")');
    expect(code).toContain('res.cookie("a", "b", ExpressCookie { signed: true, ..Default::default() })');
  });

  it.each([
    ["cookies without cookieParser", "", 'res.send(req.cookies.a ?? "");', "req.cookies needs app.use(cookieParser()) before the routes"],
    ["signed cookies without a secret", PLAIN, 'res.send(req.signedCookies.a ?? "");', 'cookieParser("secret") required for signed cookies'],
    ["a signed cookie without a secret", PLAIN, 'res.cookie("a", "b", { signed: true }).send("x");', 'cookieParser("secret") required for signed cookies'],
    ["the options", 'app.use(cookieParser("a", {}));', 'res.send("x");', "the options of cookieParser are not supported yet"],
    ["the function itself", "app.use(cookieParser);", 'res.send("x");', "call cookieParser: app.use(cookieParser())"],
    ["a secret that is a number", "app.use(cookieParser(3));", 'res.send("x");', "the secret of the cookies is a string"],
    ["two parsers", PLAIN + "\n" + SIGNED, 'res.send("x");', "this middleware is already used"],
    ["a cookie that is a number", PLAIN, "const n = req.cookies.n as int; res.json(n);", "req.cookies.n may be missing: cast it to string | undefined"],
  ])("refuses %s", (_, use, body, message) => {
    expect(compileError(program(use, body)).message).toBe(message);
  });
});

const ROUTES = `import express, { type Request, type Response, type NextFunction } from "express";
import cookieParser from "cookie-parser";
interface Cart { id: int; items: string[]; total: double }
const app = express();
app.use(cookieParser(["new secret", "${"old".repeat(30)}"]));
function signedIn(req: Request, res: Response, next: NextFunction): void {
  if (!req.signedCookies.user) return res.redirect("/login");
  next();
}
app.get("/plain", (req, res) => { res.send(req.cookies.a ?? "nothing"); });
app.get("/index", (req, res) => { const v = req.cookies["a-b"] as string | undefined; res.send(v ?? "nothing"); });
app.get("/test", (req, res) => { res.json({ dark: req.cookies.theme === "dark", any: req.cookies.theme ? 1 : 0 }); });
app.get("/cart", (req, res) => { const cart = req.cookies.cart as Cart | undefined; res.json({ n: cart?.items.length ?? -1, total: cart?.total ?? 0 }); });
app.get("/signed", (req, res) => { const v = req.signedCookies.a; res.json({ plain: req.cookies.a ?? "none", ok: v ? v : "none" }); });
app.get("/signedCart", (req, res) => { const cart = req.signedCookies.cart as Cart | undefined; res.json({ n: cart ? cart.items.length : -1 }); });
app.get("/me", signedIn, (req, res) => { res.send("me"); });
app.get("/set/:v", (req, res) => { const cart: Cart = { id: 1, items: ["é"], total: 2 }; res.cookie("a", req.params.v, { signed: true }).cookie("cart", cart, { signed: true, path: "/x" }).cookie("b", "1", { signed: false }).send("x"); });
app.listen(3000, () => { console.log("Server on 3000"); });
`;

/** The Cookie header of a signed value. */
const sign = (value: string, secret: string) => "s:" + value + "." + createHmac("sha256", secret).update(value).digest("base64").replace(/=+$/, "");

describe.skipIf(!hasRustc())("cookie-parser: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-cookie-parser-")), servers: ChildProcess[] = [];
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
    const programs = { routes: ROUTES, example: readFileSync("examples/http/sessions.ts", "utf8") };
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
      for (const reply of [native!, node!]) if (reply.headers["set-cookie"]) checkDates(reply);
      expect(native, `${method ?? "GET"} ${path} ${JSON.stringify(headers)}`).toEqual(node);
    }
  }

  const cookie = (path: string, ...headers: string[]) => headers.map((Cookie): [string, string, Record<string, string>] => [path, "GET", { Cookie }]);

  it("reads the cookies as cookie-parser", async () => {
    await compare("routes", [
      ["/plain"], ["/test"], ["/cart"],
      ...cookie("/plain", "a=1", "b=2; a=1", "a=1; a=2", " a = 1 ;b=2", 'a="x y"', 'a="', 'a=""', "a=", "a", "=1", "a=b=c", "a=%C3%A9", "a=%zz", "a=%C3", "a=%E2%82x%AC", "a=100%", "a=x%2", "A=1", "aa=1", "a=1;", ";;a=1", "x;a=1", "a=\t1\t",
        "a=j:", "a=j:%22text%22", 'a=j:""', "a=j:null", "a=j:0", "a=j:false", "a=j:{bad", "a=s:x.y", "a=s:", "a=+"),
      ...cookie("/index", "a-b=1"), ...cookie("/test", "theme=dark", "theme=light", "theme="),
      ...cookie("/cart", "cart=" + encodeURIComponent('j:{"id":1,"items":["a","b"],"total":2.5}'), "other=1"),
    ]);
  }, 60000);

  it("reads an object that is not the expected one as absent", async () => {
    // Under Node.js the program gets the text or the other object, and cart.items.length fails: 500.
    for (const value of ["j:{bad", "text", 'j:{"id":"x"}', "j:[1]"]) {
      const reply = await request(ports["routes-native"]!, "/cart", "GET", { Cookie: "cart=" + encodeURIComponent(value) });
      expect([reply.status, reply.body]).toEqual([200, '{"n":-1,"total":0}']);
    }
  }, 60000);

  it("believes only the cookies that a secret signed", async () => {
    const old = "old".repeat(30), good = sign("me.you", "new secret");
    const values = [good, sign("me", old), sign("é", old), sign("", "new secret"), sign("me", "other"), good + "x", good.slice(0, -1), good.replace("me", "mE"), "s:me", "s:.", "me", sign('j:"text"', old)];
    const cart = sign('j:{"id":1,"items":["a"],"total":1}', "new secret");
    await compare("routes", [["/signed"], ["/me"], ...cookie("/signed", ...values.flatMap(v => ["a=" + encodeURIComponent(v), 'a="' + encodeURIComponent(v) + '"'])),
      ...cookie("/me", ...values.map(v => "user=" + encodeURIComponent(v))), ...cookie("/signedCart", "cart=" + encodeURIComponent(cart), "cart=" + encodeURIComponent(cart.replace("1", "2"))),
      ["/set/x"], ["/set/a.b%20%C3%A9"]]);
  }, 60000);

  it("answers as Express: the example", async () => {
    const user = "user=" + encodeURIComponent(sign("ada", "only for this example")), cart = "cart=" + encodeURIComponent('j:{"items":["pen"]}');
    await compare("example", [["/"], ...cookie("/", "theme=dark; " + cart), ["/cart/book", "POST"], ["/cart/book", "POST", { Cookie: cart }], ["/login/ada", "POST"], ["/me"], ...cookie("/me", user, user + "x")]);
  }, 60000);
});
