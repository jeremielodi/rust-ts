import { add } from "./math";
import { total, type Item } from "./invoice";

test("addition", () => assert(add(2, 3) === 5));

test("invoice with several items", () => {
  const cart: Item[] = [
    { price: 12, count: 2 },
    { price: 6, count: 1 },
  ];
  const amount = total(cart);
  assert(amount === 30, `Unexpected amount: ${amount}`);
});

test("empty cart", () => {
  const cart: Item[] = [];
  assert(total(cart) === 0);
});
