// Values of a generic interface with a generic method. Rust has no `dyn Repo<int>`:
// each instance becomes its own enum, `AnyRepoUser` for Repo<User> and `AnyRepoI32` for Repo<int>.
// Node.js: node --import tsx --import ./prelude/node.mjs examples/anyRepo.ts
// Native:  rust-ts run examples/anyRepo.ts

interface Repo<T> {
  add(item: T): void;
  size(): int;
  each<R>(show: (item: T) => R): R[];
}

interface User {
  name: string;
  age: int;
}

/** Keeps every item: a generic class, stored as `Repo<User>` or as `Repo<int>`. */
class Memory<T> implements Repo<T> {
  private items: T[] = [];

  add(item: T): void {
    this.items.push(item);
  }

  size(): int {
    return this.items.length;
  }

  each<R>(show: (item: T) => R): R[] {
    return this.items.map(show);
  }
}

/** Keeps the adults only. */
class Adults implements Repo<User> {
  private users: User[] = [];

  add(item: User): void {
    if (item.age >= 18) this.users.push(item);
  }

  size(): int {
    return this.users.length;
  }

  each<R>(show: (item: User) => R): R[] {
    return this.users.map(show);
  }
}

/** Keeps the sum of the numbers. */
class Total implements Repo<int> {
  private sum: int = 0;

  add(item: int): void {
    this.sum += item;
  }

  size(): int {
    return 1;
  }

  each<R>(show: (item: int) => R): R[] {
    return [show(this.sum)];
  }
}

class Directory {
  private repo: Repo<User>;

  constructor(repo: Repo<User>) {
    this.repo = repo;
  }

  register(name: string, age: int): void {
    this.repo.add({ name, age });
  }

  names(): string {
    return this.repo.each(user => user.name).join(", ");
  }
}

function open(strict: boolean): Repo<User> {
  return strict ? new Adults() : new Memory<User>();
}

/** Only read: any class works, without an enum. */
function count<T>(repo: Repo<T>): string {
  return `${repo.size()} item(s)`;
}

for (const strict of [true, false]) {
  let directory = new Directory(open(strict));
  directory.register("Ann", 31);
  directory.register("Tom", 12);
  console.log(directory.names());
}

let numbers: Repo<int>[] = [new Memory<int>(), new Total()];
for (let repo of numbers) {
  repo.add(4);
  repo.add(38);
  console.log(count(repo), repo.each(n => n * 2).join(" "));
}

// A repository of repositories.
let nested: Repo<Repo<int>> = new Memory<Repo<int>>();
nested.add(new Total());
console.log(count(nested), nested.each(repo => repo.size()).join(" "));
