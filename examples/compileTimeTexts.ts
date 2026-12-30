// Texts in @const functions, and constants computed inside a function.

/** @const */
function area(width: int, height: int): int {
  return width * height;
}

/** @const */
function label(size: int): string {
  if (size > 50) return "large";
  return size > 10 ? "medium" : "small";
}

/** @const */
function price(kind: string): int {
  return kind === "large" ? 12 : 5;
}

const HALL = label(area(10, 8));

function rent(days: int): int {
  // rustc computes this price: nothing is left to do when the program runs.
  /** @const */
  const perDay = price(label(area(10, 8)));
  return days * perDay;
}

console.log(HALL);
console.log(rent(10), HALL);
console.log(price("small"));

// The same functions run with values known only at run time.
const sides = [2, 6];
const kind = label(area(sides[1], 4));
console.log(kind, kind.length);
