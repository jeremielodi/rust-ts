// Object spread (src/codegen/objectSpread.ts): struct literals whose fields come from the last
// part that gives them, conditional spreads, and the JSON replies of res.json.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileError, hasRustc } from "./helpers.js";

const run = promisify(execFile);

const USER = "interface User {\n  id: int;\n  name: string;\n  role?: string;\n}\n\ninterface Profile {\n  id: int;\n  name: string;\n  role?: string;\n  bio: string;\n}\n\n" +
  'function make(): User {\n  return { id: 1, name: "a" };\n}\n\n';

const EXPRESS = 'import express from "express";\n\ninterface User {\n  id: int;\n  name: string;\n}\n\nconst app = express();\n';

const fn = (rust: string, name: string) => rust.match(new RegExp(`(?:async )?fn ${name}\\b[\\s\\S]*?\\n}\\n`))![0];

describe("object spread: struct literals", () => {
  it("copies the other fields of a value of the same type, cloned from a borrowed one", () => {
    const rust = compile(USER + "function rename(u: User, name: string): User {\n  return { ...u, name };\n}\n\nconsole.log(rename(make(), \"b\").name);\n");
    expect(fn(rust, "rename")).toContain("    User { id: u.id, role: u.role.clone(), name }\n");
  });

  it("uses the struct update syntax for a value it can move", () => {
    const rust = compile(USER + 'const u = make();\nconst v: User = { ...u, name: "x" };\nconst w: User = { ...make(), id: 7 };\nconsole.log(v.name, w.id);\n');
    expect(rust).toContain('    let v: User = User { name: String::from("x"), ..u };\n');
    expect(rust).toContain("    let w: User = User { id: 7, ..make() };\n");
  });

  it("gives a copy the type of its value", () => {
    const rust = compile(USER + "const u = make();\nconst copy = { ...u };\nconst other = { ...u, id: 2 };\nconsole.log(copy.name, other.id, u.name);\n");
    expect(rust).toContain("    let copy = u.clone();\n    let other = User { id: 2, ..u.clone() };\n");
  });

  it("copies the fields into another interface, the value of a call first", () => {
    const rust = compile(USER + 'function profile(u: User): Profile {\n  return { ...u, bio: "hi" };\n}\n\nconst p: Profile = { bio: "x", ...make() };\nconsole.log(profile(make()).bio, p.name);\n');
    expect(fn(rust, "profile")).toContain('    Profile { id: u.id, name: u.name.clone(), role: u.role.clone(), bio: String::from("hi") }\n');
    expect(rust).toContain('    let p: Profile = {\n        let user = make();\n        Profile { bio: String::from("x"), id: user.id, name: user.name, role: user.role }\n    };\n');
  });

  it("evaluates the values before a call in the order of the source", () => {
    const rust = compile(USER + "function tick(): int {\n  return 3;\n}\n\nconst p: Profile = { bio: `${tick()}`, ...make() };\nconsole.log(p.bio);\n");
    expect(rust).toContain("        let bio = format!(\"{}\", tick());\n        let user = make();\n        Profile { bio, id: user.id, name: user.name, role: user.role }\n");
  });

  it("keeps an earlier value when an optional field of the spread is missing", () => {
    const rust = compile(USER + 'function guest(u: User): Profile {\n  return { role: "guest", bio: "b", ...u };\n}\n\nconsole.log(guest(make()).role);\n');
    expect(fn(rust, "guest")).toContain('role: u.role.clone().or(Some(String::from("guest")))');
  });

  it("turns conditional spreads into if expressions", () => {
    const rust = compile(USER + "function promote(u: User, admin: boolean, ok: boolean): User {\n  return {\n    ...u,\n    // Only for admins.\n" +
      '    ...(admin && { role: "admin" }),\n    ...(ok ? { id: 1, name: "one" } : { id: 2 }),\n  };\n}\n\nconsole.log(promote(make(), true, false).name);\n');
    expect(fn(rust, "promote")).toContain("    User {\n        // Only for admins.\n" +
      '        role: if admin { Some(String::from("admin")) } else { u.role.clone() },\n        id: if ok { 1 } else { 2 },\n' +
      '        name: if ok { String::from("one") } else { u.name.clone() },\n    }\n');
  });

  it("gives an optional value through, when the spread tests it", () => {
    const rust = compile(USER + "function withRole(u: User, role: string | undefined): User {\n  return { id: u.id, name: u.name, ...(role !== undefined && { role }) };\n}\n\nconsole.log(withRole(make(), \"x\").role);\n");
    expect(fn(rust, "with_role")).toContain("    User { id: u.id, name: u.name.clone(), role }\n");
  });
});

describe("object spread: JSON replies", () => {
  const handler = (body: string) => fn(compile(EXPRESS + 'app.get("/", (req, res) => {\n  const user: User = { id: 1, name: "a" };\n' + body + "\n});\napp.listen(3000);\n"), "get_root");

  it("lists the keys of the spread value in a json! literal", () => {
    expect(handler('  res.json({ ...user, token: "t" });')).toContain('res.json(&serde_json::json!({ "id": user.id, "name": user.name, "token": "t" }));');
  });

  it("keeps the place of a key given again, with its last value", () => {
    expect(handler('  res.json({ ok: true, ...user, name: "b" });')).toContain('res.json(&serde_json::json!({ "ok": true, "id": user.id, "name": "b" }));');
  });

  it("inserts the keys of conditional spreads in order", () => {
    const code = handler('  const hint = req.query.hint as string | undefined;\n  const debug = req.query.debug === "1";\n' +
      '  res.status(400).json({ success: false, ...(hint !== undefined && { hint }), ...(debug ? { mode: "debug" } : { mode: "prod" }), ...user });');
    expect(code).toContain('    res.status(400).json(&{\n        let mut object = serde_json::json!({ "success": false });\n' +
      '        if let Some(hint) = &hint {\n            object["hint"] = serde_json::json!(hint);\n        }\n' +
      '        if debug {\n            object["mode"] = serde_json::json!("debug");\n        } else {\n            object["mode"] = serde_json::json!("prod");\n        }\n' +
      '        object["id"] = serde_json::json!(user.id);\n        object["name"] = serde_json::json!(user.name);\n        object\n    });\n');
  });
});

describe("object spread: the refused uses", () => {
  it.each([
    ["interface A {\n  x: int;\n}\nconst n = 3;\nconst a: A = { ...n };\n", /a spread needs a value of an interface of fields/],
    ["interface A {\n  x: int;\n}\ninterface B {\n  x: int;\n  y: int;\n}\nfunction f(b: B): A {\n  return { ...b };\n}\n", /`y` of `B` is not a field of `A`/],
    ["interface A {\n  x: int;\n  y?: int;\n}\nfunction f(a: A, n: int): A {\n  return { ...a, ...(n && { y: n }) };\n}\n", /the condition of a spread must be a boolean/],
    ["interface A {\n  x: int;\n  y?: int;\n}\nfunction f(a: A, n: int | undefined): A {\n  return { ...a, ...(n && { y: n }) };\n}\n", /the condition of a spread must be a boolean[\s\S]*/],
    ["interface A {\n  x: int;\n  y: int;\n}\nfunction f(ok: boolean): A {\n  return { x: 1, ...(ok && { y: 2 }) };\n}\n", /missing required field: A.y/],
    ["interface A {\n  x: int;\n}\nfunction f(a: A): void {\n  const b = { ...a, y: 1 };\n}\n", /an object literal with a spread needs an interface of fields/],
    ["interface A {\n  x: int;\n}\nfunction f(a: A | undefined): A {\n  return { ...a };\n}\n", /a spread value cannot be undefined/],
    ["class C {\n  x: int = 1;\n}\nfunction f(c: C): C {\n  return { ...c };\n}\n", /a spread needs a value of an interface of fields|an object literal with a spread needs an interface/],
    ["interface A {\n  id: int;\n}\nfunction make(): A {\n  return { id: 1 };\n}\nfunction tick(): int {\n  return 2;\n}\nconst a: A = { id: tick(), ...make() };\n", /the value of `id` is replaced by the spread after it/],
  ])("%s", (source, message) => {
    expect(compileError(source).message).toMatch(message);
  });

  it("is still refused in the literal options of the packages", () => {
    expect(compileError('import express from "express";\nimport helmet from "helmet";\n\nconst app = express();\nconst base = { frameguard: false };\napp.use(helmet({ ...base }));\napp.listen(3000);\n').message)
      .toMatch(/expected helmet\(\) or helmet\(\{ \.\.\. \}\)/);
  });
});

// The examples run on Node.js and natively: the output and the responses must match.
describe.skipIf(!hasRustc())("object spread: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-object-spread-"));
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
    const source = readFileSync("examples/http/spread.ts", "utf8");
    writeFileSync(join(dir, "spread-native.ts"), source.replace("app.listen(3000", `app.listen(${ports.native}`));
    writeFileSync(join(dir, "spread-node.ts"), source.replace("app.listen(3000", `app.listen(${ports.node}`));
    const builds = await Promise.all([
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", "examples/spread.ts", "--dev", "-o", exe("spread")]),
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "spread-native.ts"), "--dev", "-o", exe("api")]),
    ]);
    for (const build of builds) expect(build.stderr).not.toMatch(/warning/);
    await Promise.all([
      start(exe("api"), [], {}),
      start(process.execPath, ["--import", "tsx", join(dir, "spread-node.ts")],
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
    const node = await run(process.execPath, ["--import", "tsx", "examples/spread.ts"]);
    const native = await run(exe("spread"), []);
    expect(native.stdout).toBe(node.stdout);
    expect(native.stdout).toContain("LYON pays late\nLyon -\nnone pays late\n");
  });

  it("answers like Express with spreads in the JSON replies", async () => {
    for (const path of ["/items/2", "/items/9", "/items/9?hint=try%201", "/items/1/renamed", "/items/1/renamed?verbose=1", "/items/3/renamed"]) {
      const [a, b] = await Promise.all([ports.native, ports.node].map(async port => {
        const r = await fetch(`http://127.0.0.1:${port}${path}`);
        return { status: r.status, type: r.headers.get("content-type"), body: await r.text() };
      }));
      expect(a, path).toEqual(b);
    }
  });
});
