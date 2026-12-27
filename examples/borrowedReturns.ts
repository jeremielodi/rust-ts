// Borrowed returns: a function that returns a part of its argument returns a reference into it,
// with the lifetime inferred, and a record built by one factory keeps a borrowed field.
// Node.js: node --import tsx --import ./prelude/node.mjs examples/async/run.mjs examples/borrowedReturns.ts
// Native:  rust-ts run examples/borrowedReturns.ts
interface Parser { input: string; }

function parser(input: string): Parser {
  return { input };
}

function readInput(parser: Parser): string {
  return parser.input;
}

function tail(items: int[], start: int): int[] {
  return items.subarray(start);
}

function prefix(text: string, end: int): string {
  return text.slice(0, end);
}

export function main(): void {
  const numbers = [10, 20, 30];
  const rest = tail(numbers, 1);
  const text = "A🌍B";
  const part = prefix(text, 3);
  const parsed = parser(part);
  const input = readInput(parsed);
  console.log(input, rest.join());
}
