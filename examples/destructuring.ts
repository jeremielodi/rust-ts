// Destructuring with default values, nested patterns and destructured parameters,
// as a Node.js backend writes them.
// Node.js: node --import tsx examples/destructuring.ts
// Native:  rust-ts run examples/destructuring.ts

interface Options {
  page?: int;
  size?: int;
  sort?: string;
}

interface Order {
  id: int;
  customer: Customer;
  lines: [string, int][];
}

interface Customer {
  name: string;
  city: string;
}

/** The defaults apply to the options that are missing. */
function describe(options: Options): string {
  const { page = 1, size = 20, sort = "name" } = options;
  return `page ${page}, ${size} per page, by ${sort}`;
}

// A destructured parameter: the fields it needs, by name.
function label({ id, customer }: Order): string {
  return `#${id} for ${customer.name}`;
}

function city(order: Order): string {
  // A nested pattern reads the field of a field.
  const { customer: { city } } = order;
  return city;
}

const orders: Order[] = [
  { id: 1, customer: { name: "Atlas", city: "Lyon" }, lines: [["paper", 3], ["ink", 1]] },
  { id: 2, customer: { name: "Borea", city: "Nice" }, lines: [["pens", 12]] },
];

console.log(describe({}));
console.log(describe({ page: 3, sort: "date" }));
console.log(orders.map(label).join("; "));
console.log(city(orders[1]));

// Callbacks destructure their parameter too.
const names = orders.map(({ customer }) => customer.name);
console.log(names.join(", "));
const first = orders[0];
const large = first.lines.filter(([item, quantity]) => quantity > 2).map(([item]) => item);
console.log(large.join(", "));

for (const { id, lines } of orders) {
  const [[item, quantity], second = ["none", 0]] = lines;
  console.log(id, item, quantity, second[0]);
}

const scores: int[] = [7];
const [best = 0, next = 0] = scores;
console.log(best, next);
