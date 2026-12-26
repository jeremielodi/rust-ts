// Promise.all and waits (src/promises.ts, src/codegen/promises.ts): the parsing, the
// generated Rust, the errors, and both examples compared with Node.js.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { parse } from "../src/parser.js";
import { hasRustc } from "./helpers.js";

const run = promisify(execFile);

const HEAD = "async function count(): Promise<int> {\n  return 1;\n}\n\nasync function label(id: int): Promise<string> {\n  return `#${id}`;\n}\n\n";
const main = (body: string) => compile(HEAD + `async function main(): Promise<void> {\n${body}\n}\n`);

describe("promises: parsing", () => {
  it("awaits the calls of Promise.all", () => {
    const [stmt] = parse("await Promise.all([f(), g(1)]);").body;
    expect(stmt).toMatchObject({ expr: { awaited: true, args: [{ kind: "ArrayExpr", items: [{ value: { awaited: true } }, { value: { awaited: true } }] }] } });
  });

  it("allows an async arrow in the map of Promise.all only", () => {
    const [stmt] = parse("await Promise.all(xs.map(async x => await f(x)));").body;
    expect(stmt).toMatchObject({ expr: { args: [{ args: [{ kind: "ArrowExpr", async: true }] }] } });
    expect(() => parse("const ys = xs.map(async x => x);")).toThrow("async callbacks are not supported yet");
  });

  it("awaits the call of an arrow that returns it", () => {
    const [stmt] = parse("await Promise.all(xs.map(x => f(x)));").body;
    expect(stmt).toMatchObject({ expr: { args: [{ args: [{ kind: "ArrowExpr", async: true, body: { awaited: true } }] }] } });
  });

  it("reads a wait in its forms", () => {
    for (const source of ["await new Promise(r => setTimeout(r, 5));", "await new Promise<void>(resolve => { setTimeout(resolve, 5); });",
      "await new Promise(resolve => setTimeout(() => resolve(), 5));"]) {
      expect(parse(source).body[0], source).toMatchObject({ expr: { kind: "CallExpr", callee: { name: "rust_ts:sleep" }, args: [{ value: 5 }], awaited: true } });
    }
  });
});

describe("promises: generated Rust", () => {
  it("joins the calls of an array into a tuple", () => {
    const rust = main("  const [n, s] = await Promise.all([count(), label(2)]);\n  console.log(n, s);");
    expect(rust).toContain("let (n, s) = crate::rust_ts_join2(count(), label(2)).await;");
    expect(rust).toContain("pub async fn rust_ts_join2<F0: std::future::Future, F1: std::future::Future>(f0: F0, f1: F1) -> (F0::Output, F1::Output) {");
    expect(rust).not.toContain("rust_ts_join_all");
  });

  it("joins the futures of a map, and lends the variables read from outside", () => {
    const rust = main("  const ids = [1, 2];\n  const prefix = \"id \";\n  const labels = await Promise.all(ids.map(async (id) => {\n    const text = await label(id);\n    return prefix + text;\n  }));\n  console.log(labels.join(\",\"));");
    expect(rust).toContain("let prefix = &prefix;");
    expect(rust).toContain("crate::rust_ts_join_all(ids.iter().map(|&id| async move {");
    expect(rust).toContain("pub async fn rust_ts_join_all<F: std::future::Future>(futures: Vec<F>) -> Vec<F::Output> {");
  });

  it("gives the future of an arrow that returns a call", () => {
    expect(main("  const ids = [1, 2];\n  const labels = await Promise.all(ids.map(id => label(id)));\n  console.log(labels.length);"))
      .toContain("crate::rust_ts_join_all(ids.iter().map(|&id| label(id)).collect::<Vec<_>>()).await");
  });

  it("waits with the Tokio timer", () => {
    expect(main("  await new Promise(r => setTimeout(r, 25));")).toContain("tokio::time::sleep(std::time::Duration::from_millis(25)).await;");
    expect(main("  const ms = 2;\n  await new Promise(r => setTimeout(r, ms * 10));")).toContain("std::time::Duration::from_millis((ms * 10).max(0) as u64)");
    expect(main("  const ms = 2.5;\n  await new Promise(r => setTimeout(r, ms));")).toContain("std::time::Duration::from_secs_f64(ms.max(0.0) / 1000.0)");
  });
});

describe("promises: errors", () => {
  it.each([
    ["  const p = Promise.all([count()]);", "Promise.all must be awaited"],
    ["  const n = 1;\n  await Promise.all([n]);", "Promise.all expects calls of async functions"],
    ["  await Promise.all([]);", "Promise.all of an empty array"],
    ["  await new Promise((resolve, reject) => resolve(1));", "new Promise is only supported as a wait for now"],
    ["  const p = new Promise(r => setTimeout(r, 5));", "a wait must be awaited"],
    ["  try {\n    const [r] = await Promise.all([fetch(\"http://127.0.0.1:1/\")]);\n    console.log(await r.text());\n  } catch (e) {\n    console.log(\"failed\");\n  }",
      "the errors of a call in Promise.all cannot reach a try or the caller yet"],
  ])("%s", (body, message) => {
    expect(() => main(body)).toThrow(message);
  });

  it("refuses a wait outside an async function", () => {
    expect(() => compile("function main(): void {\n  await new Promise(r => setTimeout(r, 5));\n}\n")).toThrow();
  });
});

// The examples run on Node.js and natively: the output and the responses must match.
describe.skipIf(!hasRustc())("promises: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-promises-"));
  const exe = (name: string) => join(dir, process.platform === "win32" ? `${name}.exe` : name);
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

  beforeAll(async () => {
    ports.native = await freePort();
    ports.node = await freePort();
    const source = readFileSync("examples/http/dashboard.ts", "utf8");
    writeFileSync(join(dir, "dashboard-native.ts"), source.replace("app.listen(3000", `app.listen(${ports.native}`));
    writeFileSync(join(dir, "dashboard-node.ts"), source.replace("app.listen(3000", `app.listen(${ports.node}`));
    const builds = await Promise.all([
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", "examples/promises.ts", "--dev", "-o", exe("promises")]),
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "dashboard-native.ts"), "--dev", "-o", exe("dashboard")]),
    ]);
    for (const build of builds) expect(build.stderr).not.toMatch(/warning/);
    await Promise.all([
      start(exe("dashboard"), [], {}),
      start(process.execPath, ["--import", "tsx", join(dir, "dashboard-node.ts")],
        { NODE_ENV: "production", NODE_PATH: join(process.cwd(), "node_modules") }),
    ]);
  }, 900000);

  afterAll(async () => {
    await Promise.all(servers.map(server => new Promise(resolve => {
      if (server.exitCode !== null) return resolve(null);
      server.once("exit", resolve);
      server.kill();
    })));
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it("prints what Node.js prints, in the order of the waits", async () => {
    const node = await run(process.execPath, ["--import", "tsx", "examples/async/run.mjs", "examples/promises.ts"]);
    const native = await run(exe("promises"), []);
    expect(native.stdout).toBe(node.stdout);
    expect(native.stdout).toContain("page ready\ncount ready\n");
  });

  it("answers like Express with figures loaded together", async () => {
    for (const path of ["/dashboard", "/statuses"]) {
      const [a, b] = await Promise.all([ports.native, ports.node].map(async port => {
        const r = await fetch(`http://127.0.0.1:${port}${path}`);
        return { status: r.status, type: r.headers.get("content-type"), body: await r.text() };
      }));
      expect(a, path).toEqual(b);
    }
  });
});
