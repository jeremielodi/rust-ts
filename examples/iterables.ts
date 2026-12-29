// Collections, generators and next() by hand (P8-4 follow-ups).
// Node.js:  node --import tsx examples/iterables.ts
// Native:   rust-ts run examples/iterables.ts

/** A collection: a loop reads its field in place, without a copy. */
class Playlist implements Iterable<string> {
  private songs: string[] = [];
  add(song: string): void {
    this.songs.push(song);
  }
  [Symbol.iterator]() {
    return this.songs[Symbol.iterator]();
  }
  /** A generator method works on a copy of the object. */
  *numbered(): Generator<string> {
    for (let i = 0; i < this.songs.length; i++) yield `${i + 1}. ${this.songs[i]}`;
  }
}

function* range(from: int, to: int): Generator<int> {
  for (let i = from; i < to; i++) yield i;
}

/** The nodes of a complete binary tree, from left to right. */
function* walk(low: int, high: int): Generator<int> {
  if (low >= high) return;
  const middle = Math.floor((low + high) / 2);
  yield* walk(low, middle);
  yield middle;
  yield* walk(middle + 1, high);
}

function* every<T>(xs: T[], step: int): Generator<T> {
  for (let i = 0; i < xs.length; i += step) yield xs[i];
}

let list = new Playlist();
list.add("Blue in Green");
list.add("So What");
for (const song of list) console.log(song);
console.log([...list.numbered()].join(" / "));

console.log([...walk(0, 7)].join(" "));
console.log([...every(["a", "b", "c", "d", "e"], 2)].join(""));

// next() by hand
const numbers = range(1, 5);
let step = numbers.next();
while (!step.done) {
  console.log("value", step.value);
  step = numbers.next();
}

// Leaving a loop early ends the generator, as in JavaScript.
const left = range(0, 10);
for (const n of left) {
  if (n === 2) break;
}
console.log(left.next().done);
