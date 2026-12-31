// Errors of methods and constructors in a catch: a stock that refuses some orders.
// Run it with: rust-ts run examples/methodErrors.ts

interface Payment {
  pay(cents: int): string;
}

/** Pays from a balance, which can be too low. */
class Wallet implements Payment {
  private cents: int;

  constructor(cents: int) {
    if (cents < 0) throw new RangeError(`a wallet cannot hold ${cents} cents`);
    this.cents = cents;
  }

  pay(cents: int): string {
    if (cents > this.cents) throw new Error(`${cents - this.cents} cents missing`);
    this.cents -= cents;
    return `paid, ${this.cents} left`;
  }
}

/** Never fails, but is used through the same interface. */
class Invoice implements Payment {
  private total: int = 0;

  pay(cents: int): string {
    this.total += cents;
    return `invoiced, ${this.total} due`;
  }
}

class Stock {
  private items: Map<string, int> = new Map();

  static of(names: string[]): Stock {
    if (names.length === 0) throw new TypeError("an empty stock");
    let stock = new Stock();
    for (const name of names) stock.items.set(name, 2);
    return stock;
  }

  /** Takes one item: its error goes through order() to the catch. */
  private take(name: string): int {
    const left = this.items.get(name);
    if (left === undefined) throw new TypeError(`unknown item ${name}`);
    if (left === 0) throw new RangeError(`no ${name} left`);
    this.items.set(name, left - 1);
    return left - 1;
  }

  order(name: string, payment: Payment): string {
    const left = this.take(name);
    return `${name}: ${payment.pay(150)} (${left} in stock)`;
  }
}

let stock = Stock.of(["pen", "book"]);
let wallet = new Wallet(400);
let invoice = new Invoice();

for (const name of ["pen", "lamp", "pen", "pen", "book"]) {
  try {
    console.log(stock.order(name, wallet));
  } catch (e) {
    if (e instanceof RangeError) console.log("sold out:", e.message);
    else console.log(String(e));
  }
}
console.log(stock.order("book", invoice));

for (const cents of [100, -5]) {
  try {
    console.log(new Wallet(cents).pay(50));
  } catch (e) {
    console.log(String(e));
  }
}

try {
  Stock.of([]);
} catch (e) {
  console.log(String(e));
} finally {
  console.log("closed");
}
