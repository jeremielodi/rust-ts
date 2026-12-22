// An Express API split like a real backend: a router mounted on /api, handlers
// given by reference (functions and controller methods), typed Request/Response.
// The same file runs on Node.js (node --import tsx examples/http/router.ts)
// and compiles to an Axum server.
import express, { type Request, type Response } from "express";

interface Product {
  id: int;
  name: string;
  price: double;
}

const products: Product[] = [
  { id: 1, name: "Pen", price: 1.5 },
  { id: 2, name: "Notebook", price: 3.25 },
];

// Health check of the server.
function health(req: Request, res: Response): void {
  res.json({ status: "ok", products: products.length });
}

// The products controller: each method handles one route.
class ProductsController {
  // Lists every product.
  async list(req: Request, res: Response): Promise<void> {
    res.json(products);
  }

  async getOne(req: Request, res: Response): Promise<void> {
    const product = products.find(p => `${p.id}` === req.params.id);
    if (!product) {
      res.status(404).json({ message: "Product not found" });
      return;
    }
    res.json(product);
  }

  async create(req: Request, res: Response): Promise<void> {
    const product: Product = req.body;
    products.push(product);
    res.status(201).json(product);
  }

  // A static method works too: ProductsController.count.
  static count(req: Request, res: Response): void {
    res.json({ count: products.length });
  }
}

const productsController = new ProductsController();

// The routes of the API.
const router = express.Router();
router.get("/", health);
router.get("/products", productsController.list);
router.get("/products/count", ProductsController.count);
router.get("/products/:id", productsController.getOne);
router.post("/products", productsController.create);

const app = express();
app.use(express.json());
// Every route of the router starts with /api.
app.use("/api", router);
app.get("/", (req: Request, res: Response) => {
  res.send("see /api");
});

app.listen(3000, () => {
  console.log("Server on :3000");
});
