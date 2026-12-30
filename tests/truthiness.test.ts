// Optional values in conditions (src/codegen/truthiness.ts), printed and sent as JSON
// (src/codegen/optionalOutput.ts): the generated Rust, the errors, and both examples
// compared with Node.js.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { hasRustc } from "./helpers.js";

const run = promisify(execFile);

const TYPES = "interface User {\n  name: string;\n  active: boolean;\n  nickname?: string;\n  visits?: int;\n}\n\n";

const fn = (rust: string, name: string) => rust.match(new RegExp(`fn ${name}\\b[\\s\\S]*?\\n}\\n`))![0];
const body = (source: string, name = "f") => fn(compile(TYPES + source), name);
const call = (args: string) => `\n\nconsole.log(f(${args}));\n`;

describe("truthiness: conditions on optional values", () => {
  it("tests an object for presence, a string for emptiness, a number for 0 and NaN", () => {
    expect(body("function f(u: User | undefined): boolean {\n  return !u;\n}" + call("undefined")))
      .toContain("u.is_none()");
    expect(body("function f(s: string | undefined): int {\n  while (s) {\n    s = undefined;\n  }\n  return 0;\n}" + call("undefined")))
      .toContain("while s.as_deref().is_some_and(|s| !s.is_empty()) {");
    expect(body("function f(n: int | undefined): boolean {\n  return !n;\n}" + call("undefined")))
      .toContain("n.is_none_or(|n| n == 0)");
    expect(body("function f(x: double | undefined): string {\n  if (x) {\n    return \"yes\";\n  }\n  return \"no\";\n}" + call("undefined")))
      .toContain("if x.is_some_and(|x| x != 0.0 && !x.is_nan()) {");
  });

  it("tests an optional boolean for true", () => {
    expect(body("function f(u: User): string {\n  if (u.active && !u.visits) {\n    return \"new\";\n  }\n  return \"old\";\n}" + call("{ name: \"a\", active: true }")))
      .toContain("if u.active && u.visits.is_none_or(|visits| visits == 0) {");
    expect(body("function f(flag: boolean | undefined): boolean {\n  return !flag;\n}" + call("undefined")))
      .toContain("flag != Some(true)");
    expect(body("function f(u: User | undefined): string {\n  if (u?.active) {\n    return \"on\";\n  }\n  return \"off\";\n}" + call("undefined")))
      .toContain("if u.as_ref().map(|u| u.active) == Some(true) {");
  });

  it("narrows the variable in the branch that reads it", () => {
    expect(body("function f(u: User | undefined): string {\n  if (u) {\n    return u.name;\n  }\n  return \"-\";\n}" + call("undefined")))
      .toContain("if let Some(u) = &u {");
    expect(body("function f(s: string | undefined): int {\n  if (s) {\n    return s.length;\n  }\n  return 0;\n}" + call("undefined")))
      .toContain("if let Some(s) = s.as_deref().filter(|&s| !s.is_empty()) {");
    expect(body("function f(u: User | undefined): string {\n  if (u && u.active) {\n    return u.name;\n  }\n  return \"-\";\n}" + call("undefined")))
      .toContain("if let Some(u) = u.as_ref().filter(|&u| u.active) {");
  });

  it("does not narrow when the branch does not read the variable", () => {
    const rust = body("function f(u: User | undefined): string {\n  if (u) {\n    return \"some\";\n  }\n  return \"none\";\n}" + call("undefined"));
    expect(rust).toContain("if u.is_some() {");
    expect(rust).not.toContain("let Some(");
  });

  it("leaves early with a guard, and keeps the value after it", () => {
    expect(body("function f(s: string | undefined): int {\n  if (!s) {\n    return 0;\n  }\n  return s.length;\n}" + call("undefined")))
      .toContain("let Some(s) = s.filter(|s| !s.is_empty()) else {");
    expect(body("function f(u: User | undefined): string {\n  if (!u || !u.active) {\n    return \"-\";\n  }\n  return u.name;\n}" + call("undefined")))
      .toContain("let Some(u) = u.filter(|u| u.active) else {");
    expect(body("function f(n: int | undefined): int {\n  if (!n) {\n    return -1;\n  }\n  return n * 2;\n}" + call("undefined")))
      .toContain("let Some(n) = n.filter(|&n| n != 0) else {");
  });

  it("drops the empty string after a declaration and its guard", () => {
    expect(body("function name(): string | undefined {\n  return \"\";\n}\n\nfunction f(): int {\n  const s = name();\n  if (!s) {\n    return 0;\n  }\n  return s.length;\n}" + call("")))
      .toContain("let Some(s) = name().filter(|s| !s.is_empty()) else {");
  });

  it("reads the value in the operands after the test", () => {
    expect(body("function f(n: int | undefined): boolean {\n  return n !== undefined && n > 2;\n}" + call("undefined")))
      .toContain("n.is_some_and(|n| n > 2)");
    expect(body("function f(n: int | undefined): boolean {\n  if (n && n > 2) {\n    return true;\n  }\n  return false;\n}" + call("undefined")))
      .toContain("n.is_some_and(|n| n != 0 && n > 2)");
    expect(body("function f(n: int | undefined): boolean {\n  return n === undefined || n < 0;\n}" + call("undefined")))
      .toContain("n.is_none_or(|n| n < 0)");
    expect(body("function f(u: User | undefined): boolean {\n  return !u || u.active;\n}" + call("undefined")))
      .toContain("u.as_ref().is_none_or(|u| u.active)");
  });

  it("narrows in a ternary", () => {
    const rust = compile("function f(s: string | undefined): string {\n  return s ? s : \"anonymous\";\n}\n\nconsole.log(f(undefined));\n");
    expect(rust).toContain('if let Some(s) = s.as_deref().filter(|&s| !s.is_empty()) { s.to_owned() } else { String::from("anonymous") }');
  });

  it("keeps the boolean rule for values that are not optional", () => {
    expect(() => compile("function f(n: int): int {\n  if (n) {\n    return 1;\n  }\n  return 0;\n}\n\nconsole.log(f(1));\n"))
      .toThrow("the condition must be a boolean, not `i32`");
    expect(() => compile("function f(n: int, s: string | undefined): boolean {\n  if (s && n) {\n    return true;\n  }\n  return false;\n}\n\nconsole.log(f(1, undefined));\n"))
      .toThrow("`&&` applies to booleans");
    expect(() => compile("function f(s: string): string {\n  return s ? s : \"x\";\n}\n\nconsole.log(f(\"a\"));\n"))
      .toThrow("a ternary condition must be boolean");
  });
});

describe("truthiness: printing and JSON", () => {
  it("prints undefined or the value", () => {
    const rust = compile("let x: int | undefined = undefined;\nconst s: string | undefined = \"a\";\nconsole.log(x, s);\nconsole.log(`x=${x}`);\n");
    expect(rust).toContain('println!("{} {}", crate::rust_ts_shown(&x), crate::rust_ts_shown(&s));');
    expect(rust).toContain('println!("x={}", crate::rust_ts_shown(&x));');
    expect(rust).toContain("use rust_ts::optional::rust_ts_shown;");
  });

  it("prints an optional struct with Debug", () => {
    expect(compile(TYPES + "const u: User | undefined = undefined;\nconsole.log(u);\n"))
      .toContain('println!("{:?}", crate::rust_ts_shown(&u));');
  });

  const server = (route: string) => `import express from "express";\n\n${TYPES}const users: User[] = [];\nconst app = express();\n\n${route}\n\napp.listen(3000);\n`;

  it("leaves out the optional fields of a struct when they are undefined", () => {
    const rust = compile(server('app.get("/", (req, res) => {\n  res.json(users);\n});'));
    expect(rust).toContain('    #[serde(skip_serializing_if = "Option::is_none")]\n    nickname: Option<String>,');
    expect(rust).toContain('    #[serde(skip_serializing_if = "Option::is_none")]\n    visits: Option<i32>,');
  });

  it("inserts an optional value of an object literal when it is present, in key order", () => {
    const rust = compile(server('app.get("/", (req, res) => {\n  const u = users[0];\n  res.json({ name: u.name, nickname: u.nickname, active: u.active });\n});'));
    expect(rust).toContain('let mut object = serde_json::json!({ "name": u.name });');
    expect(rust).toContain('if let Some(nickname) = &u.nickname {\n            object["nickname"] = serde_json::json!(nickname);\n        }');
    expect(rust).toContain('object["active"] = serde_json::json!(u.active);');
  });

  it("still refuses an optional value as the whole response", () => {
    expect(() => compile(server('app.get("/", (req, res) => {\n  res.json(users[0]?.nickname);\n});')))
      .toThrow("res.json does not support optional values yet");
  });
});

// The examples run on Node.js and natively: the output and the responses must match.
describe.skipIf(!hasRustc())("truthiness: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-truthiness-"));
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
    const source = readFileSync("examples/http/accounts.ts", "utf8");
    writeFileSync(join(dir, "accounts-native.ts"), source.replace("app.listen(3000", `app.listen(${ports.native}`));
    writeFileSync(join(dir, "accounts-node.ts"), source.replace("app.listen(3000", `app.listen(${ports.node}`));
    // The CLI generates rust_ts beside its input. Keep both builds in separate directories.
    const isolated = mkdtempSync(join(dir, "truthiness-"));
    const entry = join(isolated, "truthiness.ts");
    writeFileSync(entry, readFileSync("examples/truthiness.ts", "utf8"));
    const builds = await Promise.all([
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", entry, "--dev", "-o", exe("truthiness")]),
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "accounts-native.ts"), "--dev", "-o", exe("accounts")]),
    ]);
    for (const build of builds) expect(build.stderr).not.toMatch(/warning/);
    await Promise.all([
      start(exe("accounts"), [], {}),
      start(process.execPath, ["--import", "tsx", join(dir, "accounts-node.ts")],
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

  it("prints what Node.js prints", async () => {
    const node = await run(process.execPath, ["--import", "tsx", "examples/truthiness.ts"]);
    const native = await run(exe("truthiness"), []);
    expect(native.stdout).toBe(node.stdout);
    expect(native.stdout).toContain("nickname: undefined score: undefined visits: undefined\n");
  });

  it("answers like Express with missing records, empty queries and undefined fields", async () => {
    for (const path of ["/accounts", "/accounts/1", "/accounts/2", "/accounts/3", "/accounts/9", "/greet?name=Ada", "/greet?name=", "/greet"]) {
      const [a, b] = await Promise.all([ports.native, ports.node].map(async port => {
        const r = await fetch(`http://127.0.0.1:${port}${path}`);
        return { status: r.status, type: r.headers.get("content-type"), body: await r.text() };
      }));
      expect(a, path).toEqual(b);
    }
  });
});
