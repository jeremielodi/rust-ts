// Lent values: an associated type that borrows. `@lends Item` makes Item a generic
// associated type in Rust (`type Item<'a>`): next() gives a reference into the reader,
// valid until the reader moves on, instead of a copy of each row.
// Node.js: node --import tsx --import ./prelude/node.mjs examples/async/run.mjs examples/lending.ts
// Native:  rust-ts run examples/lending.ts

/**
 * @associatedType Item
 * @lends Item
 */
interface Reader<Item> {
  next(): Item | undefined;
}

/**
 * Another way to read: by position, with a shared borrow.
 *
 * @associatedType Entry
 * @lends Entry
 */
interface Shelf<Entry> {
  at(index: int): Entry | undefined;
  first(): Entry;
}

interface Book {
  title: string;
  pages: int;
}

class Rows implements Reader<string[]> {
  private rows: string[][];
  private position: int = 0;

  constructor(rows: string[][]) {
    this.rows = rows;
  }

  next(): string[] | undefined {
    if (this.position >= this.rows.length) return undefined;
    this.position += 1;
    return this.rows[this.position - 1];
  }
}

// An adapter: it lends what its own source lends.
class Skip<R extends Reader<string[]>> implements Reader<string[]> {
  private source: R;
  private left: int;

  constructor(source: R, left: int) {
    this.source = source;
    this.left = left;
  }

  next(): string[] | undefined {
    while (this.left > 0) {
      this.left -= 1;
      this.source.next();
    }
    return this.source.next();
  }
}

class Library implements Shelf<Book> {
  private books: Book[];

  constructor(books: Book[]) {
    this.books = books;
  }

  at(index: int): Book | undefined {
    return index < this.books.length ? this.books[index] : undefined;
  }

  first(): Book {
    return this.books[0];
  }
}

function cells(row: string[]): int {
  return row.length;
}

// Reads every row without copying one.
function widest<R extends Reader<string[]>>(reader: R): int {
  let best = 0;
  let row = reader.next();
  while (row !== undefined) {
    best = Math.max(best, cells(row));
    row = reader.next();
  }
  return best;
}

// The rows that are kept are copied: they outlive the reader's position.
function longRows<R extends Reader<string[]>>(reader: R, size: int): string[][] {
  let kept: string[][] = [];
  while (true) {
    const row = reader.next();
    if (row === undefined) break;
    if (row.length >= size) kept.push(row);
  }
  return kept;
}

function titleAt<S extends Shelf<Book>>(shelf: S, index: int): string {
  const book = shelf.at(index);
  if (book === undefined) return "missing";
  return `${book.title} (${book.pages})`;
}

export function main(): void {
  const table = [["id", "name"], ["1", "Ada", "admin"], ["2", "Grace"]];
  let rows = new Rows(table);
  console.log(widest(rows));
  let all = new Rows(table);
  console.log(longRows(all, 3).map(row => row.join("-")).join(";"));
  let data = new Skip(new Rows(table), 2);
  const row = data.next();
  if (row !== undefined) {
    console.log(row.join(" "));
  }

  const library = new Library([{ title: "Dune", pages: 612 }, { title: "Emma", pages: 474 }]);
  console.log(titleAt(library, 1), titleAt(library, 5));
  const first = library.first();
  console.log(first.title, library.first().pages);
}
