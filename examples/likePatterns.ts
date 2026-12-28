// Patterns over lists, tuples and objects. `like` says what must match, and the parameter of the
// arm names the parts. The compiler checks that every value has an arm.
// Node.js: node --import tsx --import ./prelude/node.mjs examples/async/run.mjs examples/likePatterns.ts
// Native:  rust-ts run examples/likePatterns.ts

interface Point {
  x: int;
  y: int;
}

interface Order {
  id: int;
  status: string;
  items: string[];
}

function place(point: Point): string {
  return match(point, [
    like({ x: 0, y: 0 }, () => "origin"),
    like({ x: 0 }, ({ y }) => `on the y axis at ${y}`),
    like({ y: 0 }, ({ x }) => `on the x axis at ${x}`),
    otherwise(({ x, y }) => `at ${x}, ${y}`),
  ]);
}

function total(prices: int[]): int {
  return match(prices, [
    like([], () => 0),
    like([_, rest], ([first, ...others]) => first + total(others)),
  ]);
}

function command(words: string[]): string {
  return match(words, [
    like(["add", _, _], ([, name, price]) => `${name} costs ${price}`),
    like(["remove", _], ([, name]) => `without ${name}`),
    like(["quit", rest], () => "bye"),
    like([], () => "nothing to do"),
    otherwise(all => `unknown: ${all.join(" ")}`),
  ]);
}

// No array is created: Rust matches the two remainders.
function fizz(n: int): string {
  return match([n % 3, n % 5], [
    like([0, 0], () => "FizzBuzz"),
    like([0, _], () => "Fizz"),
    like([_, 0], () => "Buzz"),
    otherwise(() => `${n}`),
  ]);
}

function contents(items: string[]): string {
  return match(items, [
    like([], () => "nothing to send"),
    like([_], ([item]) => `one ${item} to send`),
    otherwise(all => `${all.length} items to send`),
  ]);
}

function summary(order: Order): string {
  return match(order, [
    like({ status: "paid" }, ({ id, items }) => `order ${id}: ${contents(items)}`),
    like({ id: 0 }, () => "draft"),
    otherwise(({ status }) => status),
  ]);
}

function ends(xs: int[]): int {
  return match(xs, [
    like([_, rest, 9], ([first]) => first),
    like([rest, 8, 0], () => 80),
    otherwise(() => -1),
  ]);
}

function firstRow(grid: int[][]): int {
  return match(grid, [
    like([], () => -1),
    like([[], rest], () => 0),
    like([[_, rest], rest], ([[x, ...tail]]) => x + tail.length),
  ]);
}

export function main(): void {
  console.log(firstRow([]), firstRow([[]]), firstRow([[7, 8, 9], [1]]));
  console.log(ends([]), ends([9]), ends([4, 9]), ends([4, 7, 9]), ends([8, 9, 0]), ends([7, 8, 0]));
  console.log(place({ x: 0, y: 0 }), place({ x: 0, y: 4 }), place({ x: 3, y: 0 }), place({ x: 1, y: 2 }));
  console.log(total([]), total([4, 5, 6]));
  console.log(command(["add", "tea", "3"]), command(["remove", "tea"]), command(["quit", "now", "please"]));
  console.log(command([]), command(["add", "tea"]));
  let line = "";
  for (let n = 1; n <= 15; n++) line += fizz(n) + " ";
  console.log(line.trim());
  console.log(summary({ id: 1, status: "paid", items: ["book"] }));
  console.log(summary({ id: 2, status: "paid", items: ["pen", "ink"] }), summary({ id: 3, status: "open", items: [] }));
  const pair: [int, string] = [1, "one"];
  console.log(match(pair, [like([0, _], () => "zero"), otherwise(([, name]) => name)]));
}
