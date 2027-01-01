// Handlebars templates (src/codegen/handlebars.ts, templateRuntime.ts), compared with the npm package.
import { execFile, spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileError, hasRustc, rust } from "./helpers.js";

const root = join(import.meta.dirname, ".."), run = promisify(execFile);
const IMPORT = 'import Handlebars from "handlebars";\n';
const fixtures = join(root, "tests/fixtures/handlebars");

describe("handlebars", () => {
  it("makes a Rust function of a helper, and checks the values of the template", () => {
    const code = rust(IMPORT + 'Handlebars.registerHelper("money", (v: double, unit?: string) => v.toFixed(2) + (unit ?? ""));\nconst page = Handlebars.compile("{{money v}}");\nconsole.log(page({ v: 2 }));');
    expect(code).toContain("fn money_helper(v: f64, unit: Option<");
    expect(code).toContain('crate::rust_ts_register_helper("money", |args| Ok(crate::RustTsHelperValue::Json(serde_json::json!(money_helper(args.get::<f64>(0, "a number")?');
    expect(code).toContain('crate::RustTsTemplate::compile("{{money v}}", true)');
    expect(code).toContain("page.render(&serde_json::json!({");
  });

  it("writes no template engine in the other programs", () => {
    expect(rust('console.log("{{a}}");')).not.toContain("RustTsTemplate");
  });

  it.each([
    ["a named import", 'import { compile } from "handlebars";\nconsole.log(compile("a")({}));', "only the default export of handlebars is supported"],
    ["an async helper", IMPORT + 'Handlebars.registerHelper("x", async (a: int) => a);', "Handlebars does not wait for an async helper"],
    ["a block helper", IMPORT + 'Handlebars.registerHelper("x", (o: Handlebars.HelperOptions) => o.fn(1));', "a block helper (options.fn) is not supported yet"],
    ["a helper without a value", IMPORT + 'Handlebars.registerHelper("x", (a: int) => { console.log(a); });', "the helper `xHelper` gives no value"],
    ["a built-in helper", IMPORT + 'Handlebars.registerHelper("each", (a: int) => a);', "the helper each of Handlebars cannot be replaced"],
    ["an unknown option", IMPORT + 'Handlebars.compile("x", { strict: true });', "the option strict of Handlebars.compile is not supported"],
    ["another function", IMPORT + "Handlebars.create();", "Handlebars.create is not supported yet"],
    ["a date in the data", IMPORT + 'const p = Handlebars.compile("x");\nconsole.log(p({ d: new Date() }));', "a template would print this date as JavaScript does in English"],
    ["a call without data", IMPORT + 'const p = Handlebars.compile("x");\np();', "a template takes one value"],
  ])("refuses %s", (_, source, message) => {
    expect(compileError(source).message).toBe(message);
  });
});

describe.skipIf(!hasRustc())("handlebars, native and Node.js", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-handlebars-"));
  const program = (name: string) => join(dir, name + ".ts");
  const exe = (name: string) => join(dir, process.platform === "win32" ? `${name}.exe` : name);
  const node = ["--import", "tsx", "--import", "./prelude/node.mjs"];

  beforeAll(async () => {
    // The generated Rust is written beside the programs, and Node.js finds handlebars from their folder.
    for (const file of readdirSync(fixtures).filter(f => f.endsWith(".ts"))) copyFileSync(join(fixtures, file), join(dir, file));
    copyFileSync(join(root, "examples/handlebars.ts"), program("example"));
    symlinkSync(join(root, "node_modules"), join(dir, "node_modules"), "junction");
    writeFileSync(program("missing"), IMPORT + `Handlebars.registerHelper("money", (v: double, unit: string) => v.toFixed(2) + unit);
try { console.log(Handlebars.compile("{{money 2.5 unit}}")({ a: 1 })); } catch (e) { console.log((e as Error).message); }
try { console.log(Handlebars.compile("{{money 'x' 'y'}}")({ a: 1 })); } catch (e) { console.log((e as Error).message); }
`);
    const builds = await Promise.all(["engine", "uses", "server", "example", "missing"].map(name =>
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", program(name), "--dev", "-o", exe(name)], { cwd: root })));
    for (const build of builds) expect(build.stderr).not.toMatch(/warning/);
  }, 900000);

  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  it.each([["engine", 80], ["uses", 10], ["example", 10]])("%s prints what Node.js prints", (name, least) => {
    const expected = spawnSync(process.execPath, [...node, program(name)], { cwd: root, encoding: "utf8" });
    expect(expected.status, expected.stderr).toBe(0);
    const native = spawnSync(exe(name), [], { cwd: dir, encoding: "utf8" });
    expect(native.status, native.stderr).toBe(0);
    expect(expected.stdout.split("\n").length).toBeGreaterThan(least);
    expect(native.stdout.split("\n")).toEqual(expected.stdout.split("\n"));
  }, 60000);

  it("gives an error when the template does not give the type of a helper", () => {
    expect(spawnSync(exe("missing"), [], { encoding: "utf8" }).stdout).toBe(
      "the helper money expects a text as its argument 2, not undefined\nthe helper money expects a number as its argument 1, not x\n");
  });

  it("shares templates between the routes of a server", async () => {
    const answers = async (command: string, args: string[]): Promise<unknown[]> => {
      const probe = createServer().listen(0);
      await new Promise(r => probe.once("listening", r));
      const port = (probe.address() as AddressInfo).port;
      await new Promise(r => probe.close(r));
      const server = spawn(command, args, { cwd: root, env: { ...process.env, PORT: String(port) }, stdio: ["ignore", "pipe", "ignore"] });
      try {
        await new Promise((ready, failed) => { server.stdout.once("data", ready); server.once("exit", failed); });
        return await Promise.all(["page?t=A%26B", "async", "broken", "caught", "page", "api/row/ann"].map(async path => {
          const r = await fetch(`http://127.0.0.1:${port}/${path}`);
          // The page of an error contains the stack in Node.js.
          return [path, r.status, r.headers.get("content-type"), r.status === 500 ? "" : await r.text()];
        }));
      } finally {
        server.kill();
      }
    };
    const native = await answers(exe("server"), []);
    expect(native).toEqual(await answers(process.execPath, [...node, program("server")]));
    expect(native[0]).toEqual(["page?t=A%26B", 200, "text/html; charset=utf-8", "<h1>A&amp;B</h1><li>a&lt;b 2.00 €</li>"]);
    expect(native[2]![1]).toBe(500);
  }, 60000);
});
