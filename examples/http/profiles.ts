// Optional chaining in route handlers: a customer that may not exist, an address that may be
// missing, an optional query string, as in a real Node.js backend.
// Node.js: node --import tsx examples/http/profiles.ts
import express from "express";

interface Address {
  city: string;
  country?: string;
}

interface Customer {
  id: int;
  name: string;
  address?: Address;
}

const customers: Customer[] = [
  { id: 1, name: "Ada", address: { city: "Lyon", country: "FR" } },
  { id: 2, name: "Bob", address: { city: "Porto" } },
  { id: 3, name: "Cy" },
];

const app = express();

app.get("/customers/:id", (req, res) => {
  const customer = customers.find(c => `${c.id}` === req.params.id);
  res.json({
    name: customer?.name ?? "unknown",
    city: customer?.address?.city ?? "unknown",
    country: customer?.address?.country ?? "-",
  });
});

app.get("/search", (req, res) => {
  const q = req.query.q as string | undefined;
  const needle = q?.trim().toLowerCase() ?? "";
  const found = customers.filter(c => c.name.toLowerCase().includes(needle));
  res.json({ needle, first: found[0]?.name ?? "none", count: found.length });
});

app.listen(3000, () => console.log("Server on :3000"));
