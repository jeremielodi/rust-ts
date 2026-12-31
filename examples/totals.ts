// Totals with reduce, and numbers written in another base.
//   rust-ts run examples/totals.ts

interface Line {
  label: string;
  price: double;
  count: int;
}

const lines: Line[] = [
  { label: "paper", price: 4.25, count: 3 },
  { label: "ink", price: 19.9, count: 1 },
  { label: "stapler", price: 7.5, count: 2 },
];

// 0 takes the type that the callback gives back: a double here, an int below.
const total = lines.reduce((sum, line) => sum + line.price * (line.count as double), 0);
const items = lines.reduce((sum, line) => sum + line.count, 0);
const highest = lines.reduce((max, line) => Math.max(max, line.price), 0);
console.log(total.toFixed(2), items, highest);
console.log(lines.map(line => `${line.label}: ${line.price.toFixed(2)}`).join(", "));

// A color: two hexadecimal digits for each part.
function hex(red: int, green: int, blue: int): string {
  return "#" + [red, green, blue].map(part => part.toString(16).padStart(2, "0")).join("");
}
console.log(hex(255, 128, 0));
console.log((10).toString(2), (-255).toString(16), (0.1).toString(3), (123456789).toString(36));

// A base out of range is a RangeError.
function inBase(n: int, base: int): string {
  try {
    return n.toString(base);
  } catch (e) {
    return (e as Error).message;
  }
}
console.log(inBase(42, 7), inBase(42, 1));
