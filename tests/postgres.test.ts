import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileProject } from "../src/compiler.js";
import { hasRustc } from "./helpers.js";

const run = promisify(execFile);
const user = "interface User {\n  id: int;\n  name: string;\n}\n";
const compileMain = (body: string, head = "") =>
  compileProject('import pg from "pg";\n' + user + head + "\nexport async function main(): Promise<void> {\n  const pool = new pg.Pool({ connectionString: process.argv[2] });\n" + body + "\n}\n");

describe("pg queries", () => {
  it("creates a lazy SQLx pool and runs statements without parameters as raw SQL", () => {
    const p = compileMain('  await pool.query("CREATE TABLE t (id INT); CREATE INDEX i ON t (id)");\n  await pool.end();');
    expect(p.features.has("postgres")).toBe(true);
    expect(p.rust).toMatch(/let pool = crate::rust_ts_pg_pool\(&\{[^]*\}\[2\]\);/);
    expect(p.rust).toContain('crate::RustTsPgResult::count(sqlx::raw_sql("CREATE TABLE t (id INT); CREATE INDEX i ON t (id)").execute(&pool).await);');
    expect(p.rust).toContain("pool.close().await;");
    expect(p.rust).toContain("mod rust_ts {\n    pub mod postgres;\n}\nuse rust_ts::postgres::{RustTsPgResult, rust_ts_pg_pool};");
    expect(p.runtime.map(f => f.path)).toEqual(["rust_ts/postgres.rs"]);
    expect(p.runtime[0]!.code).toContain("pub fn rust_ts_pg_pool(url: &str) -> sqlx::PgPool {");
  });

  it("binds parameters and reads rowCount", () => {
    const p = compileMain('  const name = "Ada";\n  const id = 3;\n  const r = await pool.query("UPDATE users SET name = $1 WHERE id = $2", [name, id]);\n  console.log(r.rowCount ?? 0);');
    expect(p.rust).toContain('let r = crate::RustTsPgResult::count(sqlx::query("UPDATE users SET name = $1 WHERE id = $2").bind(&*name).bind(id).execute(&pool).await);');
    expect(p.rust).toContain('println!("{}", r.row_count);');
  });

  it("decodes rows by column name into a FromRow struct", () => {
    const p = compileProject('import pg from "pg";\ninterface Account {\n  id: int;\n  displayName: string;\n  email?: string;\n  tags: string[];\n}\n' +
      'async function list(pool: pg.Pool): Promise<Account[]> {\n  const result = await pool.query("SELECT * FROM accounts WHERE id > $1", [0]);\n  return result.rows as Account[];\n}\n' +
      'export async function main(): Promise<void> {\n  const pool = new pg.Pool({ connectionString: "postgres://localhost/db" });\n  const accounts = await list(pool);\n  console.log(accounts.length);\n}\n');
    expect(p.rust).toContain('#[derive(sqlx::FromRow)]\nstruct Account {\n    id: i32,\n    #[sqlx(rename = "displayName")]\n    display_name: String,');
    expect(p.rust).toContain("async fn list(pool: &sqlx::PgPool) -> Vec<Account> {");
    expect(p.rust).toContain('let result = crate::RustTsPgResult::rows(sqlx::query("SELECT * FROM accounts WHERE id > $1").bind(0).fetch_all(pool).await);\n    result.decode::<Account>()');
    expect(p.rust).toContain('crate::rust_ts_pg_pool("postgres://localhost/db")');
  });

  it("decodes rows into a declared array type", () => {
    const p = compileMain('  const result = await pool.query("INSERT INTO users (name) VALUES ($1) RETURNING id, name", ["Ada"]);\n  const users: User[] = result.rows;\n  console.log(users.length);');
    expect(p.rust).toContain('crate::RustTsPgResult::rows(sqlx::query("INSERT INTO users (name) VALUES ($1) RETURNING id, name").bind("Ada").fetch_all(&pool).await);');
    expect(p.rust).toContain("let users: Vec<User> = result.decode::<User>();");
  });

  it("runs transactions on a pooled connection and releases it", () => {
    const p = compileMain('  const client = await pool.connect();\n  await client.query("BEGIN");\n  await save(client, "Ada");\n  await client.query("COMMIT");\n  client.release();',
      'async function save(client: pg.PoolClient, name: string): Promise<void> {\n  await client.query("INSERT INTO users (name) VALUES ($1)", [name]);\n}\n');
    expect(p.rust).toContain("let mut client = crate::rust_ts_pg_connect(&pool).await;");
    expect(p.rust).toContain('crate::RustTsPgResult::count(sqlx::raw_sql("BEGIN").execute(client.as_mut()).await);');
    expect(p.rust).toContain("save(&mut client, String::from(\"Ada\")).await;");
    expect(p.rust).toContain("async fn save(client: &mut sqlx::pool::PoolConnection<sqlx::Postgres>, name: String) {");
    expect(p.rust).toContain(".execute(client.as_mut()).await);");
    expect(p.rust).toContain("drop(client);");
  });

  it("binds optional values as nullable parameters", () => {
    const p = compileMain('  const email: Option<string> = None;\n  const age: Option<int> = Some(3);\n  await pool.query("INSERT INTO people (email, age) VALUES ($1, $2)", [email, age]);');
    expect(p.rust).toContain(".bind(email.as_deref()).bind(age).execute(&pool).await");
  });
});

describe("pg diagnostics", () => {
  it.each([
    ['  const sql = "SELECT 1";\n  await pool.query(sql);', /the SQL text of a query must be a string literal/],
    ['  const values = [1];\n  await pool.query("SELECT $1", values);', /pass the query parameters as an array literal/],
    ['  await pool.query("SELECT $1, $2", [1]);', /this query uses 2 parameter\(s\), 1 given/],
    ['  await pool.query("DELETE FROM a WHERE id = $1; DELETE FROM b", [1]);', /a query with parameters runs a single statement/],
    ['  const r = await pool.query("CREATE TABLE t (id INT)");\n  console.log(r.rowCount);', /rowCount is null for this command in Node.js/],
    ['  const r = await pool.query("SELECT 1");\n  console.log(r.rows.length);', /decode the rows into an array of a local interface/],
    ['  const r = await pool.query("SELECT 1");\n  const m = r.rows as Map<string, int>[];', /rows decode into a local data interface/],
    ['  const r = await pool.query("SELECT 1");\n  const m = r.rows as Pair[];', /the column `user` has a type SQLx cannot decode yet/],
    ['  pool.query("SELECT 1");', /query\(\) returns a Promise: await it/],
    ['  pool.on("error", () => {});', /pool.on is not supported yet/],
    ['  const r = await pool.query("SELECT 1");\n  console.log(r.fields);', /result.fields is not supported yet/],
    ['  const c = new pg.Client();', /new pg.Client is not supported yet/],
    ['  console.log(pg);', /use pg only in new pg.Pool/],
    ['  const r = await pool.query<User>("SELECT id, name FROM users");', /type arguments on a method call are not supported yet/],
    ['  await pool.query("SELECT $1", [[1, 2]]);', /query parameters are numbers, strings, booleans or their Option/],
  ])("diagnoses %s", (body, message) => {
    expect(() => compileMain(body, "interface Pair {\n  user: User;\n}\n")).toThrow(message);
  });

  it("supports only the default export of pg", () => {
    expect(() => compileProject('import { Pool } from "pg";\nconsole.log(1);\n')).toThrow(/only the default export of pg/);
  });

  it("requires an async function", () => {
    expect(() => compileProject('import pg from "pg";\nfunction f(pool: pg.Pool): void {\n  await pool.query("SELECT 1");\n}\n')).toThrow(/await/);
  });
});

function hasDocker(): boolean {
  try {
    execFileSync("docker", ["info"], { stdio: "ignore", timeout: 20000 });
    return true;
  } catch {
    return false;
  }
}

// The same files run on Node.js (real pg) and natively (SQLx) against a PostgreSQL in Docker.
describe.skipIf(!hasRustc() || !hasDocker())("pg: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-pg-"));
  const container = `rust-ts-pg-test-${process.pid}`;
  const exe = (name: string) => join(dir, process.platform === "win32" ? name + ".exe" : name);
  let url = "";

  const freePort = () => new Promise<number>(resolve => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

  async function waitForPostgres(): Promise<void> {
    for (let attempt = 0; attempt < 120; attempt++) {
      try {
        // Ready once the server accepts queries over TCP (the init script restarts it once).
        await run("docker", ["exec", container, "psql", "-h", "127.0.0.1", "-U", "postgres", "-c", "SELECT 1"]);
        return;
      } catch {
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }
    throw new Error("PostgreSQL did not start");
  }

  const build = (name: string, file: string) =>
    run(process.execPath, ["--import", "tsx", "src/index.ts", "build", file, "--dev", "-o", exe(name)], { maxBuffer: 1 << 24 });

  beforeAll(async () => {
    const port = await freePort();
    url = `postgres://postgres:rustts@127.0.0.1:${port}/postgres`;
    await run("docker", ["run", "-d", "--rm", "--name", container, "-e", "POSTGRES_PASSWORD=rustts", "-p", `127.0.0.1:${port}:5432`, "postgres:16-alpine"]);
    // The program sees its own arguments, as in `node users.ts <url>`.
    writeFileSync(join(dir, "run.mjs"), "const [file] = process.argv.splice(2, 1);\nconst m = await import(file);\nawait m.main();\n");
    writeFileSync(join(dir, "mismatch.ts"), 'import pg from "pg";\ninterface Row {\n  id: string;\n}\nexport async function main(): Promise<void> {\n  const pool = new pg.Pool({ connectionString: process.argv[2] });\n  const result = await pool.query("SELECT 1 AS id");\n  const rows = result.rows as Row[];\n  console.log(rows.length);\n}\n');
    const builds = await Promise.all([build("users", "examples/db/users.ts"), build("books", "examples/db/books.ts"), build("mismatch", join(dir, "mismatch.ts"))]);
    for (const b of builds) expect(b.stderr).not.toMatch(/warning/);
    await waitForPostgres();
  }, 900000);

  afterAll(async () => {
    await run("docker", ["rm", "-f", container]).catch(() => {});
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  // Each example recreates its table, so the runs are sequential.
  async function both(name: string) {
    const native = await run(exe(name), [url]);
    const node = await run(process.execPath, ["--import", "tsx", join(dir, "run.mjs"), pathToFileURL(`examples/db/${name}.ts`).href, url],
      { env: { ...process.env, NODE_PATH: join(process.cwd(), "node_modules") } });
    return { native: native.stdout, node: node.stdout };
  }

  it("keeps committed writes and drops rolled back ones", async () => {
    const { native, node } = await both("users");
    expect(native).toBe(node);
    expect(native).toBe("inserted: 2\nrows: 2\n2 Linus\n3 Grace\n");
  }, 60000);

  it("returns rows, updates and NULL columns like pg", async () => {
    const { native, node } = await both("books");
    expect(native).toBe(node);
    expect(native).toContain("1 Dune Herbert 4.75\n2 Anonymous unknown 4.5\n");
  }, 60000);

  it("stops with a clear error when a column does not fit its field", async () => {
    const error = await run(exe("mismatch"), [url]).then(() => undefined, (e: { code: number; stderr: string }) => e);
    expect(error?.code).toBe(1);
    expect(error?.stderr).toMatch(/^error: error occurred while decoding column "id": mismatched types/);
  }, 60000);
});
