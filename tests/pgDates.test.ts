// Dates in PostgreSQL (P2-5b, src/codegen/dates.ts and postgres.ts): Date parameters and
// Date fields of rows, compared with pg. The database is RUST_TS_PG_URL when it is set,
// otherwise a PostgreSQL started in Docker for these tests.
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

describe("pg dates: generated Rust", () => {
  const source = 'import pg from "pg";\ninterface Event {\n  title: string;\n  starts: Date;\n  ends?: Date;\n}\n' +
    "export async function main(): Promise<void> {\n  const pool = new pg.Pool({ connectionString: process.argv[2] });\n  const from = new Date();\n" +
    '  const ends: Date | undefined = undefined;\n  await pool.query("INSERT INTO events (starts, ends) VALUES ($1, $2)", [from, ends]);\n' +
    '  const result = await pool.query("SELECT title, starts, ends FROM events WHERE starts >= $1", [from]);\n  const events = result.rows as Event[];\n  console.log(events.length);\n}\n';

  it("binds dates and decodes Date fields", () => {
    const p = compileProject(source);
    expect(p.rust).toContain(".bind(from).bind(ends)");
    expect(p.rust).toContain("#[derive(sqlx::FromRow)]");
    expect(p.rust).toContain("starts: crate::RustTsDate,");
    expect(p.rust).toContain("ends: Option<crate::RustTsDate>,");
  });

  it("gives the date runtime its SQLx types only with pg", () => {
    const date = (code: string) => compileProject(code).runtime?.find(f => f.name === "date")?.code ?? "";
    expect(date(source)).toContain("impl sqlx::Type<sqlx::Postgres> for RustTsDate");
    expect(date("const d = new Date();\nconsole.log(d);\n")).not.toContain("sqlx");
  });

  it("refuses an array of dates in a row", () => {
    expect(() => compileProject(source.replace("ends?: Date;", "ends: Date[];").replace("const ends: Date | undefined = undefined;\n", "")
      .replace("[from, ends]", "[from, from]"))).toThrow("the column `ends` has a type SQLx cannot decode yet");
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

const given = process.env.RUST_TS_PG_URL;

describe.skipIf(!hasRustc() || (!given && !hasDocker()))("pg dates: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-pg-dates-"));
  const container = `rust-ts-pg-dates-${process.pid}`;
  const exe = join(dir, process.platform === "win32" ? "events.exe" : "events");
  let url = given ?? "";

  const freePort = () => new Promise<number>(resolve => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

  beforeAll(async () => {
    if (!given) {
      const port = await freePort();
      url = `postgres://postgres:rustts@127.0.0.1:${port}/postgres`;
      await run("docker", ["run", "-d", "--rm", "--name", container, "-e", "POSTGRES_PASSWORD=rustts", "-p", `127.0.0.1:${port}:5432`, "postgres:16-alpine"]);
    }
    writeFileSync(join(dir, "run.mjs"), "const [file] = process.argv.splice(2, 1);\nconst m = await import(file);\nawait m.main();\n");
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", "examples/db/events.ts", "--dev", "-o", exe], { maxBuffer: 1 << 24 });
    expect(build.stderr).not.toMatch(/warning/);
    if (!given) {
      for (let attempt = 0; ; attempt++) {
        try {
          await run("docker", ["exec", container, "psql", "-h", "127.0.0.1", "-U", "postgres", "-c", "SELECT 1"]);
          break;
        } catch (error) {
          if (attempt > 120) throw error;
          await new Promise(resolve => setTimeout(resolve, 500));
        }
      }
    }
  }, 900000);

  afterAll(async () => {
    if (!given) await run("docker", ["rm", "-f", container]).catch(() => {});
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it("stores and reads dates like pg", async () => {
    const native = await run(exe, [url]);
    const node = await run(process.execPath, ["--import", "tsx", join(dir, "run.mjs"), pathToFileURL("examples/db/events.ts").href, url],
      { env: { ...process.env, NODE_PATH: join(process.cwd(), "node_modules") } });
    expect(native.stdout).toBe(node.stdout);
    expect(native.stdout).toBe("2 review 2027-01-04T13:30:00.000Z open\n3 retro 2027-01-15T16:00:00.000Z open\nkickoff lasts 120 minutes\n" +
      "from first to last: 18.3 days\n2026 11 26 0 18 30\nserver clock is close: true\n");
  }, 60000);
});
