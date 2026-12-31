// Values as conditions, as in JavaScript: "", 0 and NaN are false.
//   rust-ts run examples/plainConditions.ts

interface Order {
  customer: string;
  lines: string[];
  discount: double;
}

function describe(order: Order): string {
  if (!order.customer.trim()) return "no customer";
  if (!order.lines.length) return `${order.customer}: empty`;
  const price = order.discount ? `${order.discount * 100}% off` : "full price";
  return `${order.customer}: ${order.lines.length} lines, ${price}`;
}

console.log(describe({ customer: "  ", lines: ["ink"], discount: 0 }));
console.log(describe({ customer: "Ada", lines: [], discount: 0 }));
console.log(describe({ customer: "Ada", lines: ["ink", "paper"], discount: 0.25 }));

// A loop that stops at 0, and one that empties a list.
let left: int = 3;
while (left) {
  console.log("left", left);
  left--;
}
let queue: string[] = ["a", "b"];
while (queue.length) {
  console.log("next", queue.shift() ?? "");
}

// !!x and Boolean(x) give a boolean; filter(Boolean) drops the empty values.
const name: string = "Grace";
const ready = !!name && Boolean(queue.length === 0);
console.log(ready, Boolean(""), !left);
console.log("a,,b,".split(",").filter(Boolean).join("|"), [0, 1, 2, 0].filter(n => !n).length);
