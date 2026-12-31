// An arrow function kept in a const may throw: a try around its calls catches the error.
// Node.js: node --import tsx examples/arrowErrors.ts
// Native:  rust-ts run examples/arrowErrors.ts

interface Order { id: int; items: string[]; }

function summary(orders: Order[], limit: int): string {
  let count = 0;

  // Reads the parameter around it, and may throw.
  const check = (order: Order): boolean => {
    if (order.items.length > limit) throw new RangeError(`order ${order.id} has ${order.items.length} items`);
    return order.items.length > 0;
  };

  // Changes a variable around it, and calls the first one.
  const add = (order: Order): void => {
    if (check(order)) count += order.items.length;
  };

  for (const order of orders) add(order);
  return `${orders.filter(check).length} orders, ${count} items`;
}

const orders: Order[] = [
  { id: 1, items: ["pen", "ink"] },
  { id: 2, items: [] },
  { id: 3, items: ["book", "lamp", "desk"] },
];

for (const limit of [5, 2]) {
  try {
    console.log(summary(orders, limit));
  } catch (e) {
    console.log(String(e));
  }
}

const half = (n: int): int => {
  if (n % 2 !== 0) throw new Error(`${n} is odd`);
  return n / 2;
};

try {
  console.log(half(8), [2, 4].map(half).join());
  console.log(half(7));
} catch (e) {
  console.log(String(e));
}
