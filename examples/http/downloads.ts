// Files that the browser saves: res.type, res.attachment and res.download.
// Run:     rust-ts run examples/http/downloads.ts   (from the root of the project)
// Node.js: node --import tsx examples/http/downloads.ts
import express from "express";

interface Sale {
  product: string;
  amount: double;
}

const sales: Sale[] = [
  { product: "Notebook", amount: 14 },
  { product: "Pen", amount: 12.5 },
];

const app = express();

// GET /sales.csv: a file made by the program.
app.get("/sales.csv", (req, res) => {
  const lines = sales.map(s => `${s.product};${s.amount}`);
  res.attachment("sales.csv").send(["product;amount", ...lines].join("\n"));
});

// GET /reports/Été 2027: the name comes from the request. Accents are kept.
app.get("/reports/:name", (req, res) => {
  const name = req.params.name;
  res.attachment(`${name}.txt`);
  res.send(`Report: ${name}`);
});

// GET /letters: a file of the disk, saved under another name. A missing file gives a 404.
app.get("/letters", (req, res) => {
  res.download("examples/http/public/letters.txt", "my letters.txt");
});

// GET /page: only the type of the reply.
app.get("/page", (req, res) => {
  res.type("html").send("<h1>Sales</h1>");
});

app.listen(3000, () => {
  console.log("Server on http://localhost:3000");
});
