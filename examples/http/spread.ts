// Object spread in JSON replies: a record with extra fields, and error replies whose details
// are only sent when they exist, as in a real Node.js backend.
// Node.js: node --import tsx examples/http/spread.ts
import express from "express";

interface Item {
  id: int;
  name: string;
  price: int;
}

/** An item as the API sends it: with its price including tax. */
interface ItemView {
  id: int;
  name: string;
  price: int;
  total: int;
}

const items: Item[] = [
  { id: 1, name: "Paper", price: 10 },
  { id: 2, name: "Ink", price: 25 },
];

const app = express();

app.get("/items/:id", (req, res) => {
  const found = items.filter(i => `${i.id}` === req.params.id);
  if (found.length === 0) {
    const hint = req.query.hint as string | undefined;
    // The hint is only sent when the query string gives one.
    res.status(404).json({ success: false, code: "NOT_FOUND", ...(hint !== undefined && { hint }) });
    return;
  }
  const item = found[0];
  const view: ItemView = { ...item, total: item.price + item.price / 5 };
  res.json({ success: true, ...view });
});

app.get("/items/:id/renamed", (req, res) => {
  const found = items.filter(i => `${i.id}` === req.params.id);
  const verbose = req.query.verbose === "1";
  if (found.length === 0) {
    res.status(404).json({ success: false });
    return;
  }
  // `name` keeps its place, with the new value.
  res.json({ ...found[0], name: "Renamed", ...(verbose ? { source: "catalog" } : { short: true }) });
});

app.listen(3000, () => console.log("Server on :3000"));
