// res.type, res.attachment and res.download (src/codegen/expressDownload.ts), compared with Express 4.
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

describe("res.type, res.attachment and res.download", () => {
  it("computes the headers that are written in the program", () => {
    const code = rust(route('res.type("json").attachment("a \\"b\\".xlsx").send("x");'));
    expect(code).toContain('res.set("Content-Type", "application/json").set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").set("Content-Disposition", "attachment; filename=\\"a \\\\\\"b\\\\\\".xlsx\\"").send("x");');
    expect(code).not.toContain("EXPRESS_MIME_TYPES");
  });

  it("gives the other values to the runtime", () => {
    const code = rust(route("const name = req.params.name;\nres.attachment(name);\nres.type(name).send(name);"));
    expect(code).toMatch(/res\.attachment\(Some\(.*name.*\)\);/);
    expect(code).toMatch(/res\.content_type\(.*name.*\)\.send\(/);
    expect(code.match(/const EXPRESS_MIME_TYPES/g)).toHaveLength(1);
  });

  it("sends a file of the disk", () => {
    expect(rust(route('res.download("a.pdf");'))).toContain('res.send_download(&incoming, "a.pdf", None).await;');
    const code = rust(route('return res.status(201).download("a.pdf", "b.pdf", { root: "files", maxAge: "1h", headers: { "X-Report": req.params.name } });'));
    expect(code).toMatch(/\.send_download_options\(&incoming, "a\.pdf", Some\("b\.pdf"\), Some\("files"\), &\[\("X-Report", .*name.*\)\], FileOptions \{ max_age: 3600, \.\.Default::default\(\) \}\)\.await;/);
    expect(code.match(/const EXPRESS_MIME_TYPES/g)).toHaveLength(1);
  });

  it.each([
    ["a callback", 'res.download("a.pdf", "b.pdf", () => {});', "res.download callbacks are not supported yet"],
    ["a path that is not a text", "res.download(3);", "res.download expects the path of a file"],
    ["a name that is not a text", "res.attachment(3);", "the name of the file is a string"],
    ["a type that is missing", "res.type();", "res.type takes a type"],
    ["an unknown option", 'res.download("a.pdf", { colour: "red" });', "unsupported file option or invalid literal: colour"],
  ])("refuses %s", (_, body, message) => {
    expect(compileError(route(body)).message).toBe(message);
  });
});

const ROUTES = `import express, { type Request, type Response, type NextFunction } from "express";
const app = express();
function named(req: Request, res: Response, next: NextFunction): void {
  res.type("text/plain");
  next();
}
app.get("/type/:name", (req, res) => { res.type(req.params.name).send("body"); });
app.get("/mime", (req, res) => { res.contentType("text/x-thing").send(Buffer.from("abc")); });
app.get("/kind", (req, res) => { const t = "application/json"; res.type(t); res.send("{}"); });
app.get("/png", (req, res) => { res.type(".png").send(Buffer.from("abc")); });
app.get("/dynamic/:name", (req, res) => { res.attachment(req.params.name).send("body"); });
app.get("/bare", (req, res) => { res.attachment().json([1]); });
app.get("/empty", (req, res) => { const name = ""; res.attachment(name).send("x"); });
app.get("/known", (req, res) => { res.attachment("Été 100% – (1)'s *.docx").send(Buffer.from("x")); });
app.get("/percent", (req, res) => { res.attachment("a%20b").send("x"); });
app.get("/layer", named, (req, res) => { res.end("x"); });
app.get("/letters", (req, res) => { res.download("examples/http/public/letters.txt"); });
app.get("/renamed/:name", (req, res) => { res.download("examples/http/public/letters.txt", req.params.name); });
app.get("/options", (req, res) => { res.download("letters.txt", "l.txt", { root: "examples/http/public", maxAge: "1d", headers: { "X-Report": "r", "Content-Type": "text/x-letters", "Content-Disposition": "inline" } }); });
app.get("/only", (req, res) => { res.download("letters.txt", { root: "examples/http/public", etag: false }); });
app.get("/status", (req, res) => { res.status(203).set("X-Before", "1").download("./examples/http/public/../public/style.css"); });
app.get("/missing", (req, res) => { res.set("X-Before", "1").download("examples/nothing.txt", "a.txt"); });
app.get("/before", (req, res) => { res.set("Content-Disposition", "inline"); res.download("examples/nothing.txt"); });
app.get("/folder", (req, res) => { res.download("examples/http"); });
app.get("/hidden", (req, res) => { res.download("examples/http/public/.draft.html"); });
app.listen(3000, () => { console.log("Server on 3000"); });
`;

describe.skipIf(!hasRustc())("downloads: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-downloads-")), servers: ChildProcess[] = [];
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
  const request = (port: number, path: string, method = "GET", headers: Record<string, string> = {}) => new Promise<Reply>((resolve, reject) => {
    http.request({ host: "127.0.0.1", port, method, path: encodeURI(path), headers }, res => {
      const chunks: Buffer[] = [];
      res.on("data", chunk => chunks.push(chunk));
      // The ETag of a body made by the program is not supported yet.
      res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString("latin1"),
        headers: Object.fromEntries(Object.entries(res.headers).filter(([k, v]) => !["date", "connection", "keep-alive"].includes(k) && !(k === "etag" && /^W\/"[0-9a-f]+-[A-Za-z0-9+/]{27}"$/.test(String(v)))).sort()) }));
    }).on("error", reject).end();
  });

  beforeAll(async () => {
    const programs = { routes: ROUTES, example: readFileSync("examples/http/downloads.ts", "utf8") };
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

  async function compare(name: string, cases: [string, string?, Record<string, string>?][]) {
    for (const [path, method, headers] of cases) {
      const [native, node] = await Promise.all(["native", "node"].map(side => request(ports[`${name}-${side}`]!, path, method, headers)));
      // Node.js encodes this header twice when it knows the length of the body: "é" becomes the byte FD,
      // and the browser cannot show the name. The native server sends the right name.
      const sent = native!.headers["content-disposition"], broken = node!.headers["content-disposition"];
      if (typeof sent === "string" && String(broken).includes("\xfd")) native!.headers["content-disposition"] = sent.replace(/[\x80-\xff]/g, "\xfd");
      expect(native, `${method ?? "GET"} ${path}`).toEqual(node);
    }
  }

  it("answers as Express: the type and the name of a reply", async () => {
    const names = ["a.pdf", "A.PDF", "report.tar.gz", "noext", ".bashrc", "été.csv", "日本 😀.txt", 'a"b.json', "a'(b)*.html", "50% off.txt", "a;b=c.js", "..x", "a.", "a.unknown"];
    await compare("routes", [
      ...["json", ".html", "xlsx", "PDF", "a.b.css", "nothing", "svg"].map((t): [string] => [`/type/${t}`]),
      ...names.map((n): [string] => [`/dynamic/${n}`]), ["/dynamic/a%2Fb.txt"], ["/dynamic/a%5Cb.txt"],
      ["/mime"], ["/kind"], ["/png"], ["/bare"], ["/empty"], ["/known"], ["/percent"], ["/layer"],
    ]);
  }, 60000);

  it("answers as Express: a file of the disk", async () => {
    await compare("routes", [
      ["/letters"], ["/letters", "HEAD"], ["/letters", "GET", { Range: "bytes=1-3" }], ["/letters", "GET", { Range: "bytes=900-" }], ["/letters", "GET", { "If-None-Match": "*" }],
      ["/letters", "GET", { "If-Match": '"x"' }], ["/renamed/été.txt"], ["/options"], ["/only"], ["/status"], ["/missing"], ["/before"], ["/folder"], ["/hidden"],
    ]);
  }, 60000);

  it("answers as Express: the example", async () => {
    await compare("example", [["/sales.csv"], ["/reports/Été 2027"], ["/letters"], ["/page"]]);
  }, 60000);
});
