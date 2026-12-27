// A JSON API over PostgreSQL: async Express handlers awaiting pg queries.
// Node.js: node --import tsx examples/db/run.mjs examples/db/api.ts <url>
// Native:  rust-ts run examples/db/api.ts -- <url>
import express from "express";
import pg from "pg";

pg.types.setTypeParser(pg.types.builtins.DATE, value => value);

interface CalendarDay {
  label: string;
  day: string;
  other?: string;
}

interface Book {
  id: int;
  title: string;
  year: int;
}

interface NewBook {
  title: string;
  year: int;
}

export async function main(): Promise<void> {
  const pool = new pg.Pool({ connectionString: process.argv[2] });
  // Requests served, shared by the handlers.
  let served = 0;
  await pool.query("DROP TABLE IF EXISTS books; CREATE TABLE books (id SERIAL PRIMARY KEY, title TEXT NOT NULL, year INT NOT NULL)");
  await pool.query("INSERT INTO books (title, year) VALUES ($1, $2), ($3, $4)", ["Dune", 1965, "Neuromancer", 1984]);

  const app = express();
  app.use(express.json());

  app.get("/calendar", async (req, res) => {
    const result = await pool.query("SELECT 'leap'::text AS label, DATE '2024-02-29' AS day, NULL::date AS other");
    const days = result.rows as CalendarDay[];
    res.json({ day: days[0].day, raw: result.rows });
  });

  app.get("/catalog", async (req, res) => {
    const result = await pool.query("SELECT b.*, NULL::text AS note, 9007199254740993::bigint AS code, 12.30::numeric AS price, true AS available, '[1,2]'::jsonb AS tags FROM books b ORDER BY id LIMIT 1");
    res.json(result.rows);
  });

  app.get("/books", async (req, res) => {
    served += 1;
    const result = await pool.query("SELECT id, title, year FROM books ORDER BY id");
    const books = result.rows as Book[];
    res.json(books);
  });

  app.get("/books/:id", async (req, res) => {
    served += 1;
    // The text of the path parameter: /books/abc finds nothing.
    const result = await pool.query("SELECT id, title, year FROM books WHERE id::text = $1", [req.params.id]);
    const books = result.rows as Book[];
    if (books.length === 0) {
      return res.status(404).json({ error: "Not found" });
    }
    return res.json(books[0]);
  });

  app.post("/books", async (req, res) => {
    const book: NewBook = req.body;
    const result = await pool.query("INSERT INTO books (title, year) VALUES ($1, $2) RETURNING id, title, year", [book.title, book.year]);
    const added = result.rows as Book[];
    served += 1;
    res.status(201).json(added[0]);
  });

  app.get("/stats", (req, res) => {
    res.json({ served: served });
  });

  // In a try block, the SQL error reaches the catch block with the message of PostgreSQL.
  app.get("/safe", async (req, res) => {
    try {
      await pool.query("SELECT * FROM missing_table");
      res.send("unreachable");
    } catch (e) {
      res.status(500).json({ error: (e as Error).message });
    }
  });

  // Without a try, an SQL error rejects the handler's promise: like Express 4, the server stops.
  app.get("/broken", async (req, res) => {
    await pool.query("SELECT * FROM missing_table");
    res.send("unreachable");
  });

  app.listen(3000, () => {
    console.log("listening");
  });
}
