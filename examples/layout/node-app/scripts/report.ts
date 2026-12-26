// A second program of the folder: the value of the stock, product by product.
// Node.js: node --import tsx examples/layout/node-app/scripts/report.ts
import { products, stockValue } from "../models/products";

let total = 0.0;
for (const product of products) {
  const value = stockValue(product);
  total += value;
  console.log(`${product.name}: ${value}`);
}
console.log(`Total: ${Math.round(total * 100) / 100}`);
