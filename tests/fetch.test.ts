import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileProject } from "../src/compiler.js";
import { hasRustc } from "./helpers.js";

const run = promisify(execFile);

it("respects a local function named fetch", () => {
  const p = compileProject("function fetch(n: int): int { return n; } console.log(fetch(3));");
  expect(p.features.has("fetch")).toBe(false);
  expect(p.rust).toContain("fetch(3)");
});

it.each([
  ['fetch("http://localhost");', /await/],
  ['await fetch("http://localhost", {});', /single URL/],
  ["await fetch(5);", /fetch URL/],
  ['const r = await fetch("http://localhost"); r.text();', /await response.text/],
  ['const r = await fetch("http://localhost"); const x = await r.json();', /response.json\(\) needs an explicit result type/],
  ['const r = await fetch("http://localhost"); const x: int = await r.json(1);', /without arguments/],
])("diagnoses %s", (body, message) => {
  expect(() => compileProject("async function main(): Promise<void> {" + body + "}")).toThrow(message);
});

it("rejects a class as the type of response.json()", () => {
  expect(() => compileProject("class C {\n  n: int;\n  constructor() {\n    this.n = 1;\n  }\n}\nasync function main(): Promise<void> {\n  const r = await fetch(\"http://localhost\");\n  const c: C = await r.json();\n}"))
    .toThrow(/response.json\(\) expects primitives, arrays or local data interfaces/);
});

it("decodes response.json() with Serde into the declared type", () => {
  const p = compileProject("interface Doc { name: string }\nasync function main(): Promise<void> {\n  const r = await fetch(\"http://localhost\");\n  const doc: Doc = await r.json();\n  console.log(doc.name);\n}");
  expect(p.features.has("fetch")).toBe(true);
  expect(p.features.has("json")).toBe(true);
  expect(p.rust).toContain("serde_json::from_str::<Doc>(&r.text().await)");
});

describe.skipIf(!hasRustc())("fetch: native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-fetch-"));
  const exe = (name: string) => join(dir, process.platform === "win32" ? name + ".exe" : name);
  let server: Server;
  let base = "";

  beforeAll(async () => {
    for (const name of ["fetch", "release"])
      execFileSync(process.execPath, ["--import", "tsx", "src/index.ts", "build", `examples/cli/${name}.ts`, "--dev", "-o", exe(name)]);
    server = createServer((req, res) => {
      const json = req.url?.startsWith("/release");
      res.writeHead(req.url === "/ok?q=1" || json ? 200 : 404, { "content-type": json ? "application/json" : "text/plain; charset=utf-8" });
      if (req.url === "/release") res.end(JSON.stringify({ name: "rust-ts", version: "0.3.0", downloads: 1200, tags: ["cli", "fetch"], extra: true }));
      else if (req.url === "/release-bad") res.end("{ not json");
      else if (req.url === "/release-wrong") res.end(JSON.stringify({ name: "rust-ts", version: 3, downloads: 1, tags: [] }));
      else res.end("réponse " + req.url);
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no local port");
    base = "http://127.0.0.1:" + address.port;
  }, 300000);

  afterAll(async () => {
    if (server?.listening) await new Promise<void>(resolve => server.close(() => resolve()));
    rmSync(dir, { recursive: true, force: true });
  });

  /** The native executable prints what Node prints for the same response. */
  async function sameAsNode(path: string): Promise<void> {
    const url = base + path;
    const reference = await fetch(url);
    const result = await run(exe("fetch"), [url], { timeout: 10000 });
    expect(result.stdout).toBe(`${reference.status} ${reference.ok} ${await reference.text()}\n`);
    expect(result.stderr).toBe("");
  }

  it("reads a successful response", () => sameAsNode("/ok?q=1"), 30000);

  it("keeps the status and body of an HTTP error", () => sameAsNode("/missing"), 30000);

  it("decodes a JSON body into the declared interface", async () => {
    const result = await run(exe("release"), [base + "/release"], { timeout: 10000 });
    expect(result).toMatchObject({ stdout: "rust-ts 0.3.0: 1200 downloads\ntags: cli, fetch\n", stderr: "" });
  }, 30000);

  it.each(["/release-bad", "/release-wrong"])("stops on a body that does not match the type (%s)", async path => {
    await expect(run(exe("release"), [base + path], { timeout: 10000 }))
      .rejects.toMatchObject({ code: 1, stderr: "error: invalid JSON\n", stdout: "" });
  }, 30000);

  it("reports a refused connection", async () => {
    const closed = createServer();
    await new Promise<void>(resolve => closed.listen(0, "127.0.0.1", resolve));
    const address = closed.address();
    if (!address || typeof address === "string") throw new Error("no local port");
    await new Promise<void>(resolve => closed.close(() => resolve()));
    await expect(run(exe("fetch"), ["http://127.0.0.1:" + address.port], { timeout: 10000 }))
      .rejects.toMatchObject({ code: 1, stderr: "error: fetch failed\n", stdout: "" });
  }, 30000);
});
