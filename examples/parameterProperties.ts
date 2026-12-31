// constructor(private path: string): the parameter declares the field, and gives it its value.

class Store {
  private reads: int = 0;

  constructor(private path: string, readonly size: int = 10) {}

  read(): string {
    this.reads++;
    return `${this.path} (${this.size}), read ${this.reads}`;
  }
}

class Report {
  constructor(private readonly store: Store, private title?: string) {}

  text(): string {
    return `${this.title ?? "untitled"}: ${this.store.read()}`;
  }
}

let report = new Report(new Store("a.txt"), "Sales");
console.log(report.text());
console.log(report.text());
console.log(new Report(new Store("b.txt", 5)).text());

// readonly T[]: the function only reads the list.
function whole(values: readonly double[]): int {
  return values.filter(v => Number.isInteger(v)).length;
}

console.log(whole([1.0, 2.5, 1.0e21, NaN]));
