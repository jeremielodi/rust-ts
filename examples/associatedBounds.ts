// Bounds with type arguments. Item is an associated type of Source, so
// `S extends Source<int>` becomes `S: Source<Item = i32>` in Rust, while
// Repository keeps a positional argument: `R: Repository<Book>`.

/** @associatedType Item */
interface Source<Item> {
  read(): Item;
}

interface Book {
  title: string;
}

interface Repository<T> {
  find(id: int): T | undefined;
}

class Counter implements Source<int> {
  private count: int = 0;

  read(): int {
    this.count += 1;
    return this.count;
  }
}

// A generic class fixes its associated type from its own parameter.
class Repeat<T> implements Source<T> {
  item: T;

  constructor(item: T) {
    this.item = item;
  }

  read(): T {
    return this.item;
  }
}

class Shelf implements Repository<Book> {
  find(id: int): Book | undefined {
    if (id !== 1) return undefined;
    const book: Book = { title: "Dune" };
    return book;
  }
}

// The value is generic, not boxed: each call uses the implementation of its argument.
function total<S extends Source<int>>(source: S, times: int): int {
  let sum = 0;
  for (let i = 0; i < times; i++) sum += source.read();
  return sum;
}

// T comes from the implementation of the argument: Counter gives int.
function first<T, S extends Source<T>>(source: S): T {
  return source.read();
}

function titleOf<R extends Repository<Book>>(repo: R, id: int): string {
  const book = repo.find(id);
  return book ? book.title : "missing";
}

class Meter<S extends Source<int>> {
  source: S;

  constructor(source: S) {
    this.source = source;
  }

  twice(): int {
    return total(this.source, 2);
  }
}

let counter = new Counter();
console.log(total(counter, 3));
console.log(first(counter));
let word = new Repeat<string>("echo");
console.log(first(word));
let meter = new Meter(new Counter());
console.log(meter.twice(), meter.twice());
let shelf = new Shelf();
console.log(titleOf(shelf, 1), titleOf(shelf, 2));
