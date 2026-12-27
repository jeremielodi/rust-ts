import pg from "pg";

interface Item {
  name: string;
}

export async function main(): Promise<void> {
  const pool = new pg.Pool({ connectionString: process.argv[2] });
  let sql = "SELECT name FROM (VALUES ('Ada'), ('Lin')) AS items(name) WHERE true";
  let params: string[] = [];
  params.push("A%");
  sql += ` AND name ILIKE $${params.length}`;
  const result = await pool.query(sql, params);
  const items = result.rows as Item[];
  console.log(result.rowCount, items[0].name);
  await pool.end();
}
