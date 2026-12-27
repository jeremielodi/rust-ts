// Lazy iterators (P7-7a): one Rust iterator chain, with no array between the stages.
//
// - The iterator helpers of ES2025 (Node.js 22+): values() then map, filter, take, drop, flatMap,
//   and a last call (toArray, reduce, forEach, some, every, find) or a for...of loop.
// - Array chains that end in reduce, find, some, every, forEach, .length or for...of are fused
//   the same way when their map and filter callbacks have no effect.
// Node.js: node --import tsx examples/lazyIterators.ts

interface Order {
  customer: string;
  total: int;
  items: string[];
}

const orders: Order[] = [
  { customer: "ana", total: 120, items: ["pen", "ink"] },
  { customer: "bob", total: 40, items: ["pad"] },
  { customer: "cid", total: 300, items: ["desk", "lamp", "pen"] },
  { customer: "dee", total: 75, items: [] },
];

// The first two large orders: the chain stops once it has them.
const large = orders.values().filter(o => o.total >= 75).map(o => o.customer.toUpperCase()).take(2).toArray();
console.log(large.join(","));

// Every item, in order, after skipping the first order.
const items = orders.values().drop(1).flatMap(o => o.items).toArray();
console.log(items.join(" "));

// Array chains fused into one loop: no intermediate array.
const revenue = orders.filter(o => o.total > 50).map(o => o.total).reduce((sum, t) => sum + t, 0);
console.log(revenue, orders.filter(o => o.items.length > 1).length);
console.log(orders.map(o => o.total * 2).some(t => t > 500), orders.map(o => o.total).every(t => t > 10));

const firstSmall = orders.values().find(o => o.total < 50);
console.log(firstSmall ? firstSmall.customer : "none");

// Indices count the elements that reach the stage.
const ranked = orders.values().filter(o => o.total > 50).map((o, rank) => rank + 1 + ". " + o.customer).toArray();
console.log(ranked.join(" | "));

// The highest total, without an initial value.
console.log(orders.values().map(o => o.total).reduce((a, b) => (a > b ? a : b)));

// A for...of loop over a chain.
for (const name of orders.values().filter(o => o.items.length === 0).map(o => o.customer)) {
  console.log("no items:", name);
}

// Maps and Sets: values() and keys(), in insertion order as in JavaScript.
const stock = new Map<string, int>([["pen", 3], ["ink", 0], ["pad", 12]]);
console.log(stock.keys().filter(k => k.length === 3).toArray().join(","));
console.log(stock.values().reduce((sum, n) => sum + n, 0));
const seen = new Set<string>(["pen", "desk"]);
console.log(seen.values().some(s => s === "desk"));

let count = 0;
[1, 2, 3, 4, 5, 6].values().filter(n => n % 2 === 0).forEach(n => {
  count += n;
});
console.log(count);
