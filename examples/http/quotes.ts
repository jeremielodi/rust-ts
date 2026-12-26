// Math in route handlers: totals rounded to the cent, pages and bounded page sizes,
// as in a real Node.js backend.
// Node.js: node --import tsx examples/http/quotes.ts
import express from "express";

interface QuoteRequest {
  prices: double[];
  quantity: double;
  discount: double;
}

interface Listing {
  total: int;
  limit: int;
}

const app = express();
app.use(express.json());

app.post("/quotes", (req, res) => {
  const { prices, quantity, discount }: QuoteRequest = req.body;
  let subtotal = 0.0;
  for (const price of prices) subtotal += Math.round(price * quantity * 100) / 100;
  // The discount stays between 0 and 1.
  const rate = Math.min(Math.max(discount, 0), 1);
  const total = Math.round(subtotal * (1 - rate) * 100) / 100;
  res.json({ subtotal: Math.round(subtotal * 100) / 100, total, cheapest: Math.min(...prices, 1000000), dearest: Math.max(...prices, 0) });
});

app.post("/pages", (req, res) => {
  const { total, limit }: Listing = req.body;
  const size = Math.min(Math.max(limit, 1), 200);
  const pages: int = Math.ceil(total / size);
  res.json({ size, pages, last: Math.max(pages - 1, 0) });
});

app.listen(3000, () => console.log("Server on :3000"));
