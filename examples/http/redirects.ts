// Sending the browser to another address: res.redirect and res.location.
// Run:     rust-ts run examples/http/redirects.ts
// Node.js: node --import tsx examples/http/redirects.ts
import express, { type Request, type Response, type NextFunction } from "express";

interface Order {
  id: int;
  product: string;
}

const orders: Order[] = [{ id: 1, product: "Notebook" }];

const app = express();
app.use(express.json());

// Without a session, the page is the login page (302).
function signedIn(req: Request, res: Response, next: NextFunction): void {
  if (!req.get("X-Session")) {
    res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);
    return;
  }
  next();
}

app.get("/login", (req, res) => {
  res.send("Login page");
});

app.get("/orders", signedIn, (req, res) => {
  res.json(orders);
});

// An address that changed for good: 301, and the search engines follow.
app.get("/commandes/:id", (req, res) => {
  res.redirect(301, `/orders/${req.params.id}`);
});

// A new order: 201, with its address.
app.post("/orders", (req, res) => {
  const order: Order = req.body;
  orders.push(order);
  res.status(201).location(`/orders/${order.id}`).json(order);
});

app.listen(3000, () => {
  console.log("Server on http://localhost:3000");
});
