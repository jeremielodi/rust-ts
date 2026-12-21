class Product {
  id: int;
  label: string;

  constructor(id: int, label: string) {
    this.id = id;
    this.label = label;
  }

  static default(): Product {
    return new Product(0, "Unknown");
  }

  toString(): string {
    return `${this.id}:${this.label}`;
  }

  equals(other: Product): boolean {
    return this.id === other.id;
  }

  compareTo(other: Product): int {
    return this.id < other.id ? -1 : this.id > other.id ? 1 : 0;
  }
}

function main(): void {
  const pen = new Product(2, "Pen");
  const book = new Product(1, "Book");
  let products = [pen, book];
  products.sort();
  console.log(products.join(", "));

  let stock = new Map<Product, int>();
  stock.set(pen, 12);
  const renamed = new Product(2, "Blue pen");
  console.log(renamed, stock.get(renamed) ?? 0);
  console.log(Product.default());
}
