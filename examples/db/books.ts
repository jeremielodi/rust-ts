// Books in PostgreSQL: RETURNING, UPDATE, a NULL column, and the pool and a
// client passed to functions. Run it like users.ts.
import pg from "pg";

interface Book {
  id: int;
  title: string;
  author?: string;
  rating: double;
}

async function addBook(client: pg.PoolClient, title: string, author: string): Promise<int> {
  const added = await client.query("INSERT INTO books (title, author, rating) VALUES ($1, $2, $3) RETURNING id, title, author, rating", [title, author, 4.5]);
  const books = added.rows as Book[];
  return books[0].id;
}

async function count(pool: pg.Pool): Promise<int> {
  const result = await pool.query("SELECT id, title, author, rating FROM books");
  return result.rowCount ?? 0;
}

export async function main(): Promise<void> {
  const pool = new pg.Pool({ connectionString: process.argv[2] });
  await pool.query("DROP TABLE IF EXISTS books; CREATE TABLE books (id SERIAL PRIMARY KEY, title TEXT NOT NULL, author TEXT, rating FLOAT8 NOT NULL)");
  const client = await pool.connect();
  await client.query("BEGIN");
  const title = "Dune";
  const first = await addBook(client, title, "Herbert");
  await client.query("INSERT INTO books (title, rating) VALUES ($1, $2)", ["Anonymous", 4.5]);
  await client.query("COMMIT");
  client.release();
  console.log("first id:", first);
  const updated = await pool.query("UPDATE books SET rating = rating + $1 WHERE id = $2", [0.25, first]);
  console.log("updated:", updated.rowCount);
  console.log("count:", await count(pool));
  const result = await pool.query("SELECT id, title, author, rating FROM books ORDER BY id");
  const books = result.rows as Book[];
  for (const book of books) {
    console.log(book.id, book.title, book.author ?? "unknown", book.rating);
  }
  await pool.end();
}
