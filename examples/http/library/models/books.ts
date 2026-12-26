// The model of the books: one instance for the whole application, as a Node.js backend
// exports it (module.exports = new BookModel()).
import { settings } from "../config";

export interface Book {
  id: int;
  title: string;
  year: int;
}

class BookModel {
  private books: Book[] = [
    { id: 1, title: "Dune", year: 1965 },
    { id: 2, title: "Neuromancer", year: 1984 },
    { id: 3, title: "Hyperion", year: 1989 },
  ];

  async page(): Promise<Book[]> {
    return this.books.slice(0, settings.pageSize);
  }

  async findById(id: string): Promise<Book[]> {
    return this.books.filter(b => `${b.id}` === id);
  }

  async count(): Promise<int> {
    return this.books.length;
  }
}

export default new BookModel();
