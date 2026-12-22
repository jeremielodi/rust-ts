// Stores users in PostgreSQL with the pg package. The same file runs on
// Node.js (node --import tsx examples/db/run.mjs examples/db/users.ts <url>)
// and compiles to SQLx (rust-ts run examples/db/users.ts -- <url>).
import pg from "pg";

interface User {
  id: int;
  name: string;
}

export async function main(): Promise<void> {
  const pool = new pg.Pool({ connectionString: process.argv[2] });
  await pool.query("DROP TABLE IF EXISTS users; CREATE TABLE users (id SERIAL PRIMARY KEY, name TEXT NOT NULL)");
  const inserted = await pool.query("INSERT INTO users (name) VALUES ($1), ($2)", ["Ada", "Linus"]);
  console.log("inserted:", inserted.rowCount);

  // A committed transaction keeps its writes.
  const client = await pool.connect();
  await client.query("BEGIN");
  await client.query("INSERT INTO users (name) VALUES ($1)", ["Grace"]);
  await client.query("COMMIT");

  // A rolled back transaction leaves the table unchanged.
  await client.query("BEGIN");
  await client.query("INSERT INTO users (name) VALUES ($1)", ["Ghost"]);
  await client.query("ROLLBACK");
  client.release();

  const result = await pool.query("SELECT id, name FROM users WHERE id > $1 ORDER BY id", [1]);
  const users = result.rows as User[];
  console.log("rows:", result.rowCount);
  for (const user of users) {
    console.log(user.id, user.name);
  }
  await pool.end();
}
