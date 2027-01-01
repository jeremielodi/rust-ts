// A request that stops with an error that no try catches (src/codegen/expressCaught.ts), compared with Node.js.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasRustc, rust } from "./helpers.js";

const root = join(import.meta.dirname, "..");
const run = promisify(execFile);
const freePort = () => new Promise<number>(resolve => {
  const s = createServer().listen(0, () => { const { port } = s.address() as { port: number }; s.close(() => resolve(port)); });
});

/** What only the native server survives: Express 4 ends the process for an error in an async route. */
const OTHERS = `import express from "express";
const app = express();
let count: int = 0;
const empty: string[] = [];
function check(n: double): double { if (n > 1) throw new RangeError("too many"); return n; }
app.get("/async/:n", async (req, res) => {
  count++;
  await new Promise<void>(r => setTimeout(r, 1));
  res.send("n" + check(Number.parseInt(req.params.n)) + " " + count);
});
app.get("/element", (req, res) => { res.send(empty[3].toUpperCase()); });
app.get("/timer", (req, res) => { setTimeout(() => { throw new Error("late"); }, 20); res.send("started"); });
app.listen(Number(process.env.PORT ?? "3000"), () => console.log("ready"));
`;

describe("a server in Rust", () => {
  it("keeps the variables shared by the requests usable", () => {
    const code = rust('import express from "express";\nconst app = express();\nlet names: string[] = [];\napp.get("/", (req, res) => { names.push("a"); res.send("ok"); });\napp.listen(3000);');
    expect(code).toContain("NAMES.lock().unwrap_or_else(PoisonError::into_inner)");
    expect(code).toContain(".layer(axum::middleware::from_fn(express_caught))");
  });

  it("leaves a program without a server as it was", () => {
    const code = rust('const xs: int[] = JSON.parse("[1]");\nconsole.log(xs.length);');
    expect(code).toContain("std::process::exit(1)");
    expect(code).not.toContain("express_fail");
  });
});

describe.skipIf(!hasRustc())("uncaught errors of requests", () => {
  let dir = "";
  const servers: ChildProcess[] = [];
  const start = async (command: string, args: string[]) => {
    const port = await freePort();
    const child = spawn(command, args, { cwd: root, env: { ...process.env, PORT: String(port), NODE_ENV: "production" }, stdio: ["ignore", "pipe", "pipe"] });
    servers.push(child);
    let errors = "";
    child.stderr!.on("data", data => { errors += data; });
    await new Promise((resolve, reject) => { child.stdout!.once("data", resolve); child.once("exit", code => reject(new Error(`exit ${code}: ${errors}`))); });
    const ask = async (path: string) => {
      const r = await fetch(`http://127.0.0.1:${port}${path}`);
      return [path, r.status, r.headers.get("content-type"), r.headers.get("x-powered-by"), await r.text()];
    };
    return { child, ask, errors: () => errors };
  };
  const build = (source: string, exe: string) => run(process.execPath, ["--import", "tsx", "src/index.ts", "build", source, "--dev", "-o", exe], { cwd: root });

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "rust-ts-uncaught-"));
    writeFileSync(join(dir, "others.ts"), OTHERS);
    const results = [await build("examples/http/uncaught.ts", join(dir, "example.exe")), await build(join(dir, "others.ts"), join(dir, "others.exe"))];
    for (const r of results) expect(r.stderr).not.toContain("warning");
  }, 600_000);
  afterAll(async () => {
    for (const s of servers) if (s.exitCode === null) await new Promise(resolve => { s.once("exit", resolve); s.kill(); });
    rmSync(dir, { recursive: true, force: true });
  });

  it("answers as Express does, and goes on", async () => {
    const native = await start(join(dir, "example.exe"), []);
    const node = await start(process.execPath, ["--import", "tsx", "examples/http/uncaught.ts"]);
    for (const path of ["/orders/7", "/orders/abc", "/visits/1", "/visits/x", "/visits/2", "/list", "/list?ids=nope", "/list?ids=[3]", "/link", "/link?to=bad",
      "/private/page", "/private/page?key=bad", "/private/page?key=ok", "/missing", "/orders/7"])
      expect(await native.ask(path)).toEqual(await node.ask(path));
    expect((await native.ask("/orders/abc"))[1]).toBe(500);
    expect(native.errors()).toContain("no order abc");
    // Many at once, on every thread.
    const all = await Promise.all(Array.from({ length: 60 }, (_, i) => native.ask(i % 2 ? "/visits/x" : "/orders/7")));
    expect(all.filter(r => r[1] === 200)).toHaveLength(30);
    expect(all.filter(r => r[1] === 500)).toHaveLength(30);
    expect(native.child.exitCode).toBe(null);
  }, 120_000);

  it("goes on after an error in an async route, and ends after one in a timer", async () => {
    const { child, ask, errors } = await start(join(dir, "others.exe"), []);
    const shown = async (path: string) => { const r = await ask(path); return [r[1], r[4]]; };
    expect(await shown("/async/1")).toEqual([200, "n1 1"]);
    expect((await shown("/async/5"))[0]).toBe(500);
    expect((await shown("/element"))[0]).toBe(500);
    expect(await shown("/async/0")).toEqual([200, "n0 3"]);
    const ended = new Promise(resolve => child.once("exit", resolve));
    expect(await shown("/timer")).toEqual([200, "started"]);
    expect(await ended).toBe(1);
    expect(errors()).toContain("late");
  }, 60_000);
});
