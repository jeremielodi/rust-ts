// `if (!req.file) { ...; return; }` then `req.file.buffer`: the file that multer gives, read several
// times in a route (src/codegen/expressMulter.ts), compared with Express.
import { execFile, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasRustc, rust } from "./helpers.js";

const run = promisify(execFile), root = join(import.meta.dirname, "..");
const source = readFileSync(join(root, "tests/fixtures/uploads/direct.ts"), "utf8");

describe("req.file read several times", () => {
  it("is a constant, which the test narrows", () => {
    const code = rust(source);
    expect(code).toContain("let Some(file) = req_file else {");
    // The handler has its own `file`.
    expect(code).toContain("let file2 = req_file;");
  });
});

describe.skipIf(!hasRustc())("req.file read several times: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-uploads-")), exe = join(dir, process.platform === "win32" ? "direct.exe" : "direct");

  beforeAll(async () => {
    writeFileSync(join(dir, "direct.ts"), source);
    writeFileSync(join(dir, "package.json"), '{ "type": "module" }');
    symlinkSync(join(root, "node_modules"), join(dir, "node_modules"), "junction");
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "direct.ts"), "--dev", "-o", exe], { cwd: root });
    expect(build.stderr).not.toMatch(/warning/);
  }, 600000);

  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  async function answers(command: string, args: string[]): Promise<[string, number, string][]> {
    const probe = createServer().listen(0, "127.0.0.1");
    await new Promise(done => probe.once("listening", done));
    const { port } = probe.address() as AddressInfo;
    await new Promise(done => probe.close(done));
    const server = spawn(command, args, { cwd: dir, env: { ...process.env, PORT: String(port), NODE_ENV: "production" }, stdio: ["ignore", "pipe", "ignore"] });
    try {
      await new Promise((done, failed) => { server.stdout.once("data", done); server.once("exit", code => failed(new Error(`the server stopped: ${code}`))); });
      const all: [string, number, string][] = [];
      for (const path of ["/a", "/b", "/c"]) for (const text of ["hello", "", "x".repeat(1001), undefined]) {
        const form = new FormData();
        if (text !== undefined) form.append("file", new Blob([text]), "f.txt");
        else form.append("other", "1");
        const sent = await fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", body: form });
        all.push([path, sent.status, await sent.text()]);
      }
      return all;
    } finally {
      const stopped = new Promise(done => server.once("exit", done));
      if (server.kill()) await stopped;
    }
  }

  it("gives the same answers", async () => {
    const loader = new URL("../node_modules/tsx/dist/loader.mjs", import.meta.url).href;
    const [native, node] = [await answers(exe, []), await answers(process.execPath, ["--import", loader, "direct.ts"])];
    expect(native).toEqual(node);
    expect(native.map(([, status]) => status)).toEqual([200, 200, 500, 400, 200, 200, 500, 200, 200, 400, 500, 400]);
  }, 120000);
});
