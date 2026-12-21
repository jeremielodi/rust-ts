import { add } from "./math";

export interface Item {
  price: int;
  count: int;
}

function lineTotal(item: Item): int {
  return item.price * item.count;
}

export function total(items: Item[]): int {
  let sum = 0;
  for (const item of items) {
    sum = add(sum, lineTotal(item));
  }
  return sum;
}
