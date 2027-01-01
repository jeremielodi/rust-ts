// The `limit` of express.json() and express.urlencoded() (src/codegen/expressLimits.ts), and the
// fileSize of multer beside them, compared with Express on examples/http/bodyLimits.ts.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseBytes } from "../src/codegen/expressLimits.js";
import { compileError, hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);
const app = (use: string) => `import express from "express";
interface Note { text: string }
const app = express();
app.use(${use});
app.post("/notes", (req, res) => { const note: Note = req.body; res.json({ text: note.text }); });
app.listen(3000);`;

describe("the limit of a body", () => {
  it("gives the bytes to the layer", () => {
    const up = (handler: string, limit: string) => `.layer(from_fn(|request: axum::extract::Request, next: axum::middleware::Next| ${handler}_up_to(request, next, ${limit})));`;
    expect(rust(app('express.json({ limit: "10mb" })'))).toContain(up("express_json", "10_485_760"));
    expect(rust(app("express.json({ limit: 2 * 1024 })"))).toContain(up("express_json", "2_048"));
    expect(rust(app('express.urlencoded({ extended: false, limit: "1.5kb" })'))).toContain(up("express_urlencoded_simple", "1_536"));
    expect(rust(app("express.json({})"))).toContain(".layer(from_fn(express_json));");
  });

  it("reads the sizes of the package bytes", () => {
    const { parse } = createRequire(import.meta.url)("bytes") as { parse(text: string): number | null };
    for (const text of ["100kb", "1mb", "1.5 MB", "2GB", "1tb", "12", "12b", "+3kb", "0", "", "mb", "10m", "1e3"]) expect(parseBytes(text) ?? null, text).toBe(parse(text));
  });

  it.each([
    ['express.json({ limit: "big" })', 'limit is a size, like "10mb" or 1024 * 1024'],
    // 10 bytes for body-parser.
    ['express.json({ limit: "10m" })', 'limit is a size, like "10mb" or 1024 * 1024'],
    ["express.json({ limit: -1 })", 'limit is a size, like "10mb" or 1024 * 1024'],
    ["express.json({ strict: false })", "the options of express.json are not supported yet, except limit"],
    ['express.urlencoded({ type: "text/plain" })', "the options of express.urlencoded are not supported yet, except extended and limit"],
  ])("refuses %s", (use, message) => expect(compileError(app(use)).message).toBe(message));
});

describe.skipIf(!hasRustc())("the limit of a body: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-limits-")), servers: ChildProcess[] = [], ports = { native: 0, node: 0 };
  const freePort = () => new Promise<number>(resolve => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
  const start = (command: string, args: string[], env: NodeJS.ProcessEnv) => new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { env: { ...process.env, ...env } });
    servers.push(child);
    child.stdout!.on("data", chunk => { if (String(chunk).includes("Server on")) resolve(); });
    child.stderr!.resume();
    child.on("exit", code => reject(new Error(`server exited with ${code}`)));
  });

  beforeAll(async () => {
    const source = readFileSync("examples/http/bodyLimits.ts", "utf8");
    for (const name of ["native", "node"] as const) {
      ports[name] = await freePort();
      writeFileSync(join(dir, `${name}.ts`), source.replace("app.listen(3000", `app.listen(${ports[name]}`));
    }
    const exe = join(dir, process.platform === "win32" ? "native.exe" : "native-server");
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "native.ts"), "--dev", "-o", exe]);
    expect(build.stderr).not.toMatch(/warning/);
    await Promise.all([start(exe, [], {}), start(process.execPath, ["--import", "tsx", join(dir, "node.ts")], { NODE_ENV: "production", NODE_PATH: join(process.cwd(), "node_modules") })]);
  }, 600000);

  afterAll(async () => {
    await Promise.all(servers.map(server => new Promise(resolve => {
      if (server.exitCode !== null) return resolve(null);
      server.once("exit", resolve);
      server.kill();
    })));
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  const json = (length: number) => ({ path: "/notes", type: "application/json", body: `{"text":"${"x".repeat(length - 11)}"}` });
  const form = (length: number) => ({ path: "/notes", type: "application/x-www-form-urlencoded", body: "text=" + "x".repeat(length - 5) });
  const file = (length: number) => ({ path: "/files", type: "multipart/form-data; boundary=edge",
    body: `--edge\r\nContent-Disposition: form-data; name="file"; filename="a.bin"\r\nContent-Type: application/octet-stream\r\n\r\n${"x".repeat(length)}\r\n--edge--\r\n` });

  it.each([
    ["a JSON body above 100kb", json(200_000), 201], ["the largest JSON body", json(2 ** 21), 201], ["a JSON body of one byte more", json(2 ** 21 + 1), 413],
    ["the largest form", form(204_800), 201], ["a form of one byte more", form(204_801), 413],
    ["the largest file", file(2 ** 20), 201], ["a file of one byte more", file(2 ** 20 + 1), 500],
  ])("%s", async (_, { path, type, body }, status) => {
    const [native, node] = await Promise.all([ports.native, ports.node].map(async port => {
      const answer = await fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", headers: { "Content-Type": type }, body });
      return { status: answer.status, type: answer.headers.get("content-type"), body: await answer.text() };
    }));
    expect(native).toEqual(node);
    expect(native!.status).toBe(status);
  }, 60000);
});
