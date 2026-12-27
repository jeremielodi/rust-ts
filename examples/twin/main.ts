// A module written twice: stats.ts for Node.js, stats.rs for the native program.
// Node.js: node --import tsx examples/twin/main.ts
// Native:  rust-ts run examples/twin/main.ts
import { Order } from "./models";
import { applyDiscount, checksum, label, largest, median } from "./stats";

const payload: byte[] = [114, 117, 115, 116, 45, 116, 115];
console.log(`checksum: ${checksum(payload)}`);

let orders: Order[] = [
  { id: 1, customer: "ada", total: 120 },
  { id: 2, customer: "bob", total: 80 },
  { id: 3, customer: "eve", total: 200 },
  { id: 4, customer: "bob", total: 50 },
];
applyDiscount(orders, 0.25);
for (const order of orders) console.log(`#${order.id} ${label(order.customer)}: ${order.total}`);

const best = largest(orders);
if (best !== undefined) console.log(`largest: #${best.id} ${label(best.customer)}`);

// median takes the array: rust-ts gives it a copy, since totals is read again below.
let totals: double[] = orders.map(o => o.total);
console.log(`median: ${median(totals)}`);
console.log(`orders: ${totals.length}`);
