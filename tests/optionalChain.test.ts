// Optional chaining (src/optionalChain.ts, src/codegen/optionalChain.ts): the lowering of the
// `?.` links, the generated Rust with `??`, comparisons and statements, and both examples
// compared with Node.js.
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

const TYPES = "interface Address {\n  city: string;\n  zip?: string;\n}\n\ninterface User {\n  id: int;\n  name: string;\n  address?: Address;\n  tags: string[];\n}\n\n";

const fn = (rust: string, name: string) => rust.match(new RegExp(`fn ${name}\\b[\\s\\S]*?\\n}\\n`))![0];
const body = (source: string, name = "f") => fn(compile(TYPES + source), name);

describe("optional chaining: lowering", () => {
  it("tests the first link first, and reads the value under a name", () => {
    const [stmt] = parse("u?.address?.city;").body;
    expect(stmt).toMatchObject({ expr: {
      kind: "OptionalExpr", value: { kind: "Identifier", name: "u" }, binding: "u",
      then: { kind: "OptionalExpr", value: { kind: "MemberExpr", object: { name: "u" }, property: "address" }, binding: "address",
        then: { kind: "MemberExpr", object: { kind: "Identifier", name: "address" }, property: "city" } },
      plain: { kind: "OptionalExpr", value: { kind: "MemberExpr", object: { name: "u" }, property: "address" } },
    } });
  });

  it("names an element after its array and a found value", () => {
    const [rows, found] = parse("rows[0]?.total;\nxs.find(x => x > 1)?.y;").body;
    expect(rows).toMatchObject({ expr: { binding: "row", value: { kind: "IndexExpr" } } });
    expect(found).toMatchObject({ expr: { binding: "found" } });
  });

  it("avoids a name that the arguments read", () => {
    const [stmt] = parse("u?.f(u);").body;
    expect(stmt).toMatchObject({ expr: { binding: "uValue", then: { args: [{ name: "u" }] } } });
  });
});

describe("optional chaining: generated Rust", () => {
  it("maps a field of an optional value, with a default", () => {
    expect(body('function f(u: User | undefined): string {\n  return u?.name ?? "anon";\n}\n\nconsole.log(f(undefined));\n'))
      .toContain('match u.as_ref().map(|u| u.name.clone()) { Some(value) => value, None => String::from("anon") }');
  });

  it("chains optional values with and_then", () => {
    expect(body('function f(u: User | undefined): string {\n  return u?.address?.city ?? "-";\n}\n\nconsole.log(f(undefined));\n'))
      .toContain("u.as_ref().and_then(|u| u.address.as_ref().map(|address| address.city.clone()))");
    expect(body('function f(u: User): string {\n  return u.address?.zip ?? "-";\n}\n\nconsole.log(f({ id: 1, name: "a", tags: [] }));\n'))
      .toContain("u.address.as_ref().and_then(|address| address.zip.clone())");
  });

  it("reads an element past the end of an array as undefined", () => {
    expect(body("interface Row {\n  total: int;\n}\n\nfunction f(rows: Row[]): int {\n  return rows[0]?.total ?? 0;\n}\n\nconsole.log(f([]));\n"))
      .toContain("rows.get(0).map(|row| row.total).unwrap_or(0)");
    expect(body("function f(xs: int[], i: int): int {\n  return xs[i]?.valueOf() ?? -1;\n}\n\nconsole.log(f([1], 3));\n"))
      .toContain("xs.get(i as usize).copied()");
  });

  it("calls methods and reads lengths in the chain", () => {
    expect(body('function f(u: User | undefined): string {\n  return u?.name.toUpperCase() ?? "-";\n}\n\nconsole.log(f(undefined));\n'))
      .toContain("u.as_ref().map(|u| u.name.to_uppercase())");
    expect(body("function f(u: User | undefined): int {\n  return u?.tags.length ?? 0;\n}\n\nconsole.log(f(undefined));\n"))
      .toContain("u.as_ref().map(|u| u.tags.len() as i32).unwrap_or(0)");
  });

  it("borrows the element that find gives", () => {
    const rust = body('function f(xs: User[]): string {\n  return xs.find(u => u.id === 2)?.name ?? "-";\n}\n\nconsole.log(f([]));\n');
    expect(rust).toContain("}).map(|found| found.name.clone())");
    expect(rust).not.toContain(".cloned()");
  });

  it("compares inside the chain", () => {
    expect(body('function f(u: User | undefined): boolean {\n  return u?.address?.city === "Lyon";\n}\n\nconsole.log(f(undefined));\n'))
      .toContain('u.as_ref().is_some_and(|u| u.address.as_ref().is_some_and(|address| address.city == "Lyon"))');
    expect(body("function f(u: User | undefined, id: int): boolean {\n  return u?.id !== id;\n}\n\nconsole.log(f(undefined, 1));\n"))
      .toContain("!u.as_ref().is_some_and(|u| u.id == id)");
  });

  it("calls an optional callback or method as a statement", () => {
    expect(body("function f(cb: ((n: int) => void) | undefined): void {\n  cb?.(1);\n}\n\nf(undefined);\n"))
      .toContain("if let Some(cb) = cb.as_ref() { cb(1); }");
    const rust = compile("class Log {\n  info(m: string): void {\n    console.log(m);\n  }\n}\n\nfunction f(l: Log | undefined): void {\n  l?.info(\"x\");\n}\n\nf(new Log());\n");
    expect(rust).toContain('if let Some(l) = l.as_ref() { l.info("x"); }');
  });

  it("names the type of an omitted optional callback", () => {
    const rust = compile("function f(n: int, cb?: (n: int) => void): void {\n  cb?.(n);\n}\n\nf(1);\nf(2, n => console.log(n));\n");
    expect(rust).toContain("f(1, None::<fn(i32) -> ()>);");
  });

  it("reads a value that is never undefined without ?.", () => {
    expect(body("function f(u: User): string {\n  return u.name?.trim();\n}\n\nconsole.log(f({ id: 1, name: \" a \", tags: [] }));\n"))
      .toContain("u.name.trim().to_string()");
  });

  it("works in callbacks, methods and after await", () => {
    expect(compile(TYPES + 'const users: User[] = [{ id: 1, name: "a", tags: [] }];\nconsole.log(users.map(u => u.address?.city ?? "-").join(","));\n'))
      .toContain("u.address.as_ref().map(|address| address.city.clone())");
    expect(compile(TYPES + 'class Cache {\n  private last?: User;\n  name(): string {\n    return this.last?.name ?? "none";\n  }\n}\n\nconsole.log(new Cache().name());\n'))
      .toContain("self.last.as_ref().map(|last| last.name.clone())");
    expect(compile(TYPES + 'async function find(id: int): Promise<User | undefined> {\n  return undefined;\n}\n\nasync function main(): Promise<void> {\n  console.log((await find(1))?.name ?? "?");\n}\n'))
      .toContain("find(1).await.map(|value| value.name)");
  });
});

// The examples run on Node.js and natively: the output and the responses must match.
describe.skipIf(!hasRustc())("optional chaining: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-optional-chain-"));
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
    const source = readFileSync("examples/http/profiles.ts", "utf8");
    writeFileSync(join(dir, "profiles-native.ts"), source.replace("app.listen(3000", `app.listen(${ports.native}`));
    writeFileSync(join(dir, "profiles-node.ts"), source.replace("app.listen(3000", `app.listen(${ports.node}`));
    const builds = await Promise.all([
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", "examples/optionalChain.ts", "--dev", "-o", exe("optionalChain")]),
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "profiles-native.ts"), "--dev", "-o", exe("profiles")]),
    ]);
    for (const build of builds) expect(build.stderr).not.toMatch(/warning/);
    await Promise.all([
      start(exe("profiles"), [], {}),
      start(process.execPath, ["--import", "tsx", join(dir, "profiles-node.ts")],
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
    const node = await run(process.execPath, ["--import", "tsx", "examples/optionalChain.ts"]);
    const native = await run(exe("optionalChain"), []);
    expect(native.stdout).toBe(node.stdout);
    expect(native.stdout).toContain("Lyon unknown unknown\n");
  });

  it("answers like Express with optional customers, addresses and query strings", async () => {
    for (const path of ["/customers/1", "/customers/2", "/customers/3", "/customers/9", "/search?q=%20B", "/search", "/search?q=zz"]) {
      const [a, b] = await Promise.all([ports.native, ports.node].map(async port => {
        const r = await fetch(`http://127.0.0.1:${port}${path}`);
        return { status: r.status, type: r.headers.get("content-type"), body: await r.text() };
      }));
      expect(a, path).toEqual(b);
    }
  });
});
