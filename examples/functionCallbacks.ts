// The callbacks given to your own functions may throw: a try around the call catches the error.
// Node.js: node --import tsx examples/functionCallbacks.ts
// Native:  rust-ts run examples/functionCallbacks.ts

interface Line { product: string; quantity: int; price: int; }

// Knows nothing about errors: the ones of `amount` go through it.
function total(lines: Line[], amount: (line: Line) => int): int {
  let sum = 0;
  for (const line of lines) sum += amount(line);
  return sum;
}

function amountOf(line: Line): int {
  if (line.quantity <= 0) throw new RangeError(`${line.product}: quantity ${line.quantity}`);
  return line.quantity * line.price;
}

// Catches the errors of its callback itself.
function attempt(times: int, task: (turn: int) => int): int {
  for (let turn = 1; turn < times; turn += 1) {
    try {
      return task(turn);
    } catch (e) {
      console.log(`turn ${turn}: ${String(e)}`);
    }
  }
  return task(times);
}

class Stock {
  lines: Line[] = [];

  add(line: Line): void {
    this.lines.push(line);
  }

  each(action: (line: Line, index: int) => void): void {
    let index = 0;
    for (const line of this.lines) {
      action(line, index);
      index += 1;
    }
  }
}

let stock = new Stock();
stock.add({ product: "pen", quantity: 3, price: 2 });
stock.add({ product: "book", quantity: 1, price: 12 });

console.log(total(stock.lines, amountOf));
stock.add({ product: "lamp", quantity: 0, price: 30 });

try {
  console.log(total(stock.lines, line => amountOf(line) * 2));
} catch (e) {
  console.log(String(e));
}

try {
  stock.each((line, index) => {
    if (line.quantity === 0) throw new Error(`line ${index} is empty`);
    console.log(index, line.product);
  });
} catch (e) {
  console.log(String(e));
}

const ready = attempt(3, turn => {
  if (turn < 3) throw new Error("not ready");
  return turn * 10;
});
console.log(ready);
