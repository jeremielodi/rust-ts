// A small Express server: text, JSON, a route parameter, a JSON body with shared state, and a file.
import { readFile } from "node:fs/promises";
import express, { Request, Response } from "express";

interface Product {
  id: int;
  name: string;
  price: double;
  tags: string[];
}

interface Order {
  product: int;
  count: int;
}

function catalog(count: int): Product[] {
  let list: Product[] = [];
  for (let i = 0; i < count; i++) list.push({ id: i, name: `Product ${i}`, price: (i as double) * 1.25, tags: ["new", "book"] });
  return list;
}

const products: Product[] = catalog(100);
let sold = 0;

const app = express();
app.use(express.json());

app.get("/hello", (req: Request, res: Response) => {
  res.send("Hello, world!");
});

app.get("/products", (req: Request, res: Response) => {
  res.json(products);
});

app.get("/products/:id", (req: Request, res: Response) => {
  const product = products.find(p => `${p.id}` === req.params.id);
  if (!product) {
    res.status(404).json({ error: "Product not found" });
    return;
  }
  res.json(product);
});

app.post("/orders", (req: Request, res: Response) => {
  const order: Order = req.body;
  sold += order.count;
  res.status(201).json({ product: order.product, count: order.count });
});

app.get("/note", async (req: Request, res: Response) => {
  const note = await readFile("bench/http/note.txt", "utf8");
  res.send(note);
});

const port = Number(process.env.PORT) || 3999;
app.listen(port, () => {
  console.log("ready");
});
