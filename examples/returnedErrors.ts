// A function returned by another one may throw: a try around its calls catches the error.
// Node.js: node --import tsx examples/returnedErrors.ts
// Native:  rust-ts run examples/returnedErrors.ts

// Builds a check: the limits are chosen once, the values come later.
function between(min: int, max: int): (value: int) => int {
  return value => {
    if (value < min || value > max) throw new RangeError(`${value} is not between ${min} and ${max}`);
    return value;
  };
}

function parse(text: string): int {
  const value = Number(text);
  if (Number.isNaN(value)) throw new TypeError(`"${text}" is not a number`);
  return Math.trunc(value);
}

// Joins two functions: the errors of both go through it.
function then(first: (text: string) => int, second: (value: int) => int): (text: string) => int {
  return text => second(first(text));
}

// The function returned keeps its own count.
function limited(times: int): () => int {
  let used = 0;
  return () => {
    if (used === times) throw new Error(`already called ${times} times`);
    used += 1;
    return used;
  };
}

const port = then(parse, between(1, 65535));

for (const text of ["8080", "0", "web"]) {
  try {
    console.log(port(text));
  } catch (e) {
    console.log(String(e));
  }
}

const next = limited(2);
try {
  for (let i = 0; i < 3; i += 1) console.log("call", next());
} catch (e) {
  console.log(String(e));
}

try {
  const percent = between(0, 100);
  console.log([10, 50].map(percent).join());
  console.log([10, 150].map(percent).join());
} catch (e) {
  console.log(String(e));
}
