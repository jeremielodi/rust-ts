// Tuples, destructuring and Map/Set iteration. A tuple type `[int, string]` becomes the
// Rust tuple `(i32, String)`, `[a, b]` and `{ x, y }` patterns become Rust patterns, and
// Map and Set keep the JavaScript insertion order when they are iterated.

interface Product {
  name: string;
  price: int; // in cents
  stock: int;
}

/** Splits cents into whole units and the rest. */
function split(cents: int): [int, int] {
  const rest = cents % 100;
  return [(cents - rest) / 100, rest];
}

function label(product: Product): string {
  const { name, price } = product;
  const [units, rest] = split(price);
  let pad = "";
  if (rest < 10) pad = "0";
  return `${name}: ${units}.${pad}${rest}`;
}

const products: Product[] = [
  { name: "pen", price: 150, stock: 10 },
  { name: "book", price: 1299, stock: 0 },
  { name: "lamp", price: 2405, stock: 3 },
];
for (const product of products) console.log(label(product));

// Total value of the stock, reading two fields of each element.
let value = 0;
for (const { price, stock } of products) value += price * stock;
console.log("stock value:", value);

// Orders as (product, quantity) pairs.
const orders: [string, int][] = [["pen", 2], ["lamp", 1], ["pen", 3]];
let sold = new Map<string, int>();
for (const [name, quantity] of orders) sold.set(name, (sold.get(name) ?? 0) + quantity);
// Printed in the order the products were first sold, as in JavaScript.
for (const [name, quantity] of sold) console.log(name, "x", quantity);

let categories = new Map<string, string[]>([
  ["office", ["pen"]],
  ["home", ["lamp"]],
]);
for (let names of categories.values()) names.push("book");
for (const [category, names] of categories) console.log(category, names.length);

// The distinct products ordered, then a copy of them as an array.
const distinct = new Set<string>(orders.map(order => order[0]));
for (const name of distinct) console.log("ordered:", name);
const names = Array.from(sold.keys());
console.log(names.length, "products sold, first:", names[0]);
