// Several resources, asynchronous disposal and compound operators (P8-2 and P8-3 follow-ups).
// Node.js:  node --import tsx --import ./prelude/node.mjs examples/async/run.mjs examples/resources.ts
// Native:   rust-ts run examples/resources.ts

class Guard {
  name: string;
  constructor(name: string) {
    this.name = name;
  }
  [Symbol.dispose](): void {
    console.log("close", this.name);
  }
}

class Connection {
  name: string;
  constructor(name: string) {
    this.name = name;
  }
  async [Symbol.asyncDispose](): Promise<void> {
    await new Promise(resolve => setTimeout(resolve, 5));
    console.log("disconnected", this.name);
  }
}

class Money implements AddAssign<Money> {
  cents: int;
  constructor(cents: int) {
    this.cents = cents;
  }
  addAssign(rhs: Money): void {
    this.cents += rhs.cents;
  }
}

/** Settings read by name: `settings["port"]` in Rust. */
class Settings implements Index<string, int> {
  values: Map<string, int> = new Map();
  get(key: string): int {
    return this.values.get(key)!;
  }
}

function* guards(): Generator<Guard> {
  yield new Guard("first");
  yield new Guard("second");
}

/** The connections are closed on every path, the last one first. */
async function transfer(early: boolean): Promise<int> {
  await using source = new Connection("source");
  await using target = new Connection("target");
  console.log("from", source.name, "to", target.name);
  if (early) return 0;
  return 1;
}

export async function main(): Promise<void> {
  {
    using a = new Guard("a"), b = new Guard("b");
    console.log("open", a.name, b.name);
  }
  for (using g of guards()) console.log("in", g.name);
  // A resource held by a constant is released by drop.
  const early = new Guard("early");
  drop(early);

  console.log(await transfer(true), await transfer(false));

  let total = new Money(100);
  const price = new Money(250);
  total.addAssign(price);
  total.addAssign(price);
  console.log(total.cents);

  let settings = new Settings();
  settings.values.set("port", 8080);
  console.log(settings.get("port") + 1);

  let list: int[] = [];
  const length = list.push(3, 4);
  for (let i = 0, n = list.length; i < n; i++) console.log(i, list[i], length);
  const pairs: string[][] = [["a", "b"], ["c", "d"]];
  for (const [left, right] of pairs) console.log(left + right);
}
