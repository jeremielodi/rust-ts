// The routes of the API, mounted on /api by server.ts.
import express from "express";
import products, { ProductsController } from "./controllers/products";
import { health } from "./controllers/health";

const router = express.Router();
router.get("/", health);
router.get("/products", products.list);
router.get("/products/count", ProductsController.count);
router.get("/products/:id", products.getOne);
router.post("/products", products.create);
// A route written in place.
router.get("/version", (req, res) => {
  res.json({ version: 1 });
});

export default router;
