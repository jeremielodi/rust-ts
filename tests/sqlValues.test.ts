// Arrays of SQL parameters of several types (src/codegen/sqlValues.ts): generated code, errors, and
// queries compared with pg on PostgreSQL. The database is RUST_TS_PG_URL when it is set, otherwise
// a disposable cluster of RUST_TS_PG_BIN, otherwise PostgreSQL in Docker; without them it is skipped.
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { hasRustc } from "./helpers.js";

const run = promisify(execFile);
const program = (body: string, head = "") =>
  `import pg from "pg";\n${head}\nexport async function main(): Promise<void> {\n  const pool = new pg.Pool({ connectionString: process.argv[2] });\n${body}\n  await pool.end();\n}\n`;

describe("SQL values: generated Rust", () => {
  it("converts each value as pg sends it and runs the query with the array", () => {
    const rust = compile(program('  let params: (string | int | double | boolean | undefined)[] = [];\n  const name = "x";\n  params.push(name, 3, 1.5, true, undefined);\n  let sql = "SELECT $1::text";\n  sql += " WHERE true";\n  const result = await pool.query(sql, params);\n  console.log(result.rowCount);'));
    expect(rust).toContain("let mut params: Vec<crate::RustTsPgValue> = vec![];");
    expect(rust).toContain("crate::RustTsPgValue::from(name)");
    expect(rust).toContain("crate::RustTsPgValue::from(3)");
    expect(rust).toContain("crate::RustTsPgValue::from(1.5)");
    expect(rust).toContain("crate::RustTsPgValue::NULL");
    expect(rust).toContain("crate::RustTsPgResult::collect_values(&*(sql), &(params), &pool).await");
    expect(rust).toContain("pub struct RustTsPgValue(Option<String>);");
    expect(rust).not.toContain("impl From<super::date::RustTsDate> for RustTsPgValue");
  });

  it("reads an alias, optional values, dates and a helper that pushes", () => {
    const rust = compile(program('  let params: SqlValue[] = [new Date(0)];\n  console.log(add("a", params));\n  const result = await pool.query("SELECT $1::text, $2::text", params);\n  console.log(result.rowCount);',
      'type SqlValue = string | int | Date | undefined;\nfunction add(value: SqlValue, params: SqlValue[]): string {\n  params.push(value);\n  return `$${params.length}`;\n}\n'));
    expect(rust).toContain("fn add(value: crate::RustTsPgValue, params: &mut Vec<crate::RustTsPgValue>) -> String {");
    expect(rust).toContain('add(crate::RustTsPgValue::from(String::from("a")), &mut params)');
    expect(rust).toContain("impl From<super::date::RustTsDate> for RustTsPgValue");
    expect(rust).not.toContain("type SqlValue");
  });

  it("keeps the typed binds of single-type arrays and literal arrays", () => {
    const rust = compile(program('  let params: string[] = ["a"];\n  const r = await pool.query("SELECT $1::text, $2::int", [params[0], 2]);\n  const s = await pool.query("SELECT $1::text", params);\n  console.log(r.rowCount, s.rowCount);'));
    expect(rust).toContain(".bind(");
    expect(rust).not.toContain("RustTsPgValue");
  });
});

describe("SQL values: errors", () => {
  it.each([
    [program('  let params: (string | int)[] = [];\n  params.push([1]);'), "an SQL parameter is a string, a number, a boolean, a Date or undefined, not `Vec<i32>`"],
    ["function f(x: int | string): void {}\n", "unions of primitive types are not supported yet"],
    ["type A = int | string;\n", "unions of primitive types are not supported yet"],
  ])("%s", (source, message) => {
    expect(() => compile(source)).toThrow(message);
  });
});

/** A seeded generator, for texts that are the same on every run. */
function random(seed: number): () => number {
  return () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
}

/** Queries whose `$n` hide in strings, comments, quotes, and values of every kind. */
function differential(): string {
  const next = random(7);
  const pieces = ["'", "''", "\\", "\"", "$", "$1", "$$", "-", "--", "/*", "*/", "a", "é", "🎉", " ", "\n", "\t", "E'", "x"];
  const texts = Array.from({ length: 200 }, () => Array.from({ length: Math.floor(next() * 8) }, () => pieces[Math.floor(next() * pieces.length)]).join(""));
  const cases: [string, string][] = [
    ["SELECT $1::text AS t", '["O\'Brien"]'],
    ["SELECT $1::text AS t", '["back\\\\slash \\\\\' end"]'],
    ["SELECT $1::text AS t", '["$2 stays text"]'],
    ["SELECT $1::text AS t", '["ünïcødé 🎉 multi\\nline"]'],
    ["SELECT $1::text AS t", '[""]'],
    ["SELECT ($1 + 1)::text AS t", '["41"]'],
    ["SELECT 'it''s $1' || $1::text AS t", "[5]"],
    ["-- $2 is in a comment\nSELECT $1::text AS t", "[true]"],
    ["/* $2 /* nested $3 */ still */ SELECT $1::text AS t", "[false]"],
    ["SELECT $q$ $1 $$ $q$ || $1::text AS t", '["d"]'],
    ["SELECT $$ $1 $$ || $1::text AS t", '["e"]'],
    ['SELECT "a$1"::text AS t FROM (SELECT $1::text AS "a$1") s', '["quoted"]'],
    ["SELECT E'\\'$1' || $1::text AS t", '["f"]'],
    ["SELECT e'\\\\' || $1::text AS t", '["g"]'],
    ["SELECT $1::text AS t LIMIT $2", '["limited", 1.0]'],
    ["SELECT (id = $1)::text AS t FROM (VALUES (5)) v(id)", '["5"]'],
    ["SELECT ($1::boolean AND NOT $2::boolean)::text AS t", '[true, false]'],
    ["SELECT $1::text AS t", "[0.1]"], ["SELECT $1::text AS t", "[1e21]"], ["SELECT $1::text AS t", "[1.5e-7]"],
    ["SELECT $1::text AS t", "[-0.0]"], ["SELECT $1::text AS t", "[123456789012.5]"], ["SELECT $1::float8::text AS t", "[Number(\"x\")]"],
    ["SELECT $1::float8::text AS t", "[Number(\"Infinity\")]"], ["SELECT $1::text AS t", "[-2147483648]"], ["SELECT $1::text AS t", "[big]"],
    ["SELECT $1::text AS t", "[new Date(2026, 0, 5, 10, 30, 15, 7)]"], ["SELECT ($1::timestamptz AT TIME ZONE 'UTC')::text AS t", "[new Date(Date.UTC(2026, 6, 1, 23, 30))]"],
    ["SELECT $1::date::text AS t", '["2026-03-01"]'],
    ["SELECT coalesce($1::text, 'null') AS t", "[undefined]"],
    ["SELECT $2::text AS t", '["a", "b"]'], ["SELECT $1::text AS t", "[]"], ["SELECT 1::text AS t", '["x"]'],
    ["SELECT $1::int::text AS t", '["many"]'], ["SELECT 1; SELECT $1::text AS t", '["two"]'],
  ];
  const lines = cases.map(([sql, values], i) => `  await show(pool, ${i}, ${JSON.stringify(sql)}, ${values});`);
  lines.push(`  const texts: string[] = ${JSON.stringify(texts)};`);
  lines.push("  for (let i = 0; i < texts.length; i++) await show(pool, 100 + i, \"SELECT $1::text || '|' || length($1::text)::text AS t\", [texts[i]]);");
  return `import pg from "pg";

type SqlValue = string | int | long | double | boolean | Date | undefined;

interface Row {
  t?: string;
}

async function show(pool: pg.Pool, i: int, sql: string, values: SqlValue[]): Promise<void> {
  try {
    const result = await pool.query(sql, values);
    const rows = result.rows as Row[];
    console.log(i, rows.length, rows[0].t ?? "NULL");
  } catch (e) {
    console.log(i, "error", (e as Error).message);
  }
}

export async function main(): Promise<void> {
  const pool = new pg.Pool({ connectionString: process.argv[2] });
  const big: long = 9007199254740991;
${lines.join("\n")}
  await pool.end();
}
`;
}

function hasDocker(): boolean {
  try {
    execFileSync("docker", ["info"], { stdio: "ignore", timeout: 10000 });
    return true;
  } catch {
    return false;
  }
}

const given = process.env.RUST_TS_PG_URL;
const pgBin = process.env.RUST_TS_PG_BIN;
describe.skipIf(!hasRustc() || (!given && !pgBin && !hasDocker()))("SQL values: native and pg", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-sql-values-"));
  const container = `rust-ts-sql-values-${process.pid}`;
  const data = join(dir, "cluster");
  const exe = (name: string) => join(dir, process.platform === "win32" ? name + ".exe" : name);
  let url = given ?? "";
  let started: "cluster" | "docker" | undefined;

  const freePort = () => new Promise<number>(resolve => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

  beforeAll(async () => {
    if (!given) {
      const port = await freePort();
      const password = randomUUID();
      url = `postgres://postgres:${password}@127.0.0.1:${port}/postgres`;
      if (pgBin) {
        const file = join(dir, "password");
        writeFileSync(file, password + "\n", { mode: 0o600 });
        await run(join(pgBin, "initdb"), ["-D", data, "-U", "postgres", "-A", "scram-sha-256", "--pwfile", file, "-E", "UTF8", "--locale=C"]);
        // On Windows the server can inherit execFile's pipes and keep the promise pending.
        execFileSync(join(pgBin, "pg_ctl"), ["-D", data, "-l", join(dir, "postgres.log"), "-o", `-h 127.0.0.1 -p ${port}`, "-w", "start"], { stdio: "ignore" });
        started = "cluster";
      } else {
        await run("docker", ["run", "-d", "--rm", "--name", container, "-e", `POSTGRES_PASSWORD=${password}`, "-p", `127.0.0.1:${port}:5432`, "postgres:16-alpine"]);
        started = "docker";
      }
    }
    writeFileSync(join(dir, "run.mjs"), "const [file] = process.argv.splice(2, 1);\nconst m = await import(file);\nawait m.main();\n");
    writeFileSync(join(dir, "cases.ts"), differential());
    const builds = await Promise.all([["filters", "examples/db/filters.ts"], ["cases", join(dir, "cases.ts")]].map(([name, file]) =>
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", file!, "--dev", "-o", exe(name!)], { maxBuffer: 1 << 24 })));
    for (const b of builds) expect(b.stderr).not.toMatch(/warning/);
    for (let attempt = 0; attempt < 120; attempt++) {
      try {
        await run(process.execPath, ["-e", "const pg = require('pg'); const p = new pg.Pool({ connectionString: process.argv[1] }); p.query('SELECT 1').then(() => p.end(), () => process.exit(1));", url]);
        return;
      } catch {
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }
    throw new Error("PostgreSQL did not start");
  }, 900000);

  afterAll(async () => {
    if (started === "cluster") await run(join(pgBin!, "pg_ctl"), ["-D", data, "-m", "fast", "-w", "stop"]);
    if (started === "docker") await run("docker", ["rm", "-f", container]).catch(() => {});
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  async function both(name: string, file: string) {
    const native = await run(exe(name), [url], { maxBuffer: 1 << 24 });
    const node = await run(process.execPath, ["--import", "tsx", join(dir, "run.mjs"), pathToFileURL(file).href, url],
      { env: { ...process.env, NODE_PATH: join(process.cwd(), "node_modules") }, maxBuffer: 1 << 24 });
    return { native: native.stdout, node: node.stdout };
  }

  it("prints what Node.js prints for the example", async () => {
    const { native, node } = await both("filters", join(process.cwd(), "examples/db/filters.ts"));
    expect(native).toBe(node);
    expect(native).toContain("4 O'Brien notebook 9\n");
    expect(native).toContain('bind message supplies 2 parameters, but prepared statement "" requires 1\n');
  }, 120000);

  it("sends every value and finds every parameter as pg does", async () => {
    const { native, node } = await both("cases", join(dir, "cases.ts"));
    expect(native).toBe(node);
    expect(node).toContain("could not determine data type of parameter $1");
    expect(node).toContain("cannot insert multiple commands into a prepared statement");
    expect(readFileSync(join(dir, "cases.ts"), "utf8")).toContain("SELECT $$ $1 $$");
  }, 120000);
});
