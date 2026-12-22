// Response headers and raw bodies: res.set, res.setHeader, res.end, res.send(buffer)
// (src/codegen/expressReply.ts), and encodeURIComponent (src/codegen/uri.ts).
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileProject } from "../src/compiler.js";
import { CompileError } from "../src/diagnostics.js";
import { hasRustc } from "./helpers.js";

const run = promisify(execFile);
const compileApp = (body: string) => compileProject('import express from "express";\n\nconst app = express();\n' + body + "\napp.listen(3000);\n");

function errorOf(body: string): CompileError {
  try {
    compileApp(body);
  } catch (error) {
    if (error instanceof CompileError) return error;
    throw error;
  }
  throw new Error("a compile error was expected");
}

describe("Express response headers", () => {
  it("sets headers one by one, from an object, and as given with setHeader", () => {
    const p = compileApp(`app.get("/", (req, res) => {
  const name = "a b.csv";
  res.set("Content-Type", "text/csv");
  res.set({ "Content-Disposition": \`attachment; filename="\${encodeURIComponent(name)}"\`, "X-Id": "7" });
  res.setHeader("Cache-Control", "no-store");
  res.send("x");
});`);
    expect(p.rust).toContain('res.set("Content-Type", "text/csv");');
    expect(p.rust).toContain('res.set("Content-Disposition", &format!("attachment; filename=\\"{}\\"", crate::rust_ts_encode_uri_component(name.as_str()))).set("X-Id", "7");');
    expect(p.rust).toContain('res.set_header("Cache-Control", "no-store");');
    expect(p.runtime.map(f => f.path)).toContain("rust_ts/uri.rs");
  });

  it("sends raw bodies with res.end and res.send of a Buffer, and chains the headers", () => {
    const p = compileApp(`app.get("/a", (req, res) => {
  res.end(Buffer.from("pdf"));
});
app.get("/b", (req, res) => {
  res.status(204).end();
});
app.get("/c", (req, res) => {
  res.set("X-A", "1").send(Buffer.from("raw"));
});
app.get("/d", (req, res) => {
  return res.setHeader("Content-Type", "text/plain").end("text");
});`);
    expect(p.rust).toContain("res.end(&");
    expect(p.rust).toContain('res.status(204).end(b"");');
    expect(p.rust).toContain('res.set("X-A", "1").send_bytes(&');
    expect(p.rust).toContain('res.set_header("Content-Type", "text/plain").end("text".as_bytes());');
  });

  it("refuses the calls it cannot translate", () => {
    expect(errorOf('app.get("/", (req, res) => {\n  res.set("X-A");\n  res.send("x");\n});').message).toMatch(/res\.set expects a header name and its value/);
    expect(errorOf('app.get("/", (req, res) => {\n  res.end(1, 2);\n});').message).toMatch(/res\.end expects at most one body/);
    expect(errorOf('app.get("/", (req, res) => {\n  res.end(true);\n});').message).toMatch(/res\.end expects a Buffer or a string/);
    // A header alone is not a reply.
    expect(errorOf('app.get("/", (req, res) => {\n  return res.set("X-A", "1");\n});').message).toMatch(/a route handler returns no value/);
  });
});

describe.skipIf(!hasRustc())("Express response headers: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-headers-"));
  const exe = join(dir, process.platform === "win32" ? "headers.exe" : "headers");
  const servers: ChildProcess[] = [];
  const ports = { node: 0, native: 0 };

  const freePort = () => new Promise<number>(resolve => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

  function start(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<ChildProcess> {
    const child = spawn(command, args, { env: { ...process.env, ...env } });
    servers.push(child);
    let log = "";
    return new Promise((resolve, reject) => {
      child.stdout!.on("data", chunk => {
        log += chunk;
        if (log.includes("Server on")) resolve(child);
      });
      child.on("exit", code => reject(new Error(`server exited with ${code}: ${log}`)));
    });
  }

  async function request(port: number, method: string, path: string) {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { method });
    const kept = [...r.headers].filter(([k]) => !["date", "connection", "keep-alive", "etag"].includes(k));
    return { status: r.status, headers: Object.fromEntries(kept), body: Buffer.from(await r.arrayBuffer()).toString("latin1") };
  }

  beforeAll(async () => {
    const source = readFileSync("examples/http/headers.ts", "utf8");
    ports.native = await freePort();
    ports.node = await freePort();
    writeFileSync(join(dir, "headers-native.ts"), source.replace("app.listen(3000", `app.listen(${ports.native}`));
    writeFileSync(join(dir, "headers-node.ts"), source.replace("app.listen(3000", `app.listen(${ports.node}`));
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "headers-native.ts"), "--dev", "-o", exe]);
    expect(build.stderr).not.toMatch(/warning/);
    await Promise.all([
      start(exe, [], {}),
      start(process.execPath, ["--import", "tsx", join(dir, "headers-node.ts")],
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

  it("answers like Express: content types, charsets, headers and raw bodies", async () => {
    const cases: [string, string][] = [
      ["GET", "/report.csv"], ["GET", "/document.pdf"], ["GET", "/blob"], ["GET", "/api/status"],
      ["DELETE", "/cache"], ["GET", "/plain"], ["HEAD", "/report.csv"], ["HEAD", "/api/status"],
    ];
    for (const [method, path] of cases) {
      const [a, b] = await Promise.all([request(ports.native, method, path), request(ports.node, method, path)]);
      expect(a, `${method} ${path}`).toEqual(b);
    }
    // HEAD after res.end(body): Node.js sends no Content-Length, the native server the length of the body.
    expect((await request(ports.native, "HEAD", "/document.pdf")).headers["content-length"]).toBe("13");
    const csv = await request(ports.native, "GET", "/report.csv");
    expect(csv.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(csv.headers["content-disposition"]).toBe('attachment; filename="report%202026.csv"');
    expect((await request(ports.native, "GET", "/api/status")).headers["content-type"]).toBe("application/vnd.api+json; charset=utf-8");
  });
});
