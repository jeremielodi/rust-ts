// Generic functions over an associated type, `S::Item` in Rust. `Source<unknown>` leaves the type
// of the items to each source, and `ReturnType<S["read"]>` names it.
// Node.js: node --import tsx --import ./prelude/node.mjs examples/async/run.mjs examples/projections.ts
// Native:  rust-ts run examples/projections.ts

/** @associatedType Item */
interface Source<Item> {
  read(): Item;
}

class Counter implements Source<int> {
  private count: int = 0;

  read(): int {
    this.count += 1;
    return this.count;
  }
}

class Letters implements Source<string> {
  private text: string = "";

  read(): string {
    this.text += "a";
    return this.text;
  }
}

/** The next `count` items, of the type that the source gives. */
function take<S extends Source<unknown>>(source: S, count: int): ReturnType<S["read"]>[] {
  let items: ReturnType<S["read"]>[] = [];
  for (let i = 0; i < count; i++) items.push(source.read() as ReturnType<S["read"]>);
  return items;
}

/** Keeps the items it has read. The copy of an item adds `where S::Item: Clone`. */
class Recorder<S extends Source<unknown>> {
  private source: S;
  private items: ReturnType<S["read"]>[] = [];

  constructor(source: S) {
    this.source = source;
  }

  next(): ReturnType<S["read"]> {
    const item = this.source.read() as ReturnType<S["read"]>;
    this.items.push(item);
    return item;
  }

  size(): int {
    return this.items.length;
  }
}

export function main(): void {
  let counter = new Counter();
  let letters = new Letters();
  console.log(take(counter, 3).join(" "), take(letters, 3).join(" "));

  let recorder = new Recorder<Counter>(new Counter());
  console.log(recorder.next() + recorder.next(), recorder.size());
}
