// A model as a Node.js backend writes it: a class whose instance the module exports.
import { settings } from "../config";

export interface Book {
  title: string;
  year: int;
}

/** The years before this one are classics. */
const classicBefore = 1980;

class BookModel {
  private books: Book[] = [
    { title: "Dune", year: 1965 },
    { title: "Neuromancer", year: 1984 },
    { title: "Hyperion", year: 1989 },
  ];

  async firstPage(): Promise<Book[]> {
    return this.books.slice(0, settings.pageSize);
  }

  async classics(): Promise<Book[]> {
    return this.books.filter(b => b.year < classicBefore);
  }

  label(): string {
    return `${settings.name}: ${this.books.length} books`;
  }
}

console.log("books: loaded");

export default new BookModel();
