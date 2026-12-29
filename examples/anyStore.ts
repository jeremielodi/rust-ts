// Any class behind an interface that has a generic method. Rust has no `dyn Store` for it:
// the values become an enum of the classes of the program, `enum AnyStore { Memory(..), Fixed(..) }`,
// and a borrowed parameter becomes `&impl Store`.
// Node.js: node --import tsx --import ./prelude/node.mjs examples/async/run.mjs examples/anyStore.ts
// Native:  rust-ts run examples/anyStore.ts

/** A store of texts, read as any type. */
interface Store {
  name(): string;
  read<T>(key: string, parse: (text: string) => T): T;
  write(key: string, value: string): void;
}

class Memory implements Store {
  items: Map<string, string> = new Map<string, string>();

  name(): string {
    return "memory";
  }

  read<T>(key: string, parse: (text: string) => T): T {
    return parse(this.items.get(key) ?? "");
  }

  write(key: string, value: string): void {
    this.items.set(key, value);
  }
}

/** Remembers the last value only, whatever its key. */
class Latest implements Store {
  key: string = "";
  value: string = "";

  name(): string {
    return "latest";
  }

  read<T>(key: string, parse: (text: string) => T): T {
    return parse(key === this.key ? this.value : "");
  }

  write(key: string, value: string): void {
    this.key = key;
    this.value = value;
  }
}

/** A field can hold any store. */
class Counter {
  store: Store;

  constructor(store: Store) {
    this.store = store;
  }

  add(word: string): int {
    const total = this.store.read(word, text => text.length) + 1;
    this.store.write(word, "x".repeat(total));
    return total;
  }
}

function open(kind: string): Store {
  if (kind === "memory") return new Memory();
  return new Latest();
}

// Borrowed: `store: &impl Store`, for a class as for a value of any class.
function describe(store: Store): string {
  const size = store.read("b", text => text.length);
  const upper = store.read("a", text => text.toUpperCase());
  return `${store.name()}: ${size} [${upper}]`;
}

let stores: Store[] = [open("memory"), open("latest")];
for (let store of stores) {
  store.write("a", "one");
  store.write("b", "three");
}
for (const store of stores) console.log(describe(store));
console.log(describe(new Memory()));

for (const kind of ["memory", "latest"]) {
  let counter = new Counter(open(kind));
  counter.add("x");
  counter.add("y");
  console.log(kind, counter.add("x"));
}
