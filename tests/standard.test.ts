import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const native = it.skipIf(!hasRustc());
const example = readFileSync("examples/standard.ts", "utf8");

it("uses the declared equality instead of deriving it from every field", () => {
  const code = rust(example);
  for (const trait of ["std::fmt::Display", "PartialEq", "Eq", "PartialOrd", "Ord", "std::hash::Hash", "Default"])
    expect(code).toContain("impl " + trait + " for Product");
  expect(code).not.toContain("derive(Debug, Clone, PartialEq)");
  expect(code).toContain("Hash::hash(&self.id, state)");
  expect(code).not.toContain("Hash::hash(&self.label");
});

native("sorts, displays, builds a default and looks up an equivalent key", () => {
  expect(compileAndRun(example)).toMatchObject({
    code: 0, warnings: "", stdout: "1:Book, 2:Pen\n2:Blue pen 12\n0:Unknown\n",
  });
});

native("compareTo alone defines equality and ordering, including Set membership", () => {
  const r = compileAndRun(`
    class Rank {
      id: int;
      constructor(id = 1) { this.id = id; }
      compareTo(other: Rank): int { return this.id - other.id; }
      toString(): string { return "#" + this.id; }
    }
    const a = new Rank();
    const b = new Rank(2);
    const same = new Rank(1);
    const xs = [a, b];
    console.log(a === same, a < b, xs.includes(same), a.toString());
    const seen = new Set([a, b, same]);
    console.log(seen.size, seen.has(new Rank(2)));
    for (const v of seen) console.log(v);
  `);
  expect(r.rust).toContain("Self::new(None)");
  expect(r.stdout).toBe("true true true #1\n2 true\n#1\n#2\n");
});

native("accepts a custom hash for computed equality", () => {
  const r = compileAndRun(`
    class Bucket {
      value: int;
      constructor(value: int) { this.value = value; }
      equals(other: Bucket): boolean { return this.value % 10 === other.value % 10; }
      hashCode(): int { return this.value % 10; }
    }
    let set = new Set<Bucket>();
    set.add(new Bucket(2));
    set.add(new Bucket(12));
    console.log(set.size, set.has(new Bucket(22)));
  `);
  expect(r.stdout).toBe("1 true\n");
});

native("formats generics, strings and template interpolations", () => {
  const r = compileAndRun(`
    class Label<T> {
      value: T;
      constructor(value: T) { this.value = value; }
      toString(): string { return "item=" + this.value; }
    }
    const label = new Label(42);
    console.log(\`[\${label}]\`, label.toString().toUpperCase());
  `);
  expect(r.stdout).toBe("[item=42] ITEM=42\n");
});

it.each([
  ["class A { toString(): int { return 2; } }", /signature for toString/],
  ["class A { equals(other: int): boolean { return true; } }", /signature for equals/],
  ["class A { compareTo(other: A): boolean { return true; } }", /signature for compareTo/],
  ["class A { static default(): int { return 0; } }", /signature for default/],
  ["class A { i = 1; toString(): string { this.i++; return 'a'; } }", /borrow/],
  ["class A { equals(other: A): boolean { return true; } } let s = new Set<A>();", /consistent hash/],
  ["class A { compareTo(other: A): int { return 0; } } const xs = [new A()]; xs.sort();", /constant/],
])("diagnoses %s", (source, error) => {
  expect(() => rust(source)).toThrow(error);
});
