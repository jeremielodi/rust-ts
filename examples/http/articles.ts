// Regular expressions in an Express application: route parameters and query strings are
// checked and cleaned with literals, compiled once and shared by every request.
// Node.js: node --import tsx examples/http/articles.ts
import express from "express";

interface Article {
  id: string;
  title: string;
  body: string;
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const articles: Article[] = [
  { id: "6f1c2b9e-0d4a-4c3e-9b1f-2a7d5e8c4b10", title: "Rust & TypeScript: one source", body: "Compile #rust from #typescript." },
  { id: "a3e85c71-77b2-4f0d-8e5a-91c4d2f6b3a8", title: "  Regular   expressions, compiled once ", body: "No #backtracking here." },
];

// "Rust & TypeScript: one source" → "rust-typescript-one-source".
function slugify(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

const app = express();

// GET /articles/:id: 400 when the id is not a UUID.
app.get("/articles/:id", (req, res) => {
  const id = req.params.id;
  if (!ID.test(id)) {
    res.status(400).json({ error: "id is not a UUID" });
    return;
  }
  const article = articles.find(a => a.id === id.toLowerCase());
  if (!article) {
    res.status(404).json({ error: "no article" });
    return;
  }
  res.json({ title: article.title.trim().replace(/\s+/g, " "), slug: slugify(article.title), tags: article.body.match(/#\w+/g) ?? [] });
});

// GET /search?q=...: the words of the query, and its slug.
app.get("/search", (req, res) => {
  const q = ((req.query.q as string | undefined) ?? "").trim();
  const words = q === "" ? [] : q.split(/[\s,;]+/);
  const found = articles.filter(a => words.some(w => a.title.toLowerCase().includes(w.toLowerCase())));
  res.json({ words, slug: slugify(q), count: found.length });
});

app.listen(3000, () => console.log("Server on :3000"));
