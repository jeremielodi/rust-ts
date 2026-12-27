// Run with PGHOST, PGPORT, PGUSER, PGPASSWORD and PGDATABASE set.
import pg from "pg";

interface Session {
  app: string;
}

class Transactions {
  static async session(pool: pg.Pool, fail: boolean): Promise<string> {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      if (fail) await client.query("SELECT 1 / 0");
      const result = await client.query("SELECT current_setting('application_name') AS app");
      const sessions = result.rows as Session[];
      await client.query("COMMIT");
      return sessions[0].app;
    } catch {
      await client.query("ROLLBACK");
      return "rolled back";
    } finally {
      client.release();
    }
  }
}

export async function main(): Promise<void> {
  const pool = new pg.Pool({
    user: process.env.PGUSER || "postgres",
    host: process.env.PGHOST || "localhost",
    database: process.env.PGDATABASE || "postgres",
    password: process.env.PGPASSWORD || "",
    port: Number(process.env.PGPORT || "5432"),
    application_name: "rust-ts",
    max: 1,
    idleTimeoutMillis: 0,
    connectionTimeoutMillis: 5000,
  });
  console.log(await Transactions.session(pool, true));
  console.log(await Transactions.session(pool, false));
  await pool.end();
}
