import type { Request, Response } from "express";

interface Product {
  id: int;
  name: string;
  price: double;
}

// The products, shared by the handlers of this module.
const products: Product[] = [
  { id: 1, name: "Pen", price: 1.5 },
  { id: 2, name: "Notebook", price: 3.25 },
];

// The products controller: each method handles one route.
export class ProductsController {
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

  static count(req: Request, res: Response): void {
    res.json({ count: products.length });
  }
}

export default new ProductsController();
