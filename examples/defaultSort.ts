// sort() and toSorted() without a function: JavaScript sorts the texts of the elements.
//   rust-ts run examples/defaultSort.ts

let tags: string[] = ["rust", "Node", "axum", "Rust", "_draft", "10", "9"];
tags.sort();
console.log(tags.join(" "));

// The keys of a record or of a Map, in order.
const stock = new Map<string, int>([["paper", 3], ["ink", 12], ["glue", 1]]);
console.log([...stock.keys()].sort().join(", "));

// Numbers are sorted as texts too: 10 comes before 9.
const sizes: int[] = [10, 9, 1, -5, 100];
console.log(sizes.toSorted().join(" "));
console.log(sizes.toSorted((a, b) => a - b).join(" "));

const prices: double[] = [2.5, 10.25, 1e21, 0.1];
console.log(prices.toSorted().join(" "));
console.log([true, false, true].sort().join(" "));

// The same words in any order give the same signature.
function signature(word: string): string {
  return word.toLowerCase().split("").sort().join("");
}
console.log(signature("Listen"), signature("Listen") === signature("Silent"));
