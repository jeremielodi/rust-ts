// A search with optional filters: the SQL text and its parameters are built step by step, and
// the parameters have several types. They are sent as pg sends them: PostgreSQL gives each one
// the type the query needs ("2" for an integer column, a double for LIMIT).
import pg from "pg";

type SqlValue = string | int | double | boolean | Date | undefined;

interface Product {
  id: int;
  name: string;
  price: int;
}

interface Filters {
  search?: string;
  minPrice?: int;
  inStock?: boolean;
  since?: Date;
  limit?: string;
}

const PRODUCTS = "(VALUES (1, 'Pen', 3, true, DATE '2026-01-10'), (2, 'Ink', 12, false, DATE '2026-03-02'), " +
  "(3, 'Paper', 7, true, DATE '2026-05-20'), (4, 'O''Brien notebook', 9, true, DATE '2026-06-01')) AS p(id, name, price, stock, added)";

// Adds a condition and its value: the number of the parameter is the length of the array.
function condition(sql: string, column: string, value: SqlValue, params: SqlValue[]): string {
  params.push(value);
  return `${sql} AND ${column} $${params.length}`;
}

async function search(pool: pg.Pool, filters: Filters): Promise<Product[]> {
  let sql = `SELECT id, name, price FROM ${PRODUCTS} WHERE true`;
  let params: SqlValue[] = [];
  if (filters.search !== undefined) sql = condition(sql, "name ILIKE", `%${filters.search}%`, params);
  if (filters.minPrice !== undefined) sql = condition(sql, "price >=", filters.minPrice, params);
  if (filters.inStock !== undefined) sql = condition(sql, "stock =", filters.inStock, params);
  if (filters.since !== undefined) sql = condition(sql, "added >=", filters.since, params);
  const limit = Math.min(Number.parseInt(filters.limit ?? "10"), 100);
  params.push(limit);
  sql += ` ORDER BY id LIMIT $${params.length}`;
  const result = await pool.query(sql, params);
  return result.rows as Product[];
}

export async function main(): Promise<void> {
  const pool = new pg.Pool({ connectionString: process.argv[2] });
  for (const p of await search(pool, { search: "n", inStock: true })) console.log(p.id, p.name, p.price);
  for (const p of await search(pool, { minPrice: 5, since: new Date(2026, 1, 1), limit: "2" })) console.log(p.id, p.name);
  console.log((await search(pool, { search: "o'brien" })).length);

  // A text for an integer column, and undefined as NULL.
  let params: SqlValue[] = ["2", undefined];
  const found = await pool.query(`SELECT name, $2::text IS NULL AS missing FROM ${PRODUCTS} WHERE id = $1`, params);
  console.log(found.rowCount);

  // The errors of PostgreSQL, as pg reports them.
  try {
    await pool.query("SELECT $1::int AS n", params);
  } catch (e) {
    console.log((e as Error).message);
  }
  try {
    let bad: SqlValue[] = ["many"];
    await pool.query("SELECT $1::int AS n", bad);
  } catch (e) {
    console.log((e as Error).message);
  }
  await pool.end();
}
