// setTimeout and setInterval with callbacks (src/codegen/timers.ts): the generated Rust,
// the copies of the captured variables, the errors, and both examples compared with Node.js.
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

describe("timers: generated Rust", () => {
  it("schedules a callback on a Tokio task, and main waits for the timers", () => {
    const rust = compile('setTimeout(() => console.log("late"), 50);\nconsole.log("now");\n');
    expect(rust).toContain('crate::RustTsTimer::new().timeout(std::time::Duration::from_millis(50), move |_| {\n        println!("late");\n    });');
    expect(rust).toContain("rust_ts_async_main().await;\n        crate::rust_ts_timers_settle().await;");
    expect(rust).toContain("async fn rust_ts_async_main() {");
  });

  it("gives the timer to its own callback, which may clear it", () => {
    const rust = compile("let runs = 0;\nconst poll = setInterval(() => {\n  runs += 1;\n  if (runs === 3) clearInterval(poll);\n}, 20);\n");
    expect(rust).toContain("let _poll = crate::RustTsTimer::new().interval(std::time::Duration::from_millis(20), move |poll| {");
    expect(rust).toContain("poll.clear();");
    expect(rust).toContain("let mut runs = 0;");
  });

  it("copies the values a callback reads, but not a module constant", () => {
    const rust = compile('const service = "jobs";\nfunction start(name: string): void {\n  setTimeout(() => console.log(service, name), 10);\n}\nstart("a");\n');
    expect(rust).toContain("let name = name.to_string();");
    expect(rust).not.toContain("let service = service");
  });

  it("calls a function given by name, sync or async", () => {
    expect(compile("function tick(): void {\n  console.log(1);\n}\nsetTimeout(tick, 5);\n")).toContain("timeout(std::time::Duration::from_millis(5), move |_| { tick(); })");
    expect(compile("async function job(): Promise<void> {\n  console.log(1);\n}\nsetInterval(job, 1000).unref();\n"))
      .toContain("interval_async(std::time::Duration::from_millis(1000), move |_| job()).unref();");
  });

  it("runs async callbacks to their end", () => {
    const rust = compile("setTimeout(async () => {\n  await new Promise(r => setTimeout(r, 5));\n  console.log(1);\n}, 10);\n");
    expect(rust).toContain("timeout_async(std::time::Duration::from_millis(10), move |_| async move {");
  });

  it("clears, unrefs and types timers", () => {
    const rust = compile('let t: NodeJS.Timeout | undefined = undefined;\nt = setTimeout(() => console.log("x"), 10);\nclearTimeout(t);\nconst u = setTimeout(() => console.log("y"), 10);\nclearTimeout(u);\nsetTimeout(() => console.log("z"), 10).unref?.();\n');
    expect(rust).toContain("let mut t: Option<crate::RustTsTimer> = None;");
    expect(rust).toContain("crate::rust_ts_clear_timer(t);");
    expect(rust).toContain("u.clear();");
    expect(rust).toContain("}).unref();");
  });

  it("waits at least 1 ms, as Node.js", () => {
    expect(compile("setTimeout(() => console.log(1), 0);\n")).toContain("std::time::Duration::from_millis(1)");
    expect(compile("const d = -5;\nsetTimeout(() => console.log(1), d);\n")).toContain("std::time::Duration::from_millis(d.max(1) as u64)");
  });

  it("waits in the entry for the timers of an imported module", () => {
    const root = mkdtempSync(join(tmpdir(), "rust-ts timers "));
    try {
      writeFileSync(join(root, "jobs.ts"), 'export function schedule(name: string): void {\n  setTimeout(() => console.log(name), 50);\n}\n');
      const main = 'import { schedule } from "./jobs";\n\nexport function main(): void {\n  schedule("backup");\n}\n';
      writeFileSync(join(root, "main.ts"), main);
      const rust = compile(main, join(root, "main.ts"));
      expect(rust).toContain("crate::rust_ts_timers_settle().await;");
      expect(rust).toContain("pub async fn rust_ts_async_main() {");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("allows an async arrow as the callback of a timer only", () => {
    expect(parse("setTimeout(async () => { await f(); }, 5);").body[0]).toMatchObject({ expr: { args: [{ kind: "ArrowExpr", async: true }, { value: 5 }] } });
  });
});

describe("timers: errors", () => {
  it.each([
    ["let n = 1;\nsetTimeout(() => console.log(n), 10);\nn = 2;\n", "`n` is modified, and the callback of the timer would only see a copy of it"],
    ["let n = 0;\nfor (let i = 0; i < 3; i++) {\n  n += 1;\n  setTimeout(() => console.log(n), 10);\n}\n", "`n` is modified, and the callback of the timer would only see a copy of it"],
    ["let n = 0;\nsetTimeout(() => { n += 1; }, 10);\nsetTimeout(() => { n += 1; }, 20);\n", "`n` is modified, and the callback of the timer would only see a copy of it"],
    ["let n = 0;\nconst t = setInterval(async () => {\n  n += 1;\n  await new Promise(r => setTimeout(r, 5));\n}, 10);\n", "`n` is modified by an async callback of setInterval, whose runs overlap"],
    ["function f(): void {}\nsetTimeout(f, 10, 1);\n", "the arguments after the delay of setTimeout are not supported yet"],
    ["setTimeout((x: int) => console.log(x), 10);\n", "the callback of a timer takes no parameters"],
    ["function f(n: int): void {}\nsetTimeout(f, 10);\n", "`f` takes parameters: call it from an arrow"],
    ["clearTimeout(1);\n", "clearTimeout expects the value of setTimeout or setInterval"],
    ['setTimeout(() => console.log(1), "10");\n', "the delay of setTimeout is a number of milliseconds"],
  ])("%s", (source, message) => {
    expect(() => compile(source)).toThrow(message);
  });

  it("accepts a loop variable, a fresh binding each turn", () => {
    expect(compile("for (let i = 0; i < 3; i++) {\n  setTimeout(() => console.log(i), 10 * i);\n}\n")).toContain("println!(\"{i}\");");
  });
});

// The examples run on Node.js and natively: the output and the responses must match.
describe.skipIf(!hasRustc())("timers: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-timers-"));
  const exe = (name: string) => join(dir, process.platform === "win32" ? `${name}.exe` : name);
  const servers: { child: ChildProcess; log: () => string }[] = [];
  const ports = { node: 0, native: 0 };

  const freePort = () => new Promise<number>(resolve => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

  function start(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<void> {
    const child = spawn(command, args, { env: { ...process.env, ...env } });
    let log = "";
    servers.push({ child, log: () => log });
    return new Promise((resolve, reject) => {
      child.stdout!.on("data", chunk => {
        log += chunk;
        if (log.includes("Server on")) resolve();
      });
      child.on("exit", code => reject(new Error(`server exited with ${code}: ${log}`)));
    });
  }

  beforeAll(async () => {
    ports.native = await freePort();
    ports.node = await freePort();
    const source = readFileSync("examples/http/reminders.ts", "utf8");
    writeFileSync(join(dir, "reminders-native.ts"), source.replace("app.listen(3000", `app.listen(${ports.native}`));
    writeFileSync(join(dir, "reminders-node.ts"), source.replace("app.listen(3000", `app.listen(${ports.node}`));
    const builds = await Promise.all([
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", "examples/timers.ts", "--dev", "-o", exe("timers")]),
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "reminders-native.ts"), "--dev", "-o", exe("reminders")]),
    ]);
    for (const build of builds) expect(build.stderr).not.toMatch(/warning/);
    await Promise.all([
      start(exe("reminders"), [], {}),
      start(process.execPath, ["--import", "tsx", join(dir, "reminders-node.ts")],
        { NODE_ENV: "production", NODE_PATH: join(process.cwd(), "node_modules") }),
    ]);
  }, 900000);

  afterAll(async () => {
    await Promise.all(servers.map(({ child }) => new Promise(resolve => {
      if (child.exitCode !== null) return resolve(null);
      child.once("exit", resolve);
      child.kill();
    })));
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it("captures the store when scheduling a timer and restores it for async callbacks", async () => {
    const file = join(dir, "trace-timers.ts");
    writeFileSync(file, `
import { AsyncLocalStorage } from "node:async_hooks";
const trace = new AsyncLocalStorage<string>();
function current(): string {
  return trace.getStore() ?? "outside";
}
trace.run("first", () => {
  setTimeout(async () => {
    await new Promise(resolve => setTimeout(resolve, 10));
    console.log("async", current());
  }, 10);
});
trace.run("second", () => {
  setTimeout(() => console.log("sync", current()), 10);
});
console.log("main", current());
`);
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", file, "--dev", "-o", exe("trace")]);
    expect(build.stderr).not.toMatch(/warning/);
    const node = await run(process.execPath, ["--import", "tsx", file]);
    const native = await run(exe("trace"), [], { timeout: 10000 });
    const lines = (text: string) => text.trim().split(/\r?\n/).sort();
    expect(lines(native.stdout)).toEqual(lines(node.stdout));
    expect(lines(native.stdout)).toEqual(["async first", "main outside", "sync second"]);
  }, 600000);

  it("prints what Node.js prints, and ends when the timers are done", async () => {
    const node = await run(process.execPath, ["--import", "tsx", "examples/timers.ts"]);
    const started = Date.now();
    const native = await run(exe("timers"), [], { timeout: 20000 });
    expect(native.stdout).toBe(node.stdout);
    expect(native.stdout).toContain("slow run starts\nslow run starts\nslow run ends\nslow run ends\n");
    // The unref'd timer of 5 s does not keep the program alive.
    expect(Date.now() - started).toBeLessThan(4000);
  });

  it("answers like Express, and runs the reminders after the replies", async () => {
    for (const path of ["/remind?name=ada", "/remind", "/health"]) {
      const [a, b] = await Promise.all([ports.native, ports.node].map(async port => {
        const r = await fetch(`http://127.0.0.1:${port}${path}`);
        return { status: r.status, type: r.headers.get("content-type"), body: await r.text() };
      }));
      expect(a, path).toEqual(b);
    }
    await new Promise(resolve => setTimeout(resolve, 500));
    for (const server of servers) {
      expect(server.log()).toContain("reminder for ada\n");
      expect(server.log()).toContain("reminder for nobody\n");
    }
  });
});
