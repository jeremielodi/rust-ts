// process.env and dotenv (src/codegen/processEnv.ts, src/codegen/dotenv.ts): generated code,
// errors, the example, and .env files read by the rust-ts runtime and by the dotenv package.
import { execFile, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile, compileProject } from "../src/compiler.js";
import { hasRustc } from "./helpers.js";
import { dotenvCases } from "./dotenvCases.js";

const run = promisify(execFile);

describe("process.env: generated Rust", () => {
  it("reads a variable as an optional string", () => {
    const rust = compile('function port(): string {\n  return process.env.PORT || "3000";\n}\nfunction named(name: string): boolean {\n  return process.env[name] === "1" && process.env["DEBUG"] !== undefined;\n}\n');
    expect(rust).toContain('match crate::rust_ts_env("PORT") { Some(value) if !value.is_empty() => value, _ => String::from("3000") }');
    expect(rust).toContain('crate::rust_ts_env(name).as_deref() == Some("1") && crate::rust_ts_env("DEBUG").is_some()');
    expect(rust).toContain("pub fn rust_ts_env(name: &str) -> Option<String>");
    expect(rust).not.toContain("fn rust_ts_dotenv");
  });

  it("sets a variable for the rest of the program", () => {
    const rust = compile('process.env.NODE_ENV = process.env.NODE_ENV || "production";\nconsole.log(process.env.NODE_ENV ?? "");\n');
    expect(rust).toContain('crate::rust_ts_set_env("NODE_ENV", match crate::rust_ts_env("NODE_ENV") { Some(value) if !value.is_empty() => value, _ => String::from("production") });');
  });

  it("loads a .env file with dotenv.config", () => {
    const rust = compile('import dotenv from "dotenv";\ndotenv.config();\ndotenv.config({ path: "app.env", override: true, quiet: true });\nconst PORT = process.env.PORT ?? "3000";\nconsole.log(PORT);\n');
    expect(rust).toContain('crate::rust_ts_dotenv("", false);\n    crate::rust_ts_dotenv("app.env", true);');
    expect(rust).toContain("fn dotenv_parse(text: &str) -> Vec<(String, String)>");
  });

  it("shares a setting with the routes of an Express application", () => {
    const rust = compile('import express from "express";\nimport dotenv from "dotenv";\n\ndotenv.config();\nconst app = express();\nconst NAME = process.env.APP_NAME || "api";\nconst DEBUG = process.env.DEBUG === "1";\n\napp.get("/", (req, res) => {\n  res.json({ name: NAME, debug: DEBUG });\n});\n\napp.listen(3000);\n');
    expect(rust).toContain('static NAME_STATIC: LazyLock<String> = LazyLock::new(|| match crate::rust_ts_env("APP_NAME") { Some(value) if !value.is_empty() => value, _ => String::from("api") });');
    expect(rust).toContain('static DEBUG_STATIC: LazyLock<bool>');
    expect(rust).toContain("fn main() {\n    crate::rust_ts_dotenv(\"\", false);\n    let app = Router::new()");
  });

  it("calls config imported by name", () => {
    const rust = compile('import { config } from "dotenv";\nfunction load(path: string): void {\n  config({ path });\n}\nload(".env.local");\n');
    expect(rust).toContain("crate::rust_ts_dotenv(path, false);");
  });

  it("loads dotenv/config before the modules create their constants", () => {
    const dir = mkdtempSync(join(tmpdir(), "rust-ts-env-"));
    try {
      writeFileSync(join(dir, "db.ts"), 'export const URL = process.env.DATABASE_URL ?? "none";\nexport function url(): string {\n  return URL;\n}\n');
      const entry = join(dir, "main.ts");
      writeFileSync(entry, 'import "dotenv/config";\nimport { url } from "./db";\nconsole.log(url());\n');
      const p = compileProject(readFileSync(entry, "utf8"), entry);
      expect(p.rust).toMatch(/INIT\.call_once\(\|\| \{\n\s+crate::rust_ts_dotenv\("", false\);\n\s+crate::db::rust_ts_init\(\);/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("process.env: errors", () => {
  it.each([
    ["const env = process.env;\nconsole.log(env);\n", "process.env is read one variable at a time"],
    ["process.env.PORT = 3000;\n", "an environment variable holds a string, not `i32`"],
    ['process.env.A += "x";\n', "`+=` on an environment variable is not supported"],
    ["console.log(process.env[1] ?? \"\");\n", "the name of an environment variable is a string, not `i32`"],
    ['import dotenv from "dotenv";\nconst result = dotenv.config();\n', "the result of dotenv.config() is not supported yet"],
    ['import dotenv from "dotenv";\ndotenv.config({ path: [".env", ".env.local"] });\n', "several paths are not supported yet"],
    ['import dotenv from "dotenv";\ndotenv.config({ quiet: false });\n', "only quiet: true is supported"],
    ['import dotenv from "dotenv";\ndotenv.config({ debug: true });\n', "the debug messages of dotenv are not supported"],
    ['import dotenv from "dotenv";\ndotenv.config({ encoding: "latin1" });\n', 'only the encoding "utf8" is supported'],
    ['import dotenv from "dotenv";\ndotenv.config({ processEnv: {} });\n', "the option processEnv of dotenv.config is not supported"],
    ['import { parse } from "dotenv";\nconsole.log(parse);\n', "dotenv.parse is not supported yet"],
    ['import dotenv from "dotenv";\nconst d = dotenv;\n', "use dotenv only to call dotenv.config(...)"],
    ['function f(n: int): int {\n  return n || 1;\n}\nfunction g(s: int[]): int[] {\n  return s || [];\n}\n', "`Vec<i32>` is always true"],
  ])("%s", (source, message) => {
    expect(() => compile(source)).toThrow(message);
  });
});

/** The program that loads each file and prints the variables its keys may name. */
function readerProgram(cases: { keys: string[] }[]): string {
  const list = cases.map((c, i) => [`case${i}.env`, ...c.keys]);
  return `import dotenv from "dotenv";

const CASES: string[][] = ${JSON.stringify(list)};

export function main(): void {
  for (const c of CASES) {
    dotenv.config({ path: c[0] });
    for (let i = 1; i < c.length; i++) {
      console.log(\`\${c[i]}=\${encodeURIComponent(process.env[c[i]] ?? "<undefined>")}\`);
    }
  }
}
`;
}

// The rules of config: a variable of the process or of the program is kept, unless override;
// a missing file adds nothing; on Windows the names ignore case.
const RULES = `import dotenv from "dotenv";

function show(name: string): void {
  console.log(\`\${name}=\${process.env[name] ?? "<undefined>"}\`);
}

export function main(): void {
  process.env.RTR_SET = "program";
  dotenv.config({ path: "rules.env" });
  for (const name of ["RTR_PARENT", "RTR_SET", "RTR_NEW", "rtr_parent", "rtr_new", "RTR_EMPTY"]) show(name);
  dotenv.config({ path: "missing.env" });
  dotenv.config({ path: "override.env", override: true });
  for (const name of ["RTR_PARENT", "RTR_SET", "RTR_NEW", "RTR_EMPTY", "RTR_LATER"]) show(name);
  dotenv.config({ path: "rules.env" });
  show("RTR_NEW");
}
`;

describe.skipIf(!hasRustc())("process.env: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-dotenv-"));
  const exe = (name: string) => join(dir, process.platform === "win32" ? `${name}.exe` : name);
  const cases = dotenvCases();
  const env = { ...process.env, RTR_PARENT: "parent", RTR_EMPTY: "" };

  beforeAll(async () => {
    cases.forEach((c, i) => writeFileSync(join(dir, `case${i}.env`), c.text));
    writeFileSync(join(dir, "reader.ts"), readerProgram(cases));
    writeFileSync(join(dir, "rules.ts"), RULES);
    writeFileSync(join(dir, "rules.env"), "RTR_PARENT=file\nRTR_SET=file\nRTR_NEW=file\nrtr_new=lower\nRTR_EMPTY=file\n");
    writeFileSync(join(dir, "override.env"), "RTR_PARENT=override\nRTR_SET=override\nRTR_EMPTY=override\nRTR_LATER=override\n");
    // Node.js finds dotenv and tsx from the folder of the programs.
    symlinkSync(resolve("node_modules"), join(dir, "node_modules"), "junction");
    const builds = await Promise.all([
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", "examples/env/settings.ts", "--dev", "-o", exe("settings")]),
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "reader.ts"), "--dev", "-o", exe("reader")]),
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "rules.ts"), "--dev", "-o", exe("rules")]),
    ]);
    for (const build of builds) expect(build.stderr).not.toMatch(/warning/);
  }, 900000);

  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  const node = (file: string) => run(process.execPath, ["--import", "tsx", resolve("examples/async/run.mjs"), file], { cwd: dir, env, maxBuffer: 64 << 20 });

  it("prints what Node.js prints for the example", async () => {
    const options = { env: { ...process.env, NODE_ENV: "" } };
    delete options.env.NODE_ENV;
    const expected = await run(process.execPath, ["--import", "tsx", "examples/async/run.mjs", "examples/env/settings.ts"], options);
    const native = await run(exe("settings"), [], options);
    expect(native.stdout).toBe(expected.stdout);
    expect(native.stdout).toContain("ADDRESS = 12%20Main%20Street%0ASpringfield\n");
  });

  it("reads every .env file as the dotenv package does", async () => {
    const expected = await node("reader.ts");
    const native = spawnSync(exe("reader"), [], { cwd: dir, env, encoding: "utf8", maxBuffer: 64 << 20 });
    const lines = expected.stdout.split("\n");
    expect(lines.length).toBeGreaterThan(3000);
    expect(native.stdout.split("\n")).toEqual(lines);
  });

  it("keeps the variables already defined, unless override", async () => {
    const expected = await node("rules.ts");
    const native = spawnSync(exe("rules"), [], { cwd: dir, env, encoding: "utf8" });
    expect(native.stdout).toBe(expected.stdout);
    expect(native.stdout).toContain("RTR_PARENT=parent\nRTR_SET=program\nRTR_NEW=file\n");
  });
});
