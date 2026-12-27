import { execFile, execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { io, type Socket } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileProject } from "../src/compiler.js";
import { hasRustc, runRust } from "./helpers.js";
import { pgNumeric } from "../src/codegen/pgJson.js";

const run = promisify(execFile);
const user = "interface User {\n  id: int;\n  name: string;\n}\n";
const compileMain = (body: string, head = "") =>
  compileProject('import pg from "pg";\n' + user + head + "\nexport async function main(): Promise<void> {\n  const pool = new pg.Pool({ connectionString: process.argv[2] });\n" + body + "\n}\n");

describe("pg queries", () => {
  it("builds lazy pools with connection fields and pool limits", () => {
    const p = compileProject(readFileSync("examples/db/pool.ts", "utf8"));
    expect(p.rust).toContain(".connect_lazy_with(sqlx::postgres::PgConnectOptions::new().username(");
    expect(p.rust).toContain(".max_connections(");
    expect(p.rust).toContain(".acquire_timeout(");
    expect(p.rust).toContain(".application_name(");
    expect(compileMain('  const other = new pg.Pool({ connectionString: "postgres://localhost/db", max: 2 });\n  await other.end();').rust)
      .toContain("crate::rust_ts_pg_url_pool(");
  });

  it.skipIf(!hasRustc())("preserves NUMERIC scale, sign, implicit zero groups and special values", () => {
    const run = runRust(pgNumeric + `
fn main() {
    let decode = |words: &[u16]| pg_numeric(&words.iter().flat_map(|w| w.to_be_bytes()).collect::<Vec<_>>()).unwrap();
    assert_eq!(decode(&[2, 0, 0, 2, 12, 3000]), "12.30");
    assert_eq!(decode(&[1, 65534, 16384, 8, 1]), "-0.00000001");
    assert_eq!(decode(&[1, 2, 0, 0, 123]), "12300000000");
    assert_eq!(decode(&[0, 0, 0, 3]), "0.000");
    assert_eq!(decode(&[0, 0, 49152, 0]), "NaN");
    assert!(pg_numeric(&[0, 1]).is_err());
}`, "debug");
    expect(run.code, run.stderr).toBe(0);
  });

  it("binds pushed values separately from computed SQL", () => {
    const p = compileProject(readFileSync("examples/db/search.ts", "utf8"));
    expect(p.rust).toContain("RustTsPgResult::collect(");
    expect(p.rust).toContain("q.bind(value)");
    expect(p.rust).toContain("decode::<Item>()");
  });

  it("accepts typed arrays with literal SQL and literal arguments with computed SQL", () => {
    const p = compileMain('  const ids = [1];\n  await pool.query("SELECT $1", ids);\n  const sql = "SELECT $1, $2";\n  await pool.query(sql, [1, "Ada"]);');
    expect(p.rust).toContain("q.bind(value)");
    expect(p.rust).toContain('.bind(1).bind("Ada")');
  });

  it("creates a lazy SQLx pool and runs statements without parameters as raw SQL", () => {
    const p = compileMain('  await pool.query("CREATE TABLE t (id INT); CREATE INDEX i ON t (id)");\n  await pool.end();');
    expect(p.features.has("postgres")).toBe(true);
    expect(p.rust).toMatch(/let pool = crate::rust_ts_pg_pool\(&\{[^]*\}\[2\]\);/);
    expect(p.rust).toContain('crate::RustTsPgResult::count(sqlx::raw_sql("CREATE TABLE t (id INT); CREATE INDEX i ON t (id)").execute(&pool).await);');
    expect(p.rust).toContain("pool.close().await;");
    // The error module holds the errors of the query forms used in try blocks.
    expect(p.rust).toContain("mod rust_ts {\n    pub mod error;\n    pub mod postgres;\n}\nuse rust_ts::postgres::{RustTsPgResult, rust_ts_pg_pool};");
    expect(p.runtime.map(f => f.path)).toEqual(["rust_ts/error.rs", "rust_ts/postgres.rs"]);
    expect(p.runtime[1]!.code).toContain("pub fn rust_ts_pg_pool(url: &str) -> sqlx::PgPool {");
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

  it("infers untyped rows as an array and includes the JSON decoder only when needed", () => {
    const p = compileMain('  const r = await pool.query("SELECT 1");\n  const rows = r.rows;\n  console.log(rows.length, r.rows.length);');
    expect(p.rust).toContain("r.json_rows()");
    expect(p.rust).toContain("r.rows.len()");
    expect(p.features.has("json")).toBe(true);
    expect(p.runtime.some(f => f.code.includes("fn pg_json_column"))).toBe(true);
    const typed = compileMain('  const r = await pool.query("SELECT * FROM users");\n  const users: User[] = r.rows;\n  console.log(users.length);');
    expect(typed.rust).toContain("r.decode::<User>()");
    expect(typed.runtime.some(f => f.code.includes("fn pg_json_column"))).toBe(false);
  });

  it("shares a pool between main and async Express handlers without a lock", () => {
    const p = compileProject(readFileSync("examples/db/api.ts", "utf8"), "api.ts");
    expect(p.rust).toMatch(/static POOL: LazyLock<sqlx::PgPool> = LazyLock::new\(\|\| crate::rust_ts_pg_pool\(/);
    expect(p.rust).toContain("static SERVED: LazyLock<tokio::sync::Mutex<i32>> = LazyLock::new(|| tokio::sync::Mutex::new(0));");
    expect(p.rust).toContain("async fn get_books() -> ExpressResponse {\n    let pool = &*POOL;");
    expect(p.rust).toContain("    drop(served_guard);\n    let result = crate::RustTsPgResult::rows(");
    expect(p.rust).toContain("pub async fn rust_ts_async_main() {\n    let pool = &*POOL;");
    expect(p.rust).toContain('#[derive(serde::Serialize, sqlx::FromRow)]\nstruct Book {');
    expect(p.rust).toContain("result.json_rows_text_dates()");
    expect(p.rust).toContain("postgres::PgNullableText");
  });

  it("binds optional values as nullable parameters", () => {
    const p = compileMain('  const email: Option<string> = None;\n  const age: Option<int> = Some(3);\n  await pool.query("INSERT INTO people (email, age) VALUES ($1, $2)", [email, age]);');
    expect(p.rust).toContain(".bind(email.as_deref()).bind(age).execute(&pool).await");
  });
});

describe("pg diagnostics", () => {
  it.each([
    ['  await pool.query(1);', /string SQL text/],
    ['  await pool.query("SELECT $1", 1);', /array of SQL parameters/],
    ['  await pool.query("SELECT $1, $2", [1]);', /this query uses 2 parameter\(s\), 1 given/],
    ['  await pool.query("DELETE FROM a WHERE id = $1; DELETE FROM b", [1]);', /a query with parameters runs a single statement/],
    ['  const r = await pool.query("CREATE TABLE t (id INT)");\n  console.log(r.rowCount);', /rowCount is null for this command in Node.js/],
    ['  const r = await pool.query("SELECT 1");\n  const m = r.rows as Map<string, int>[];', /rows decode into a local data interface/],
    ['  const r = await pool.query("SELECT 1");\n  const m = r.rows as Pair[];', /the column `user` has a type SQLx cannot decode yet/],
    ['  pool.query("SELECT 1");', /query\(\) returns a Promise: await it/],
    ['  pool.on("connect", () => {});', /expected pool.on/],
    ['  const label = "db";\n  const other = new pg.Pool();\n  other.on("error", err => console.error(label, err.message));', /listener cannot capture label/],
    ['  const other = new pg.Pool({ max: 0 });', /max must be an integer/],
    ['  const other = new pg.Pool({ port: 65536 });', /port must be an integer/],
    ['  const other = new pg.Pool({ user: true });', /user must be a string/],
    ['  const other = new pg.Pool({ host: "db", connectionString: "postgres:\/\/db" });', /either connectionString/],
    ['  const other = new pg.Pool({ ssl: true });', /unsupported pg.Pool option/],
    ['  const r = await pool.query("SELECT 1");\n  console.log(r.fields);', /result.fields is not supported yet/],
    ['  const c = new pg.Client();', /new pg.Client is not supported yet/],
    ['  console.log(pg);', /use pg only in new pg.Pool/],
    ['  const r = await pool.query<User>("SELECT id, name FROM users");', /type arguments on a method call are not supported yet/],
    ['  await pool.query("SELECT $1", [[1, 2]]);', /query parameters are numbers, strings, booleans or their Option/],
  ])("diagnoses %s", (body, message) => {
    expect(() => compileMain(body, "interface Pair {\n  user: User;\n}\n")).toThrow(message);
  });

  it("replaces the silent checkout ping when the pool has an error listener", () => {
    const p = compileProject(readFileSync("examples/db/idle.ts", "utf8"));
    expect(p.rust).toContain("crate::rust_ts_pg_monitor(");
    expect(p.rust).toContain("err.message");
  });

  it("supports the named DATE parser and its alias at startup", () => {
    const p = compileProject('import pg, { types as parsers } from "pg";\nparsers.setTypeParser(parsers.builtins.DATE, v => v);\ninterface Day { date: string; }\nexport async function main(): Promise<void> {\n const pool = new pg.Pool();\n const r = await pool.query("SELECT CURRENT_DATE AS date");\n const days = r.rows as Day[];\n console.log(days.length);\n}');
    expect(p.rust).toContain('sqlx(try_from = "crate::rust_ts::postgres::PgText")');
    expect(() => compileProject('import pg from "pg";\npg.types.setTypeParser(1082, v => "x");\nconsole.log(1);')).toThrow(/identity parser/);
  });

  it("rejects named Pool imports", () => {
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

// Always create a disposable cluster: these examples recreate tables and databases.
const pgBin = process.env.RUST_TS_PG_BIN;
describe.skipIf(!hasRustc() || (!pgBin && !hasDocker()))("pg: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-pg-"));
  const container = `rust-ts-pg-test-${process.pid}`;
  const exe = (name: string) => join(dir, process.platform === "win32" ? name + ".exe" : name);
  let url = "";
  const data = join(dir, "cluster");
  const psql = (...args: string[]) => pgBin
    ? run(join(pgBin, "psql"), [url, "-v", "ON_ERROR_STOP=1", ...args])
    : run("docker", ["exec", container, "psql", "-h", "127.0.0.1", "-U", "postgres", ...args]);
  let apiPorts = { native: 0, node: 0 };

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
        await psql("-c", "SELECT 1");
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
    const password = randomUUID();
    url = `postgres://postgres:${password}@127.0.0.1:${port}/postgres`;
    if (pgBin) {
      const file = join(dir, "password");
      writeFileSync(file, password + "\n", { mode: 0o600 });
      await run(join(pgBin, "initdb"), ["-D", data, "-U", "postgres", "-A", "scram-sha-256", "--pwfile", file, "-E", "UTF8", "--locale=C"]);
      // On Windows the server can inherit execFile's pipes and keep the promise pending.
      execFileSync(join(pgBin, "pg_ctl"), ["-D", data, "-l", join(dir, "postgres.log"), "-o", `-h 127.0.0.1 -p ${port}`, "-w", "start"], { stdio: "ignore" });
    } else {
      await run("docker", ["run", "-d", "--rm", "--name", container, "-e", `POSTGRES_PASSWORD=${password}`, "-p", `127.0.0.1:${port}:5432`, "postgres:16-alpine"]);
    }
    // The program sees its own arguments, as in `node users.ts <url>`.
    writeFileSync(join(dir, "run.mjs"), "const [file] = process.argv.splice(2, 1);\nconst m = await import(file);\nawait m.main();\n");
    writeFileSync(join(dir, "mismatch.ts"), 'import pg from "pg";\ninterface Row {\n  id: string;\n}\nexport async function main(): Promise<void> {\n  const pool = new pg.Pool({ connectionString: process.argv[2] });\n  const result = await pool.query("SELECT 1 AS id");\n  const rows = result.rows as Row[];\n  console.log(rows.length);\n}\n');
    apiPorts = { native: await freePort(), node: await freePort() };
    const api = readFileSync("examples/db/api.ts", "utf8");
    writeFileSync(join(dir, "api-native.ts"), api.replace("app.listen(3000", `app.listen(${apiPorts.native}`));
    writeFileSync(join(dir, "api-node.ts"), api.replace("app.listen(3000", `app.listen(${apiPorts.node}`));
    const builds = await Promise.all([build("idle", "examples/db/idle.ts"), build("pool", "examples/db/pool.ts"), build("users", "examples/db/users.ts"), build("books", "examples/db/books.ts"),
      build("search", "examples/db/search.ts"), build("mismatch", join(dir, "mismatch.ts")), build("api", join(dir, "api-native.ts"))]);
    for (const b of builds) expect(b.stderr).not.toMatch(/warning/);
    await waitForPostgres();
  }, 900000);

  afterAll(async () => {
    await Promise.all(servers.map(server => new Promise(resolve => {
      if (server.exitCode !== null) return resolve(null);
      server.once("exit", resolve);
      server.kill();
    })));
    if (pgBin) await run(join(pgBin, "pg_ctl"), ["-D", data, "-m", "fast", "-w", "stop"]);
    else await run("docker", ["rm", "-f", container]).catch(() => {});
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it("filters rows with dynamic SQL like pg", async () => {
    expect(await both("search")).toEqual({ native: "1 Ada\n", node: "1 Ada\n" });
  });

  it("reports an expired idle session once and reuses the pool", async () => {
    const native = await run(exe("idle"), [url]);
    const node = await run(process.execPath, ["--import", "tsx", "examples/db/run.mjs", "examples/db/idle.ts", url]);
    expect(native.stdout).toBe("recovered: 1\n");
    expect(native.stdout).toBe(node.stdout);
    expect(node.stderr).toMatch(/^idle: terminating connection due to idle-session timeout\n$/);
    // A socket reset can reach the checkout ping before the server's final message.
    expect(native.stderr).toMatch(/^idle: (terminating connection due to idle-session timeout|error communicating with database: [^\r\n]+)\n$/);
  }, 60000);

  it("connects with individual settings and runs a transaction in a class method", async () => {
    const db = new URL(url);
    const env = { ...process.env, PGHOST: db.hostname, PGPORT: db.port, PGUSER: db.username,
      PGPASSWORD: db.password, PGDATABASE: db.pathname.slice(1) };
    const native = await run(exe("pool"), [], { env });
    const node = await run(process.execPath, ["--import", "tsx", "examples/db/run.mjs", "examples/db/pool.ts"], { env });
    expect(native.stdout).toBe(node.stdout);
    expect(native.stdout).toBe("rolled back\nrust-ts\n");
  }, 60000);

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

  const servers: ChildProcess[] = [];
  // Starts a server and waits for the line printed by app.listen's callback.
  function start(command: string, args: string[], env: NodeJS.ProcessEnv = {}): Promise<ChildProcess> {
    const child = spawn(command, args, { env: { ...process.env, ...env } });
    servers.push(child);
    let log = "";
    return new Promise((resolve, reject) => {
      child.stdout!.on("data", chunk => {
        log += chunk;
        if (log.includes("listening")) resolve(child);
      });
      child.stderr!.on("data", chunk => { log += chunk; });
      child.on("exit", code => reject(new Error(`server exited with ${code}: ${log}`)));
    });
  }

  it("relays Socket.IO broadcasts between two native processes and Node", async () => {
    const file = "examples/http/socketCluster.ts";
    expect((await build("socketCluster", file)).stderr).not.toMatch(/warning/);
    await psql("-c", "CREATE TABLE socket_io_attachments (id bigserial UNIQUE, created_at timestamptz DEFAULT NOW(), payload bytea)");
    const token = randomUUID();
    const clients: Socket[] = [];
    const event = (socket: Socket, name: string) => new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("missing " + name + " on client " + clients.indexOf(socket))), 8000);
      socket.once(name, value => { clearTimeout(timer); resolve(value); });
    });
    async function send(sender: Socket, action: string, payload: unknown, reply: string, targets: Socket[]) {
      const pending = Promise.all(targets.map(client => event(client, reply)));
      sender.emit(action, payload);
      return pending;
    }
    try {
      for (const native of [false, true, true]) {
        const port = await freePort();
        const args = [url, String(port)];
        await start(native ? exe("socketCluster") : process.execPath,
          native ? args : ["--import", "tsx", file, ...args], { CHAT_TOKEN: token });
        const client = io("http://127.0.0.1:" + port, { auth: { token }, transports: ["websocket"], reconnection: false });
        clients.push(client);
        expect(await event(client, "welcome")).toBe(client.id);
        expect(await send(client, "join", "chat", "joined", [client])).toEqual(["chat"]);
      }
      const [node, a, b] = clients as [Socket, Socket, Socket];
      const seen = clients.map(() => [] as string[]);
      clients.forEach((client, i) => client.on("message", post => seen[i]!.push(post.text)));
      for (const sender of [a, node]) {
        for (const text of ["hi", "é".repeat(4200)]) {
          const results = await send(sender, "post", { room: "chat", text }, "message", clients);
          expect(results).toEqual(clients.map(() => ({ from: sender.id, text })));
        }
      }
      expect(await send(b, "typing", "chat", "typing", [node, a])).toEqual([b.id, b.id]);
      await send(a, "leave", "chat", "left", [a]);
      await send(node, "post", { room: "chat", text: "last" }, "message", [node, b]);
      expect(await send(node, "notice", "all", "notice", clients)).toEqual(["all", "all", "all"]);
      expect(seen.map(values => values.length)).toEqual([5, 4, 5]);
      b.disconnect();
      expect(await send(a, "notice", "bye", "notice", [node, a])).toEqual(["bye", "bye"]);
    } finally {
      clients.forEach(client => client.disconnect());
    }
  }, 900000);

  async function request(port: number, method: string, path: string, body?: string) {
    const headers = body ? { "content-type": "application/json" } : undefined;
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers, body });
    const kept = [...r.headers].filter(([k]) => !["date", "connection", "keep-alive", "etag"].includes(k));
    return { status: r.status, headers: Object.fromEntries(kept), body: await r.text() };
  }

  it("serves async Express handlers that await pg queries like Node", async () => {
    // One database each: both servers recreate their table.
    await psql("-c", "CREATE DATABASE api_native", "-c", "CREATE DATABASE api_node");
    const base = url.slice(0, url.lastIndexOf("/") + 1);
    const [native, node] = await Promise.all([
      start(exe("api"), [base + "api_native"]),
      start(process.execPath, ["--import", "tsx", join(dir, "run.mjs"), pathToFileURL(join(dir, "api-node.ts")).href, base + "api_node"],
        { NODE_ENV: "production", NODE_PATH: join(process.cwd(), "node_modules") }),
    ]);
    const compare = async (method: string, path: string, body?: string) => {
      const [a, b] = await Promise.all([request(apiPorts.native, method, path, body), request(apiPorts.node, method, path, body)]);
      expect(a, `${method} ${path}`).toEqual(b);
      return a;
    };
    expect((await compare("GET", "/books")).body).toBe('[{"id":1,"title":"Dune","year":1965},{"id":2,"title":"Neuromancer","year":1984}]');
    expect((await compare("GET", "/catalog")).body).toBe('[{"id":1,"title":"Dune","year":1965,"note":null,"code":"9007199254740993","price":"12.30","available":true,"tags":[1,2]}]');
    expect((await compare("GET", "/calendar")).body).toBe('{"day":"2024-02-29","raw":[{"label":"leap","day":"2024-02-29","other":null}]}');
    expect((await compare("GET", "/books/2")).body).toBe('{"id":2,"title":"Neuromancer","year":1984}');
    expect((await compare("GET", "/books/9")).status).toBe(404);
    await compare("GET", "/books/abc");
    expect((await compare("POST", "/books", '{"title":"Hyperion","year":1989}')).status).toBe(201);
    await compare("POST", "/books", '{"title":');
    await compare("GET", "/nope");
    // Concurrent requests: each handler unlocks `served` while it waits for PostgreSQL.
    await Promise.all(Array.from({ length: 20 }, () => compare("GET", "/books")));
    expect((await compare("GET", "/stats")).body).toBe('{"served":25}');
    expect(await compare("GET", "/safe")).toMatchObject({ status: 500, body: '{"error":"relation \\"missing_table\\" does not exist"}' });

    // An SQL error in an async handler stops the server, as with Express 4.
    const exited = (child: ChildProcess) => new Promise<number | null>(resolve => {
      if (child.exitCode !== null) resolve(child.exitCode);
      else child.once("exit", resolve);
    });
    for (const child of [native, node]) child.removeAllListeners("exit");
    const exits = [native, node].map(exited);
    await Promise.all([apiPorts.native, apiPorts.node].map(port => fetch(`http://127.0.0.1:${port}/broken`).catch(() => undefined)));
    expect(await Promise.all(exits)).toEqual([1, 1]);
  }, 120000);

  it("stops with a clear error when a column does not fit its field", async () => {
    const error = await run(exe("mismatch"), [url]).then(() => undefined, (e: { code: number; stderr: string }) => e);
    expect(error?.code).toBe(1);
    expect(error?.stderr).toMatch(/^error: error occurred while decoding column "id": mismatched types/);
  }, 60000);
});
