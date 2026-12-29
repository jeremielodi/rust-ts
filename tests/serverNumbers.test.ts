import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileError, hasRustc, rust } from "./helpers.js";

const VALUES = [0, -0, 1, -2.5, 3.75, 0.1, 1e14, 999999999999999.9, 1e15, 123456789012345680000, 1e21, 0.0001, 0.00012345, 0.000001, 1e-7, 1 / 3,
  // Exactly between two short forms: JavaScript takes the even digit.
  212738658851383.125, 580421687500317.25, 1609496031.59765625];

const SOURCE = `import express, { Request, Response } from "express";
interface Point { x: double; y: int }
const app = express();
app.use(express.json());
app.get("/", (req: Request, res: Response) => { res.json([${VALUES.map(v => Object.is(v, -0) ? "-0.0" : Number.isInteger(v) && v < 1e21 ? `${BigInt(v)}.0` : String(v)).join(", ")}]); });
app.post("/", (req: Request, res: Response) => { const p: Point = req.body; res.json({ x: p.x * 2, y: p.y }); });
const port = Number(process.env.PORT) || 3999;
app.listen(port, () => console.log("ready"));
`;

describe("the port of a server", () => {
  it("is an int or a double", () => {
    expect(rust(SOURCE)).toContain("express_listen(app, port, ||");
    expect(rust(SOURCE.replace("app.listen(port", "app.listen(3000"))).toContain("express_listen(app, 3000, ||");
  });

  it("is not a text", () => {
    expect(compileError(SOURCE.replace("app.listen(port", 'app.listen("3000"')).message).toContain("port");
  });
});

describe.skipIf(!hasRustc())("native server", () => {
  let dir = "", exe = "", server: ChildProcess | undefined, url = "";
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "rust-ts-server-numbers-"));
    exe = join(dir, "app.exe");
    writeFileSync(join(dir, "app.ts"), SOURCE);
    execFileSync(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "app.ts"), "--dev", "-o", exe], { stdio: "pipe" });
    const port = await new Promise<number>(resolve => {
      const s = createServer().listen(0, () => { const { port } = s.address() as { port: number }; s.close(() => resolve(port)); });
    });
    server = spawn(exe, { env: { ...process.env, PORT: String(port) }, stdio: ["ignore", "pipe", "inherit"] });
    await new Promise(resolve => server!.stdout!.once("data", resolve));
    url = `http://127.0.0.1:${port}/`;
  }, 300_000);
  afterAll(async () => {
    if (server) await new Promise(resolve => { server!.once("exit", resolve); server!.kill(); });
    rmSync(dir, { recursive: true, force: true });
  });

  it("writes numbers as JSON.stringify", async () => {
    expect(await (await fetch(url)).text()).toBe(JSON.stringify(VALUES));
  });

  it("reads a typed body, and refuses another type", async () => {
    const post = (body: string) => fetch(url, { method: "POST", body, headers: { "content-type": "application/json" } });
    expect(await (await post('{"x":1.25,"y":3,"other":[1]}')).text()).toBe('{"x":2.5,"y":3}');
    expect((await post('{"x":"a","y":3}')).status).toBe(400);
  });

  it("refuses a port that is not an integer below 65536", () => {
    for (const port of ["1.5", "70000", "-1"]) {
      const r = spawnSync(exe, { env: { ...process.env, PORT: port }, encoding: "utf8" });
      expect(r.status).toBe(1);
      expect(r.stderr).toContain(`Received ${port}.`);
    }
  });
});
