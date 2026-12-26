// Async methods: a catalog whose methods await each other, as the models and services of
// a Node.js backend await their queries.
// Node.js: node examples/async/run.mjs examples/async/library.ts
// Native:  rust-ts run examples/async/library.ts

interface Book {
  title: string;
  author: string;
  year: int;
}

/** Stands for a query: the methods wait for it as they would wait for a database. */
async function query(): Promise<void> {}

class Catalog {
  private books: Book[] = [];
  private lookups = 0;

  async add(title: string, author: string, year: int): Promise<void> {
    await query();
    this.books.push({ title, author, year });
  }

  async byAuthor(author: string): Promise<Book[]> {
    await query();
    this.lookups += 1;
    return this.books.filter(b => b.author === author);
  }

  async count(): Promise<int> {
    await query();
    return this.books.length;
  }

  // An async method awaits the others through `this`.
  async summary(author: string): Promise<string> {
    const total = await this.count();
    const found = await this.byAuthor(author);
    return `${found.length} of ${total} books by ${author}, ${this.lookups} lookups`;
  }

  /** A static async method: the catalog, once its first books are added. */
  static async seeded(): Promise<Catalog> {
    let catalog = new Catalog();
    await catalog.add("Dune", "Frank Herbert", 1965);
    await catalog.add("Neuromancer", "William Gibson", 1984);
    await catalog.add("Children of Dune", "Frank Herbert", 1976);
    return catalog;
  }
}

export async function main(): Promise<void> {
  let catalog = await Catalog.seeded();
  await catalog.add("Count Zero", "William Gibson", 1986);
  console.log(await catalog.summary("Frank Herbert"));
  const books = await catalog.byAuthor("William Gibson");
  for (const book of books) {
    console.log(`${book.title} (${book.year})`);
  }
  console.log(await catalog.summary("William Gibson"));
}
