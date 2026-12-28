// Patterns over unions, enums and optional fields, with ranges, alternatives and tests.
// Node.js: node --import tsx --import ./prelude/node.mjs examples/async/run.mjs examples/unionPatterns.ts
// Native:  rust-ts run examples/unionPatterns.ts

enum Level {
  Info,
  Warning,
  Error,
}

type Event =
  | { kind: "key"; code: int; shift: boolean }
  | { kind: "click"; x: int; y: int }
  | { kind: "text"; value: string }
  | { kind: "close" };

interface Entry {
  level: Level;
  message: string;
  line?: int;
}

const ESCAPE = 27;
const DIGIT_START = 48;
const DIGIT_END = DIGIT_START + 9;

function describe(event: Event): string {
  return match(event, [
    like({ kind: "key", code: ESCAPE }, () => "escape"),
    like({ kind: "key", code: range(DIGIT_START, DIGIT_END) }, ({ code }) => `digit ${code - DIGIT_START}`),
    like({ kind: "key", shift: true }, ({ code }) => `shift + ${code}`),
    like({ kind: "key" }, ({ code }) => `key ${code}`),
    like({ kind: "click" }, when(({ x, y }) => x === y, ({ x }) => `diagonal ${x}`)),
    like({ kind: "click" }, ({ x, y }) => `click ${x},${y}`),
    like({ kind: "text", value: oneOf(["yes", "no"]) }, ({ value }) => `answer ${value}`),
    like({ kind: "text" }, ({ value }) => `${value.length} letters`),
    like({ kind: "close" }, () => "bye"),
  ]);
}

function report(entry: Entry): string {
  return match(entry, [
    like({ level: Level.Error, line: undefined }, ({ message }) => `error: ${message}`),
    like({ level: Level.Error }, ({ message, line }) => `error at ${line ?? 0}: ${message}`),
    like({ level: oneOf([Level.Info, Level.Warning]), line: 1 }, ({ message }) => `first line: ${message}`),
    otherwise(({ message }) => message),
  ]);
}

type Notice =
  | { kind: "mail"; id: int; text: string }
  | { kind: "sms"; text: string; id: int }
  | { kind: "ping"; id: int };

function summary(n: Notice): string {
  return match(n, [
    like({ id: 0 }, () => "draft"),
    like({ kind: oneOf(["mail", "sms"]) }, ({ text }) => text),
    like({}, ({ id }) => "ping " + id),
  ]);
}

function classify(n: int): int {
  return match(n, [
    range(0, 9, when(x => x % 2 === 0, x => x * 10)),
    oneOf([3, 5], when(x => x === 3, () => 30)),
    otherwise(when(x => x < 0, x => -x)),
    otherwise(x => x),
  ]);
}

export function main(): void {
  console.log(summary({ kind: "mail", id: 0, text: "pending" }));
  console.log(summary({ kind: "sms", id: 1, text: "hello" }), summary({ kind: "ping", id: 2 }));
  for (const n of [2, 3, 5, -7, 10]) console.log(classify(n));
  const events: Event[] = [
    { kind: "key", code: 27, shift: false },
    { kind: "key", code: 50, shift: true },
    { kind: "key", code: 65, shift: true },
    { kind: "key", code: 65, shift: false },
    { kind: "click", x: 4, y: 4 },
    { kind: "click", x: 4, y: 5 },
    { kind: "text", value: "yes" },
    { kind: "text", value: "maybe" },
    { kind: "close" },
  ];
  for (const event of events) console.log(describe(event));

  console.log(report({ level: Level.Error, message: "no file" }));
  console.log(report({ level: Level.Error, message: "bad token", line: 12 }));
  console.log(report({ level: Level.Warning, message: "unused", line: 1 }));
  console.log(report({ level: Level.Info, message: "done", line: 9 }));
}
