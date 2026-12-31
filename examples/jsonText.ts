// JSON.stringify: objects, lists and dates as JSON text, compact or indented.

interface Item {
  id: int;
  name: string;
  price: double;
  tags: string[];
  note?: string;
}

const items: Item[] = [
  { id: 1, name: "pen", price: 1.5, tags: ["blue", "thin"] },
  { id: 2, name: "ink \"black\"", price: 20.0, tags: [], note: "50 ml" },
];

// An optional field that is absent is left out; 20.0 is written 20.
console.log(JSON.stringify(items));

// Two spaces for each level.
console.log(JSON.stringify(items[0], null, 2));

// Object literals need no interface.
console.log(JSON.stringify({ count: items.length, names: items.map(i => i.name) }));
console.log(JSON.stringify(items.map(i => ({ id: i.id, cheap: i.price < 10.0 }))));
console.log(JSON.stringify({ at: new Date(0), prices: Object.fromEntries(items.map(i => [i.id, i.price])) }));

// The text can be read again, and used as a key.
const text = JSON.stringify(items[1]);
const back: Item = JSON.parse(text);
console.log(back.name, back.note ?? "none", JSON.stringify(back) === text);

const seen = new Set<string>([JSON.stringify([1, 2])]);
console.log(seen.has(JSON.stringify([1, 2])), seen.has(JSON.stringify([2, 1])));
