// Array spread in route handlers: lists built from fixed values and from the request,
// as in a real Node.js backend.
// Node.js: node --import tsx examples/http/tags.ts
import express from "express";

interface Tagged {
  id: int;
  tags: string[];
}

interface NewTags {
  tags: string[];
}

const app = express();
app.use(express.json());

/** The tags that every item has, before its own ones. */
function withDefaults(own: string[]): string[] {
  const defaults: string[] = ["new", "visible"];
  return [...defaults, ...own];
}

/** The number of non-empty values: count("a", "") or count(...values). */
function count(...values: string[]): int {
  return values.filter(v => v.length > 0).length;
}

app.get("/tags", (req, res) => {
  res.json(withDefaults(["sale"]));
});

app.get("/tags/:first/:second", (req, res) => {
  const { first, second } = req.params;
  const tags = [first, ...withDefaults([second])];
  res.json({ tags, filled: count(first, second) });
});

app.post("/items", (req, res) => {
  const { tags }: NewTags = req.body;
  let all: string[] = [];
  all.push(...tags);
  all.push("api", "v1");
  const item: Tagged = { id: 1, tags: all };
  const [main = "none", ...others] = item.tags;
  res.status(201).json({ ...item, main, others: others.length, filled: count(...item.tags) });
});

app.listen(3000, () => console.log("Server on :3000"));
