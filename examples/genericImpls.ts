// Implementations written once for many types: @blanket with a generic interface and operators,
// operators between two classes, generic methods of abstract classes, and a class over a kind.

interface Source<T> {
  get(): T;
}

interface Pairs<T> {
  pair(): T[];
}

// impl<T, S: Source<T>> Pairs<T> for S
/** @blanket Pairs */
function pair<T, S extends Source<T>>(source: S): T[] {
  return [source.get(), source.get()];
}

class Counter implements Source<int> {
  start: int = 3;
  get(): int {
    return this.start;
  }
}

// ---------- operators between two classes ----------

class Vat {
  cents: int;
  constructor(cents: int) {
    this.cents = cents;
  }
}

interface Priced {
  label(): string;
}

class Price implements Add<Vat, Price>, Priced {
  cents: int;
  constructor(cents: int) {
    this.cents = cents;
  }
  add(vat: Vat): Price {
    return new Price(this.cents + vat.cents);
  }
  label(): string {
    return `${this.cents} cents`;
  }
}

interface Bill {
  bill(vat: Vat): string;
}

// impl<T: Priced> Bill for T where for<'a> &'a T: Add<&'a Vat, Output = T>
/** @blanket Bill */
function bill<T extends Priced & Add<Vat, T>>(price: T, vat: Vat): string {
  return price.add(vat).label();
}

// ---------- generic methods of an abstract class ----------

abstract class Chooser {
  abstract pick<T>(items: T[]): T;
  twice<T>(items: T[]): T[] {
    return [this.pick(items), this.pick(items)];
  }
}

class First extends Chooser {
  pick<T>(items: T[]): T {
    return items[0];
  }
}

class Last extends Chooser {
  pick<T>(items: T[]): T {
    return items[items.length - 1];
  }
}

// ---------- a class over a kind ----------

interface ListOf extends Kind {
  readonly type: this["T"][];
}

interface Container<F extends Kind> {
  of<T>(value: T): Apply<F, T>;
}

class Lists implements Container<ListOf> {
  of<T>(value: T): T[] {
    return [value];
  }
}

// struct Shelf<C: Container> { container: C, kept: C::F<String> }
class Shelf<F extends Kind, C extends Container<F>> {
  private container: C;
  kept: Apply<F, string>;

  constructor(container: C, first: string) {
    this.kept = container.of(first);
    this.container = container;
  }

  put(value: string): void {
    this.kept = this.container.of(value);
  }
}

console.log(pair(new Counter()).join("-"), bill(new Price(100), new Vat(20)));
console.log(new First().twice(["a", "b"]).join(""), new Last().twice([1, 2]).join(""));
let shelf = new Shelf<ListOf, Lists>(new Lists(), "paper");
shelf.put("ink");
console.log(shelf.kept.join());
