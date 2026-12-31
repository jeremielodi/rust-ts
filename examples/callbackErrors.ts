// Errors thrown in array callbacks, caught outside: an import that stops at the first bad line.
// Run it with: rust-ts run examples/callbackErrors.ts

interface Sale {
  product: string;
  cents: int;
}

function parseCents(text: string): int {
  let cents: int = 0;
  for (const digit of text.split("")) {
    const value = "0123456789".indexOf(digit);
    if (value < 0) throw new SyntaxError(`"${text}" is not an amount`);
    cents = cents * 10 + value;
  }
  return cents;
}

/** Its errors come from the callback of map, and from the function that it calls. */
function parseSales(lines: string[]): Sale[] {
  return lines.map((line, i) => {
    const parts = line.split("=");
    if (parts.length !== 2) throw new Error(`line ${i + 1}: expected product=cents`);
    const sale: Sale = { product: parts[0], cents: parseCents(parts[1]) };
    return sale;
  });
}

const files: string[][] = [
  ["pen=120", "book=900", "lamp=2500"],
  ["pen=120", "book"],
  ["pen=12O"],
];

for (const lines of files) {
  try {
    const sales = parseSales(lines);
    const total = sales.reduce((sum, sale) => sum + sale.cents, 0);
    console.log(sales.map(sale => sale.product).join(", "), total);
  } catch (e) {
    console.log(String(e));
  }
}

// forEach stops at the error: what was done before it stays.
let stock = 3;
try {
  [1, 1, 5, 1].forEach(count => {
    if (count > stock) throw new RangeError(`${count} asked, ${stock} left`);
    stock -= count;
  });
} catch (e) {
  console.log(String(e));
}
console.log(stock);

// The name of a function works too, and find() reads no further than it needs.
const amounts = ["12", "700", "x"];
try {
  console.log(amounts.find(text => parseCents(text) > 100) ?? "none");
  console.log(amounts.map(parseCents).length);
} catch (e) {
  console.log(String(e));
}
