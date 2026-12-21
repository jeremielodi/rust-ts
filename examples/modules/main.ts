import { add as withShipping } from "./math";
import { total, type Item } from "./invoice";

function main(): void {
  const cart: Item[] = [
    { price: 12, count: 2 },
    { price: 6, count: 1 },
  ];
  const subtotal = total(cart);
  console.log("Subtotal", subtotal);
  console.log("With shipping", withShipping(subtotal, 5));
}
