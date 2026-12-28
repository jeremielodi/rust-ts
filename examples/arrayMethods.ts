// The array and string methods that search, read from the end and change an array in place.
// Node.js: node --import tsx --import ./prelude/node.mjs examples/async/run.mjs examples/arrayMethods.ts
// Native:  rust-ts run examples/arrayMethods.ts

/** The jobs in the order they came. */
class Queue {
  private jobs: string[] = [];

  add(job: string): void {
    if (this.jobs.indexOf(job) === -1) this.jobs.push(job);
  }

  urgent(job: string): void {
    this.jobs.unshift(job);
  }

  next(): string | undefined {
    return this.jobs.shift();
  }

  remove(job: string): boolean {
    const index = this.jobs.indexOf(job);
    if (index < 0) return false;
    this.jobs.splice(index, 1);
    return true;
  }

  keep(count: int): void {
    if (count < this.jobs.length) this.jobs.length = count;
  }

  text(): string {
    return this.jobs.join(" ");
  }
}

/** Prime numbers below `limit`. */
function primes(limit: int): int[] {
  let composite = new Array<boolean>(limit).fill(false);
  let found: int[] = [];
  for (let n = 2; n < limit; n++) {
    if (composite[n]) continue;
    found.push(n);
    for (let k = n * n; k < limit; k += n) composite[k] = true;
  }
  return found;
}

export function main(): void {
  let queue = new Queue();
  for (const job of ["build", "test", "build", "deploy", "clean"]) queue.add(job);
  queue.urgent("fix");
  console.log(queue.text());
  console.log(queue.next() ?? "none", queue.remove("deploy"), queue.remove("deploy"));
  queue.keep(2);
  console.log(queue.text());

  const small = primes(30);
  console.log(small.join(" "), small.indexOf(13), small.lastIndexOf(4), small.at(-1) ?? 0);
  let largest = small.slice(-3);
  largest.reverse();
  console.log(largest.join(" "));

  const path = "src/codegen/expr.ts";
  console.log(path.indexOf("/"), path.slice(path.lastIndexOf("/") + 1), path.slice(path.lastIndexOf(".")));
}
