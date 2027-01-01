// An error that no try catches ends the request, not the server: the client receives the 500 page
// of Express, and the next requests are answered.
// Run it: rust-ts run examples/http/uncaught.ts, then open http://localhost:3000/orders/abc
import express from "express";

interface Order { id: int; total: double }

const app = express();
app.use(express.json());

let visits: string[] = [];

function findOrder(id: string): Order {
  if (id !== "7") throw new Error(`no order ${id}`);
  return { id: 7, total: 12.5 };
}

app.use("/private", (req, res, next) => {
  const key = req.query.key as string | undefined;
  if (key === "bad") throw new Error("unreadable key");
  next();
});

app.get("/orders/:id", (req, res) => {
  visits.push(req.params.id);
  res.json(findOrder(req.params.id));
});

// The list stays usable after an error that happens while a request changes it.
app.get("/visits/:at", (req, res) => {
  visits.push("visit");
  res.send(visits.length + " " + BigInt(req.params.at));
});

app.get("/list", (req, res) => {
  const ids: int[] = JSON.parse((req.query.ids as string | undefined) ?? "[1, 2]");
  res.json(ids);
});

app.get("/link", (req, res) => {
  res.send(new URL((req.query.to as string | undefined) ?? "http://localhost/home").pathname);
});

app.get("/private/page", (req, res) => { res.send("private"); });

app.listen(Number(process.env.PORT ?? "3000"), () => console.log("ready"));
