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

function readTwice(source: Source<int>): int {
  return source.read() + source.read();
}

let counter = new Counter();
console.log(readTwice(counter));
