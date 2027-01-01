// The callbacks of res.sendFile and res.download (src/codegen/expressFileDone.ts), compared with Express 4.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

describe("the callbacks of res.sendFile and res.download", () => {
  it("gives the error and the response to the callback", () => {
    const code = rust(route('const name = req.params.name;\nres.download(name, "a.txt", err => { if (err) return res.sendStatus(404); console.log(name); });'));
    expect(code).toMatch(/res\.download_then\(&incoming, name\.as_str\(\), Some\("a\.txt"\), None, &\[\], FileOptions::default\(\), \{\s+let name = name\.clone\(\);\s+move \|err: Option<crate::RustTsError>, res: &mut ExpressResponse\| Box::pin\(async move \{/);
  });

  it("keeps the runtime of the files without callback", () => {
    const code = rust(route('res.download("a.txt");'));
    expect(code).not.toContain("express_send_report");
    expect(code).not.toContain("futures_core");
  });

  it.each([
    ["a callback with two parameters", 'res.download("a", (err, x) => {});', "the callback of res.download takes the error"],
    ["an error that is a number", 'res.download("a", (err: int) => {});', "the callback takes an Error"],
  ])("refuses %s", (_, body, message) => {
    expect(compileError(route(body)).message).toBe(message);
  });

  it("refuses a variable that the handlers modify", () => {
    const code = `${START}let sent = 0;\napp.get("/", (req, res) => { res.download("a", () => { sent += 1; }); });${END}`;
    expect(compileError(code).message).toBe("the callback of a file cannot use `sent`, which the handlers modify");
  });
});

const ROUTES = `import express from "express";
import { unlinkSync } from "node:fs";
interface FileError extends Error { status?: int; code?: string }
const app = express();
const DIR = process.env.FILES ?? "";
app.get("/letters/:tag", (req, res) => {
  const tag = req.params.tag;
  res.download("examples/http/public/letters.txt", tag + ".txt", err => { console.log("letters", tag, req.path, err ? err.message : "sent", res.headersSent); });
});
app.get("/reply", (req, res) => { res.set("X-A", "1").download("missing.txt", err => { if (err) return res.status(410).send("gone"); }); });
app.get("/root", (req, res) => {
  res.sendFile(req.query.f as string | undefined ?? "letters.txt", { root: "examples/http/public", maxAge: "1h" }, (err: Error) => {
    if (err) { console.log(err.name + ": " + err.message); if (!res.headersSent) res.type("txt").sendStatus(400); return; }
    console.log("root sent");
  });
});
app.get("/fields", (req, res) => { res.sendFile("none.txt", { root: "examples" }, (err: FileError) => { res.json({ status: err?.status ?? 0, code: err?.code ?? "none" }); }); });
app.get("/next", (req, res, next) => { res.sendFile((req.query.f as string | undefined) ?? "letters.txt", { root: "examples/http/public" }, err => { if (err) next(err); }); });
app.get("/other", (req, res) => { res.sendFile("none.txt", { root: "examples" }, err => { if (err) res.sendFile("letters.txt", { root: "examples/http/public" }); }); });
app.get("/wait", (req, res) => { res.download("none.txt", "x", { headers: { "X-B": "2" } }, async err => { await new Promise<void>(resolve => setTimeout(resolve, 5)); if (err) res.redirect("/letters/a"); }); });
app.get("/empty", (req, res) => { res.sendFile("empty.txt", { root: DIR }, err => { console.log("empty", err ? "failed" : "sent"); }); });
app.get("/once/:side", (req, res) => { const file = "once-" + req.params.side + ".txt"; res.download(file, "once.txt", { root: DIR }, err => { if (!err) unlinkSync(DIR + "/" + file); console.log("removed"); }); });
app.get("/large", (req, res) => { res.sendFile("large.bin", { root: DIR }, err => { console.log("large", err ? err.message : "sent", res.headersSent); }); });
app.listen(3000, () => { console.log("Server on 3000"); });
`;

describe.skipIf(!hasRustc())("callbacks of files: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-file-callbacks-")), servers: ChildProcess[] = [];
  const exe = (name: string) => join(dir, process.platform === "win32" ? `${name}.exe` : name);
  const ports: Record<string, number> = {}, logs: Record<string, string> = {};
  const LARGE = 40_000_000;
  const freePort = () => new Promise<number>(resolve => {
    const probe = createServer().listen(0, "127.0.0.1", () => { const { port } = probe.address() as AddressInfo; probe.close(() => resolve(port)); });
  });
  const start = (log: string, command: string, args: string[], env: NodeJS.ProcessEnv = {}) => new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { env: { ...process.env, ...env } });
    servers.push(child);
    child.stderr!.resume();
    child.stdout!.on("data", text => { logs[log] = (logs[log] ?? "") + String(text); if (String(text).includes("Server on")) resolve(); });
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
    writeFileSync(join(dir, "large.bin"), Buffer.alloc(LARGE, 7));
    writeFileSync(join(dir, "empty.txt"), "");
    for (const side of ["native", "node"]) writeFileSync(join(dir, `once-${side}.txt`), "once");
    const programs = { routes: ROUTES, example: readFileSync("examples/http/temporaryFiles.ts", "utf8") };
    await Promise.all(Object.entries(programs).map(async ([name, source]) => {
      for (const side of ["native", "node"]) {
        ports[`${name}-${side}`] = await freePort();
        writeFileSync(join(dir, `${name}-${side}.ts`), source.replace("app.listen(3000", `app.listen(${ports[`${name}-${side}`]}`));
      }
      const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, `${name}-native.ts`), "--dev", "-o", exe(name)]);
      expect(build.stderr).not.toMatch(/warning/);
      await start(`${name}-native`, exe(name), [], { FILES: dir });
      await start(`${name}-node`, process.execPath, ["--import", "tsx", join(dir, `${name}-node.ts`)], { FILES: dir, NODE_ENV: "production", NODE_PATH: join(process.cwd(), "node_modules") });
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

  async function compare(name: string, cases: [string, string?, Record<string, string>?, string?][], written = false) {
    for (const [path, method, headers, body] of cases) {
      const [native, node] = await Promise.all(["native", "node"].map(side => request(ports[`${name}-${side}`]!, path, method, headers, body)));
      // Each program writes its own file: its date is not the same.
      if (written) for (const reply of [native!, node!]) for (const key of ["etag", "last-modified"]) { expect(reply.headers[key]).toBeDefined(); delete reply.headers[key]; }
      expect(native, `${method ?? "GET"} ${path} ${JSON.stringify(headers)}`).toEqual(node);
    }
  }

  /** What the two servers printed since the last call, once both printed `lines` lines. */
  const read: Record<string, number> = {};
  async function printed(name: string, lines: number): Promise<void> {
    const keys = [`${name}-native`, `${name}-node`];
    const fresh = (key: string) => (logs[key] ?? "").split("\n").slice(0, -1).filter(line => !line.startsWith("Server on")).slice(read[key] ?? 0);
    for (let tries = 0; tries < 200 && keys.some(key => fresh(key).length < lines); tries++) await new Promise(resolve => setTimeout(resolve, 25));
    await new Promise(resolve => setTimeout(resolve, 50));
    const [native, node] = keys.map(key => { const out = fresh(key); read[key] = (read[key] ?? 0) + out.length; return out; });
    expect(native).toEqual(node);
    expect(native).toHaveLength(lines);
  }

  it("runs the callback after the reply, as Express", async () => {
    await compare("routes", [["/letters/é"].map(encodeURI) as [string], ["/letters/b", "HEAD"], ["/letters/c", "GET", { Range: "bytes=1-3" }], ["/letters/d", "GET", { "If-None-Match": "*" }], ["/root"], ["/empty"]]);
    await printed("routes", 6);
  }, 60000);

  it("gives the errors to the callback, which replies", async () => {
    await compare("routes", [["/reply"], ["/fields"], ["/next"], ["/next?f=none"], ["/next?f=../x"], ["/other"], ["/wait"],
      ["/letters/e"], ["/next", "GET", { Range: "bytes=900-" }], ["/next", "GET", { "If-Match": '"x"' }], ["/root?f=.env"], ["/root?f=../../x"], ["/root?f=docs"], ["/root", "GET", { Range: "bytes=900-" }], ["/root", "GET", { "If-Match": '"x"' }]]);
    await printed("routes", 6);
  }, 60000);

  it("sends a large file, and sees that the client left", async () => {
    await compare("routes", [["/large"]]);
    await printed("routes", 1);
    await Promise.all(["native", "node"].map(side => new Promise<void>(resolve => {
      const req = http.get({ host: "127.0.0.1", port: ports[`routes-${side}`]!, path: "/large" }, res => { res.once("data", () => { req.destroy(); resolve(); }); res.on("error", () => {}); });
      req.on("error", () => {});
    })));
    await printed("routes", 1);
    expect(logs["routes-native"]).toContain("large Request aborted true");
  }, 60000);

  it("removes a file once it is sent", async () => {
    for (const side of ["native", "node"]) expect(await request(ports[`routes-${side}`]!, `/once/${side}`)).toMatchObject({ status: 200, body: "once" });
    await printed("routes", 1);
    for (const side of ["native", "node"]) expect(existsSync(join(dir, `once-${side}.txt`))).toBe(false);
  }, 60000);

  it("answers as Express: the example", async () => {
    await compare("example", [["/report"]], true);
    await compare("example", [["/files/nothing.txt"], ["/files/letters.txt"]]);
    await printed("example", 2);
  }, 60000);
});
