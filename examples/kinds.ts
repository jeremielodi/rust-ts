// Kinds: an interface whose methods return a container that each class chooses.
// `Kind` and `Apply` are types of the prelude. In Rust, the container is a generic
// associated type: `trait Family { type F<T>; ... }`.
// Node.js: node --import tsx --import ./prelude/node.mjs examples/async/run.mjs examples/kinds.ts
// Native:  rust-ts run examples/kinds.ts

/** A list of T. */
interface ListOf extends Kind {
  readonly type: this["T"][];
}

/** A T, or nothing. */
interface MaybeOf extends Kind {
  readonly type: this["T"] | undefined;
}

/** What a container can do, for any type of element. */
interface Container<F extends Kind> {
  /** A container of one value. */
  of<T>(value: T): Apply<F, T>;
  map<A, B>(items: Apply<F, A>, change: (item: A) => B): Apply<F, B>;
  count<T>(items: Apply<F, T>): int;
}

class Lists implements Container<ListOf> {
  of<T>(value: T): T[] {
    return [value];
  }

  map<A, B>(items: A[], change: (item: A) => B): B[] {
    return items.map(item => change(item));
  }

  count<T>(items: T[]): int {
    return items.length;
  }
}

class Maybes implements Container<MaybeOf> {
  of<T>(value: T): T | undefined {
    return value;
  }

  map<A, B>(items: A | undefined, change: (item: A) => B): B | undefined {
    if (items === undefined) return undefined;
    return change(items);
  }

  count<T>(items: T | undefined): int {
    return items === undefined ? 0 : 1;
  }
}

// Written once, for every container.
function label<F extends Kind, C extends Container<F>>(container: C, price: int): Apply<F, string> {
  const prices = container.of(price);
  const doubled = container.map(prices, value => value * 2);
  return container.map(doubled, value => `${value} euros`);
}

function size<F extends Kind, C extends Container<F>>(container: C, names: Apply<F, string>): int {
  return container.count(names);
}

export function main(): void {
  const lists = new Lists();
  const maybes = new Maybes();

  const labels = label<ListOf, Lists>(lists, 21);
  console.log(labels.join(", "), size<ListOf, Lists>(lists, labels));

  const one = label<MaybeOf, Maybes>(maybes, 4);
  console.log(one ?? "nothing");

  const lengths = lists.map(["Ada", "Grace"], name => name.length);
  console.log(lengths.join(" "), lists.count(lengths));
}
