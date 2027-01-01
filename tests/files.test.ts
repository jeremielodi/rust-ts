// Static files: express.static and res.sendFile (src/codegen/expressStatic.ts, with the
// runtime of send in src/codegen/expressSend.ts) and the catch-all route app.get("*")
// (src/codegen/expressCatchAll.ts), compared with Express on examples/http/files.ts.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MIME_TYPES } from "../src/codegen/mimeTypes.js";
import { compileProject } from "../src/compiler.js";
import { CompileError } from "../src/diagnostics.js";
import { hasRustc } from "./helpers.js";

const run = promisify(execFile);
const header = 'import express from "express";\nimport { resolve } from "node:path";\n\nconst app = express();\n';
const compileApp = (body: string) => compileProject(header + body + "\napp.listen(3000);\n");

function errorOf(body: string): CompileError {
  try {
    compileApp(body);
  } catch (error) {
    if (error instanceof CompileError) return error;
    throw error;
  }
  throw new Error("a compile error was expected");
}

describe("Express static files", () => {
  it("adds express.static as a layer in Express order, with the GET routes declared before it", () => {
    const p = compileApp(`app.use(express.json());
app.get("/api/users/:id", (req, res) => {
  res.json({ id: req.params.id });
});
app.post("/api/users", (req, res) => {
  res.status(201).json({});
});
app.use(express.static("public"));
app.use("/assets", express.static(resolve("public")));`);
    expect(p.rust).toContain('.layer(from_fn_with_state(ExpressStatic::new(resolve(&["public"]).as_str(), "/assets", &["/api/users/:id"]), express_static))\n' +
      '        .layer(from_fn_with_state(ExpressStatic::new("public", "/", &["/api/users/:id"]), express_static))\n' +
      "        .layer(from_fn(express_json));");
    const runtime = p.runtime.find(f => f.path === "rust_ts/express.rs")!.code;
    expect(runtime).toContain("pub async fn express_static(");
    expect(runtime).toContain('("css", "text/css"),');
  });

  it("sends a file from a route handler, with the request it answers", () => {
    const p = compileApp(`app.get("/home", (req, res) => {
  res.sendFile(resolve("public", "index.html"));
});
app.get("/download", (req, res) => {
  const name = "report.csv";
  res.set("Content-Disposition", "attachment").sendFile(name, { root: "exports" });
});`);
    expect(p.rust).toContain("async fn get_home(incoming: ExpressIncoming) -> ExpressResponse {");
    expect(p.rust).toContain('res.send_file(&incoming, resolve(&["public", "index.html"]).as_str(), None).await;');
    expect(p.rust).toContain('res.set("Content-Disposition", "attachment").send_file(&incoming, name.as_str(), Some("exports")).await;');
  });

  it("routes the catch-all to every path, and the GET requests of the paths without GET", () => {
    const p = compileApp(`app.post("/orders", (req, res) => {
  res.status(201).json({});
});
app.get("*", (req, res) => {
  res.sendFile(resolve("public/index.html"));
});
app.put("/orders", (req, res) => {
  res.json({});
});`);
    expect(p.rust).toContain('.route("/orders", express_route(post(post_orders).get(get_all).put(put_orders), "POST,GET,HEAD,PUT"))');
    expect(p.rust).toContain('.route("/{*path}", express_route(get(get_all), "GET,HEAD").layer(from_fn(express_decode_path)))');
    expect(p.rust).toContain('.route("/", express_route(get(get_all), "GET,HEAD"))');
  });

  it("keeps the MIME table of send sorted for its binary search", () => {
    const extensions = MIME_TYPES.trim().split("\n").map(line => line.split(" ")[0]!);
    expect(extensions.length).toBeGreaterThan(1000);
    expect(extensions.every(e => /^[a-z0-9_.+-]+$/.test(e))).toBe(true);
    expect(extensions.every((e, i) => i === 0 || extensions[i - 1]! < e)).toBe(true);
  });

  it("refuses what it cannot translate", () => {
    expect(errorOf('app.use(express.static("public", { maxAge: "bad" }));').message).toMatch(/expected maxAge/);
    expect(errorOf("app.use(express.static(42));").message).toMatch(/express\.static expects the path of a directory/);
    expect(errorOf('app.get("/", (req, res) => {\n  res.sendFile("index.html", { dotfiles: "bad" });\n});').message).toMatch(/unsupported file option/);
    expect(errorOf('app.get("/", (req, res) => {\n  res.sendFile(resolve("a"), (err, x) => {});\n});').message).toMatch(/the callback of res\.sendFile takes the error/);
    expect(errorOf('app.get("/", (req, res) => {\n  res.sendFile(7);\n});').message).toMatch(/res\.sendFile expects the path of a file/);
    expect(errorOf('app.post("*", (req, res) => {\n  res.json({});\n});').message).toMatch(/app\.post\("\*", \.\.\.\) is not supported yet/);
    expect(errorOf('app.get("*", (req, res) => {\n  res.json({});\n});\napp.get("/late", (req, res) => {\n  res.json({});\n});').message)
      .toMatch(/route GET \/late is unreachable: \* is declared before it/);
    expect(errorOf('const api = express.Router();\napi.get("*", (req, res) => {\n  res.json({});\n});\napp.use("/api", api);').message)
      .toMatch(/a catch-all route in a router mounted on \/api is not supported yet/);
    const middleware = 'function guard(req: Request, res: Response, next: NextFunction): void {\n  res.sendFile(resolve("a"));\n}\n';
    const source = header.replace('import express from "express";', 'import express, { type Request, type Response, type NextFunction } from "express";')
      .replace("const app", middleware + "const app");
    expect(() => compileProject(source + 'app.get("/", guard, (req, res) => {\n  res.json({});\n});\napp.listen(3000);\n'))
      .toThrow(/res\.sendFile is only supported in route handlers/);
  });
});

describe.skipIf(!hasRustc())("Express static files: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-files-"));
  const exe = join(dir, process.platform === "win32" ? "files.exe" : "files");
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

  /** A request as given (fetch would normalize "/a/../b"), and its reply without the per-connection headers. */
  function request(port: number, method: string, path: string, headers: Record<string, string> = {}) {
    return new Promise<{ status: number; headers: Record<string, unknown>; body: string }>((resolve, reject) => {
      const req = http.request({ host: "127.0.0.1", port, method, path, headers }, res => {
        const chunks: Buffer[] = [];
        res.on("data", chunk => chunks.push(chunk));
        res.on("end", () => {
          // Express also gives res.json and res.send replies an ETag of their body: not supported yet.
          const body = /^W\/"[0-9a-f]+-[A-Za-z0-9+/]{27}"$/;
          const kept = Object.entries(res.headers).filter(([k, v]) => !["date", "connection", "keep-alive"].includes(k) && !(k === "etag" && body.test(String(v))));
          resolve({ status: res.statusCode!, headers: Object.fromEntries(kept.sort(([a], [b]) => (a < b ? -1 : 1))), body: Buffer.concat(chunks).toString("latin1") });
        });
      });
      req.on("error", reject);
      req.end();
    });
  }

  beforeAll(async () => {
    const source = readFileSync("examples/http/files.ts", "utf8");
    ports.native = await freePort();
    ports.node = await freePort();
    writeFileSync(join(dir, "files-native.ts"), source.replace("app.listen(3000", `app.listen(${ports.native}`));
    writeFileSync(join(dir, "files-node.ts"), source.replace("app.listen(3000", `app.listen(${ports.node}`));
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "files-native.ts"), "--dev", "-o", exe]);
    expect(build.stderr).not.toMatch(/warning/);
    await Promise.all([
      start("native", exe, [], {}),
      start("node", process.execPath, ["--import", "tsx", join(dir, "files-node.ts")],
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

  async function compare(cases: [string, string, Record<string, string>?][]) {
    for (const [method, path, headers] of cases) {
      const [a, b] = await Promise.all([request(ports.native, method, path, headers), request(ports.node, method, path, headers)]);
      expect(a, `${method} ${path} ${JSON.stringify(headers ?? {})}`).toEqual(b);
    }
  }

  it("compares cache options, hidden paths and strict mounts", async () => {
    await compare([
      ["GET", "/strict/style.css"], ["HEAD", "/strict/style.css"], ["GET", "/strict/.draft.html"],
      ["GET", "/strict/.well-known/security.txt"], ["GET", "/strict/missing"], ["POST", "/strict/style.css"],
      ["GET", "/draft"], ["GET", "/draft", { Range: "bytes=2-7" }],
    ]);
  });

  it("serves files, index.html, directories and dotfiles like serve-static", async () => {
    await compare([
      ["GET", "/"], ["GET", "/index.html"], ["GET", "/style.css"], ["GET", "/app.js"], ["GET", "/letters.txt"],
      ["GET", "/images/dot.png"], ["GET", "/NOTES"], ["GET", "/docs"], ["GET", "/docs/"], ["GET", "/docs?x=1"],
      ["GET", "//docs"], ["GET", "/images"], ["GET", "/images/"], ["GET", "/.draft.html"], ["GET", "/.draft.html/"],
      ["GET", "/.well-known/security.txt"], ["GET", "/STYLE.CSS"], ["HEAD", "/style.css"], ["HEAD", "/"],
      ["POST", "/style.css"], ["OPTIONS", "/style.css"],
      ["GET", "/assets"], ["GET", "/assets/"], ["GET", "/assets?q=1"], ["GET", "/assets/style.css"], ["GET", "/ASSETS/style.css"],
      ["GET", "/assets/docs"], ["GET", "/assets//docs"],
    ]);
  });

  it("keeps the files below the root and decodes their paths like send", async () => {
    await compare([
      ["GET", "/../package.json"], ["GET", "/%2e%2e/package.json"], ["GET", "/docs/..%2f..%2fpackage.json"],
      ["GET", "/assets/%2e%2e/%2e%2e/package.json"], ["GET", "/docs/../style.css"], ["GET", "/docs/%2E%2E/letters.txt"],
      ["GET", "/a%5c..%5cstyle.css"], ["GET", "/C:/Windows/win.ini"], ["GET", "/%E2%82%AC"], ["GET", "/%00"], ["GET", "/style.css%00"],
      ["GET", "/%zz"], ["POST", "/%zz"], ["GET", "/nope.txt"],
    ]);
  });

  it("answers conditional and range requests like send", async () => {
    const { headers } = await request(ports.node, "GET", "/style.css");
    const etag = String(headers.etag);
    const modified = String(headers["last-modified"]);
    expect(etag).toMatch(/^W\/"[0-9a-f]+-[0-9a-f]+"$/);
    await compare([
      ["GET", "/style.css", { "If-None-Match": etag }], ["GET", "/style.css", { "If-None-Match": `"other", ${etag}` }],
      ["GET", "/style.css", { "If-None-Match": "*" }], ["GET", "/style.css", { "If-None-Match": etag, "Cache-Control": "no-cache" }],
      ["GET", "/style.css", { "If-Modified-Since": modified }], ["GET", "/style.css", { "If-Modified-Since": "Thu, 01 Jan 1970 00:00:00 GMT" }],
      ["GET", "/style.css", { "If-Match": '"nope"' }], ["GET", "/style.css", { "If-Match": etag }],
      ["GET", "/style.css", { "If-Unmodified-Since": "Thu, 01 Jan 1970 00:00:00 GMT" }],
      ["GET", "/letters.txt", { Range: "bytes=0-4" }], ["GET", "/letters.txt", { Range: "bytes=-3" }], ["GET", "/letters.txt", { Range: "bytes=20-" }],
      ["GET", "/letters.txt", { Range: "bytes=0-1,3-4" }], ["GET", "/letters.txt", { Range: "bytes=0-1,2-4" }], ["GET", "/letters.txt", { Range: "bytes=30-40" }],
      ["GET", "/letters.txt", { Range: "bytes=5-2" }], ["GET", "/letters.txt", { Range: "items=0-1" }], ["GET", "/letters.txt", { Range: " bytes=3-5" }],
      ["GET", "/letters.txt", { Range: "bytes=0-4", "If-Range": '"x"' }], ["GET", "/letters.txt", { Range: "bytes=0-4", "If-Range": modified }],
      ["HEAD", "/letters.txt", { Range: "bytes=0-4" }],
    ]);
    // A HEAD reply without a body length: hyper sends Content-Length: 0, Node.js no length.
    const head = await request(ports.native, "HEAD", "/style.css", { "If-None-Match": etag });
    expect(head.status).toBe(304);
    expect(head.headers["content-length"]).toBe("0");
  });

  it("sends files from route handlers, and answers the other GET requests with the catch-all route", async () => {
    await compare([
      ["GET", "/data.json"], ["GET", "/download"], ["GET", "/download", { Range: "bytes=1-2" }], ["GET", "/home"], ["HEAD", "/home"],
      ["GET", "/home", { "If-Modified-Since": "Fri, 01 Jan 2100 00:00:00 GMT" }], ["GET", "/missing"],
      ["GET", "/orders"], ["POST", "/orders"], ["OPTIONS", "/orders"], ["PUT", "/orders"], ["GET", "/shop/cart/42"], ["POST", "/shop/cart"],
      ["OPTIONS", "/shop"], ["HEAD", "/shop"], ["DELETE", "/"], ["OPTIONS", "/"], ["GET", "/shop", { Range: "bytes=0-9" }],
    ]);
    // Express passes the errors of send to its error handler, which logs them.
    const lines = (log: string) => log.split(/\r?\n/).filter(line => line && !line.startsWith("    at ")).sort();
    expect(lines(logs.native)).toEqual(lines(logs.node));
    expect(logs.native).toContain("Error: ENOENT: no such file or directory, stat '");
    expect(logs.native).toContain("PreconditionFailedError: Precondition Failed");
  });
});
