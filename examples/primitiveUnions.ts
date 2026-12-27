// Unions of primitive types and const enums.
// Node.js:  node --import tsx examples/primitiveUnions.ts
// Native:   rust-ts run examples/primitiveUnions.ts
// `type Id = string | int` becomes `enum Id { String(String), Number(i32) }`, and `typeof id`
// tells the variants apart, as in TypeScript.

/** A key given by name or by number. */
type Key = string | int;

/** Access modes; a const enum is a plain Rust enum. */
const enum Mode {
  Read = 1,
  Write = 2,
}

function label(key: Key): string {
  if (typeof key === "string") return key.toUpperCase();
  return `#${key}`;
}

/** The length of a name, or twice a number: each branch holds its variant. */
function weight(key: Key): int {
  if (typeof key === "number") {
    return key * 2;
  } else {
    return key.length;
  }
}

function allowed(mode: Mode): boolean {
  return mode === Mode.Read;
}

const keys: Key[] = ["alpha", 3, "be"];
for (const key of keys) console.log(label(key), weight(key), typeof key === "string");

let current: Key = 7;
console.log(current, `${current}`, keys.join(","));
current = "seven";
console.log(current, label(current));
console.log(allowed(Mode.Read), allowed(Mode.Write), Mode.Write);
