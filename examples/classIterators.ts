// Class iterators (P8-4a): the iterator protocol of TypeScript becomes impl Iterator in Rust.
// Node.js:  node --import tsx examples/classIterators.ts
// Native:   rust-ts run examples/classIterators.ts

/** The numbers from start down to 1. */
class Countdown implements IterableIterator<int> {
  n: int;
  constructor(start: int) {
    this.n = start;
  }
  next(): IteratorResult<int> {
    if (this.n === 0) return { value: undefined, done: true };
    this.n--;
    return { value: this.n + 1, done: false };
  }
  [Symbol.iterator]() {
    return this;
  }
}

/** The words of a list with their positions, as [position, word] pairs. */
class Numbered implements IterableIterator<[int, string]> {
  words: string[];
  i: int;
  constructor(words: string[]) {
    this.words = words;
    this.i = 0;
  }
  next(): IteratorResult<[int, string]> {
    if (this.i >= this.words.length) return { value: undefined, done: true };
    const word = this.words[this.i];
    this.i++;
    return { value: [this.i, word], done: false };
  }
  [Symbol.iterator]() {
    return this;
  }
}

/** Adds the next `count` values of an iterator: the loop leaves the rest for later. */
function sumNext(values: Countdown, count: int): int {
  let total = 0;
  for (const v of values) {
    total += v;
    count--;
    if (count === 0) break;
  }
  return total;
}

for (const i of new Countdown(3)) console.log("countdown", i);

const words = ["alpha", "beta", "gamma"];
for (const [position, word] of new Numbered(words)) console.log(position, word);

let rest = new Countdown(6);
console.log(sumNext(rest, 2), [...rest].join(","), [...rest].length);
console.log(Array.from(new Numbered(words)).length, words.join(" "));
