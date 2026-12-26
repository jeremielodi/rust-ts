// Promise.all in route handlers: a dashboard loads its figures together, as a real Node.js
// backend runs its count and page queries at the same time. The queries are simulated by waits.
// Node.js: node --import tsx examples/http/dashboard.ts
import express from "express";

interface Order {
  id: int;
  total: double;
}

const orders: Order[] = [
  { id: 1, total: 12.5 },
  { id: 2, total: 40 },
  { id: 3, total: 7.25 },
];

/** The number of orders, as a count query. */
async function countOrders(): Promise<int> {
  await new Promise(resolve => setTimeout(resolve, 30));
  return orders.length;
}

/** A page of orders, as a select with a limit. */
async function pageOfOrders(limit: int): Promise<Order[]> {
  await new Promise(resolve => setTimeout(resolve, 10));
  return orders.slice(0, limit);
}

/** The status of an order, as a call to another service. */
async function statusOf(order: Order): Promise<string> {
  await new Promise(resolve => setTimeout(resolve, 5 * order.id));
  return order.total > 10 ? "paid" : "pending";
}

const app = express();

app.get("/dashboard", async (req, res) => {
  const [total, page] = await Promise.all([countOrders(), pageOfOrders(2)]);
  res.json({ total, shown: page.length, first: page[0].id });
});

app.get("/statuses", async (req, res) => {
  const statuses = await Promise.all(orders.map(async (order) => {
    const status = await statusOf(order);
    return `${order.id}:${status}`;
  }));
  res.json(statuses);
});

app.listen(3000, () => console.log("Server on :3000"));
