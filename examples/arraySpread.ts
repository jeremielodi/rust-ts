// Array spread and rest: lists built from other lists, as a Node.js backend writes them.
// Node.js: node --import tsx examples/arraySpread.ts
// Native:  rust-ts run examples/arraySpread.ts

interface Line {
  sku: string;
  quantity: int;
}

/** The columns of an export: the fixed ones, then those that the caller asks for. */
function columns(extra: string[]): string[] {
  const fixed: string[] = ["sku", "quantity"];
  return [...fixed, ...extra, "total"];
}

/** A total over any number of amounts: total(1, 2) or total(...amounts). */
function total(...amounts: int[]): int {
  let sum = 0;
  for (const amount of amounts) sum += amount;
  return sum;
}

/** A label with a prefix and any number of parts. */
function label(prefix: string, ...parts: string[]): string {
  return prefix + ": " + parts.join(" / ");
}

const head = columns(["supplier", "city"]);
console.log(head.join(","));

// The first line is the header, the others are the data.
const [header, ...rows] = ["sku,quantity", "A-1,3", "B-2,5"];
console.log(header, rows.length, rows.join(" | "));

// A shorter list gives an empty rest.
const [only, ...none] = ["alone"];
console.log(only, none.length);

const draft: Line[] = [{ sku: "A-1", quantity: 3 }];
const received: Line[] = [{ sku: "B-2", quantity: 5 }, { sku: "C-3", quantity: 1 }];
// Both lists stay in use: one copy of each.
const merged = [...draft, ...received];
console.log(merged.length, draft.length, received.length);

let order: Line[] = [];
order.push(...draft);
order.push({ sku: "D-4", quantity: 2 }, { sku: "E-5", quantity: 4 });
console.log(order.map(l => l.sku).join(","));

const quantities = order.map(l => l.quantity);
console.log(total(...quantities), total(1, 2, 3), total());
console.log(label("order", ...order.map(l => l.sku)), label("empty"));

// concat: a new list, the others unchanged.
const ids: int[] = [1, 2];
const more = ids.concat([3], ids);
console.log(more.join(","), ids.length);

// The elements of a Set, then a value.
let cities = new Set<string>();
cities.add("Lyon");
cities.add("Paris");
cities.add("Lyon");
const stops = [
  // The depot first.
  "Depot",
  ...cities,
  "Depot", // and back
];
console.log(stops.join(" > "));
