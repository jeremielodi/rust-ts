// The array methods that give a new array, the loops over indices, and the positions in a text.
// Node.js: node --import tsx --import ./prelude/node.mjs examples/async/run.mjs examples/copiedArrays.ts
// Native:  rust-ts run examples/copiedArrays.ts

interface Task {
  title: string;
  minutes: int;
  tags: string[];
}

const tasks: Task[] = [
  { title: "Write", minutes: 30, tags: ["work", "text"] },
  { title: "Run", minutes: 45, tags: ["sport"] },
  { title: "Read", minutes: 30, tags: ["text"] },
];

// The array stays as it is: toSorted, toSpliced and with give a new one.
const byTime = tasks.toSorted((a, b) => b.minutes - a.minutes);
for (const [i, task] of byTime.entries()) console.log(`${i + 1}. ${task.title}`);
console.log(tasks.flatMap(task => task.tags).join(" "));
console.log(tasks.findLast(task => task.minutes === 30)?.title ?? "none");

const minutes = tasks.map(task => task.minutes);
console.log(minutes.with(-1, 5).join(), minutes.toSpliced(0, 1, 10, 20).join(), minutes.join());
console.log([[1, 2], [3]].flat().reduceRight((total, n) => total * 10 + n, 0));

/** Moves each letter of a text by some positions, as Caesar did. */
function shift(text: string, by: int): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz";
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i) - "a".charCodeAt(0);
    out += code < 0 || code > 25 ? text.charAt(i) : alphabet.charAt((code + by) % 26);
  }
  return out;
}
console.log(shift("hello, world", 3));

const path = "src/main/app.ts";
const slash = path.indexOf("/", path.indexOf("/") + 1);
console.log(path.substring(slash + 1), path.startsWith("main", 4));
console.log(path.replaceAll("/", (found, at) => `${found}${at}${found}`));

let smallest = Infinity;
for (const n of [2.5, 1.5, 3.0]) if (n < smallest) smallest = n;
console.log(smallest, Number.isNaN(NaN));
