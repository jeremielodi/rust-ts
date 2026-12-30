// Functions that keep their own state, and an index that reads the list it writes to.
// Node.js: node --import tsx examples/counters.ts
// Native:  rust-ts run examples/counters.ts

function counter(n: int, step: int): () => int {
  return () => {
    n += step;
    return n;
  };
}

/** Groups the lines in pages of `size` lines, and tells how many pages there are. */
function pager(size: int): (line: string) => string {
  let pages: string[][] = [[]];
  return line => {
    if (pages[pages.length - 1].length === size) pages.push([]);
    pages[pages.length - 1].push(line);
    return `${pages.length}: ${pages[pages.length - 1].join(" ")}`;
  };
}

const next = counter(10, 5), other = counter(0, 1);
console.log(next(), next(), other());

const add = pager(2);
for (const word of ["one", "two", "three"]) console.log(add(word));

let totals: int[] = [0];
for (let i = 1; i <= 6; i++) {
  totals[totals.length - 1] += i;
  if (i % 3 === 0) totals.push(0);
}
totals[totals.length - 1] = totals.length;
console.log(totals.join(" "));

const defaults: string[] = ["utf-8", "gzip"];
const options = () => defaults;
let mine = options().slice();
mine.push("etag");
console.log(options().length, mine.length);
