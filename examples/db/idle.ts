// PostgreSQL 14+. Expire only this session, then check that the pool recovers.
import pg from "pg";

export async function main(): Promise<void> {
  const pool = new pg.Pool({ connectionString: process.argv[2], max: 1 });
  pool.on("error", err => {
    console.error("idle:", err.message);
  });
  await pool.query("SET idle_session_timeout = '200ms'");
  await new Promise(resolve => setTimeout(resolve, 800));
  const result = await pool.query("SELECT 1");
  console.log("recovered:", result.rowCount);
  await pool.end();
}
