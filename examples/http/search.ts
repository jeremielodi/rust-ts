// Destructuring in route handlers: the path parameters, the query string with its defaults,
// and the JSON body, as in a real Node.js backend.
// Node.js: node --import tsx examples/http/search.ts
import express from "express";

/** The query string of /books: every value is an optional string. */
interface BookQuery {
  q?: string;
  page?: string;
  sort?: string;
}

interface Book {
  id: int;
  title: string;
  author: string;
}

interface NewBook {
  title: string;
  author: string;
}

const app = express();
app.use(express.json());

app.get("/books", (req, res) => {
  const { q = "", page = "1", sort } = req.query as BookQuery;
  res.json({ q, page, sorted: sort !== undefined });
});

app.get("/authors/:author/books/:id", (req, res) => {
  const { author, id: bookId } = req.params;
  res.json({ author, bookId });
});

app.post("/books", (req, res) => {
  const { title, author }: NewBook = req.body;
  const book: Book = { id: 3, title, author };
  res.status(201).json(book);
});

app.listen(3000, () => console.log("Server on :3000"));
