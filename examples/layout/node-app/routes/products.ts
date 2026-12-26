// The routes of /api/products.
import { Router, type Request, type Response } from "express";
import { products, stockValue } from "../models/products";

const router = Router();

router.get("/", (req: Request, res: Response) => {
  res.json(products.filter(p => p.stock > 0));
});

router.get("/:id", (req: Request, res: Response) => {
  const product = products.find(p => `${p.id}` === req.params.id);
  if (!product) {
    res.status(404).json({ message: "Product not found" });
    return;
  }
  res.json({ ...product, value: stockValue(product) });
});

export default router;
