// Operator bounds on classes, interfaces and generators, and `Index` as a bound (P8-3 follow-ups).
// Node.js:  node --import tsx --import ./prelude/node.mjs examples/operatorClasses.ts
// Native:   rust-ts run examples/operatorClasses.ts

class Money implements Add<Money, Money> {
  cents: int;
  constructor(cents: int) {
    this.cents = cents;
  }
  add(o: Money): Money {
    return new Money(this.cents + o.cents);
  }
}

// The clause is written on each impl block: `where for<'a> &'a T: std::ops::Add<&'a T, Output = T>`.
class Ledger<T extends Add<T, T>> {
  private total: T;
  entries: int = 0;

  constructor(zero: T) {
    this.total = zero;
  }

  record(amount: T): void {
    this.total = this.total.add(amount);
    this.entries++;
  }

  balance(): T {
    return this.total;
  }
}

// A generator with an operator bound.
function* running<T extends Add<T, T>>(xs: T[], zero: T): Generator<T> {
  let sum = zero;
  for (const x of xs) {
    sum = sum.add(x);
    yield sum;
  }
}

// A generic method of an interface.
interface Reducer {
  name(): string;
  reduce<T extends Add<T, T>>(xs: T[], zero: T): T;
}

class Once implements Reducer {
  name(): string {
    return "once";
  }
  reduce<T extends Add<T, T>>(xs: T[], zero: T): T {
    let sum = zero;
    for (const x of xs) sum = sum.add(x);
    return sum;
  }
}

class Doubled implements Reducer {
  name(): string {
    return "doubled";
  }
  reduce<T extends Add<T, T>>(xs: T[], zero: T): T {
    let sum = zero;
    for (const x of xs) sum = sum.add(x).add(x);
    return sum;
  }
}

class Row implements Index<int, int> {
  cells: int[];
  constructor(cells: int[]) {
    this.cells = cells;
  }
  get(i: int): int {
    return this.cells[i];
  }
  set(i: int, value: int): void {
    this.cells[i] = value;
  }
}

class Settings implements Index<string, string> {
  private values: Map<string, string> = new Map([["host", "localhost"], ["port", "8080"]]);
  get(key: string): string {
    return this.values.get(key)!;
  }
}

// `t.get(i)` is `t[i]`: Index reads, IndexMut also writes.
function swap<T extends IndexMut<int, int>>(t: T, a: int, b: int): void {
  const x = t.get(a);
  t.set(a, t.get(b));
  t.set(b, x);
}

function address<T extends Index<string, string>>(t: T): string {
  return `${t.get("host")}:${t.get("port")}`;
}

const amounts = [new Money(150), new Money(250), new Money(100)];
let ledger = new Ledger<Money>(new Money(0));
for (const m of amounts) ledger.record(m);
console.log(ledger.entries, ledger.balance().cents);

for (const m of running(amounts, new Money(0))) console.log(m.cents);

const reducers: Reducer[] = [new Once(), new Doubled()];
for (const r of reducers) console.log(r.name(), r.reduce(amounts, new Money(0)).cents);

let row = new Row([1, 2, 3]);
swap(row, 0, 2);
console.log(row.get(0), row.get(1), row.get(2));
console.log(address(new Settings()));
