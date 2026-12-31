// for...in, computed keys, and the exchange of two values.

function counts(words: string[]): Record<string, int> {
  let found: Record<string, int> = {};
  for (const word of words) found[word] = (found[word] ?? 0) + 1;
  return found;
}

const fruits = counts(["fig", "kiwi", "fig"]);

// The keys, in the order of JavaScript.
for (const name in fruits) console.log(name, fruits[name] ?? 0);

// A key that is known when the program runs, next to those of another record.
const extra = "plum";
const stock: Record<string, int> = { ...fruits, [extra]: 4, [`${extra}s`]: 5 };
console.log(JSON.stringify(stock));

// The two values are read before the first one is written.
let low = 8;
let high = 3;
if (low > high) [low, high] = [high, low];
console.log(low, high);

function reversed(items: string[]): string {
  let out = [...items];
  for (let i = 0; i < Math.trunc(out.length / 2); i++) {
    const j = out.length - 1 - i;
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out.join("");
}

console.log(reversed(["a", "b", "c"]));
