// Math: rounding, bounds and totals, as a Node.js backend computes them.
// Node.js: node --import tsx examples/math.ts
// Native:  rust-ts run examples/math.ts

interface Line {
  price: double;
  quantity: double;
}

/** The amount of a line, rounded to the cent. */
function amount(line: Line): double {
  return Math.round(line.price * line.quantity * 100) / 100;
}

/** The number of pages for `total` rows, `limit` per page. */
function pages(total: int, limit: int): int {
  return Math.ceil(total / limit);
}

/** A page size from the request: at least 1, at most 200. */
function pageSize(requested: int): int {
  return Math.min(Math.max(requested, 1), 200);
}

const lines: Line[] = [
  { price: 19.99, quantity: 3 },
  { price: 4.5, quantity: 0.333 },
  { price: 120, quantity: 1.5 },
];
const amounts = lines.map(amount);
console.log(amounts.join(" "));

let total = 0.0;
for (const a of amounts) total += a;
console.log(Math.round(total * 100) / 100);

console.log(pages(41, 20), pages(40, 20), pages(0, 20));
console.log(pageSize(0), pageSize(50), pageSize(5000));

// The cheapest and the dearest line; an empty list gives -Infinity / Infinity in JavaScript.
const prices = lines.map(l => l.price);
console.log(Math.min(...prices), Math.max(...prices), Math.max(...prices, 500));

// Integers: the largest quantity, and the largest with a floor of 10.
const counts: int[] = [3, 7, 2];
console.log(Math.max(...counts), Math.max(...counts, 10), Math.min(...counts));

// Halves are rounded up, as in JavaScript: -2.5 → -2.
console.log(Math.round(2.5), Math.round(-2.5), Math.round(0.49999999999999994), Math.floor(-2.5), Math.ceil(-2.5), Math.trunc(-2.7));

// A double result becomes an int where an int is expected.
const rounded: int = Math.round(19.6);
const days: int = Math.floor(200000000 / 86400000);
console.log(rounded, days);

const delta: double = -3.75;
const steps: int = -4;
console.log(Math.abs(delta), Math.abs(steps), Math.sign(delta), Math.sign(steps), Math.sign(0));
console.log(Math.sqrt(16), Math.pow(2, 10), Math.pow(1.5, 2), Math.hypot(3, 4));
console.log(Math.round(Math.PI * 1000) / 1000, Math.round(Math.log(Math.E)));

// A three-digit reference: always between 000 and 999.
const reference = Math.floor(Math.random() * 1000);
console.log(reference >= 0 && reference < 1000);
