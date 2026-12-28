// Run with node --import tsx examples/generators.ts or rust-ts run examples/generators.ts.
function* odds(limit: int): Generator<int> {
  for (let i = 0; i < limit; i++) {
    if (i % 2 === 0) continue;
    yield i;
  }
}

function* countdown(n: int): IterableIterator<int> {
  while (n > 0) {
    yield n;
    n--;
  }
}

function* labels(names: string[]): Generator<string> {
  for (const name of names) {
    yield "Hello " + name;
  }
}

for (const n of odds(8)) console.log(n);
const values = [...countdown(3)];
console.log(values.join(","));
for (const label of labels(["Ada", "Linus"])) console.log(label);
