// Step 17: tuples, destructuring, Map/Set iteration in insertion order.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "../src/parser.js";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const native = it.skipIf(!hasRustc());

const POINT = "interface Point { x: int; y: int; label: string }\n";

describe("destructuring: frontend", () => {
  it("lowers tuple types and array patterns with holes", () => {
    const [d] = parse("const [a, , c]: [int, string, int] = t;").body;
    expect(d).toMatchObject({
      kind: "LetDecl", name: "",
      pattern: { kind: "ArrayPattern", elems: [{ name: "a" }, undefined, { name: "c" }] },
      type: { kind: "TupleType", elems: [{ name: "int" }, { name: "string" }, { name: "int" }] },
    });
  });

  it("lowers object patterns with renamed properties", () => {
    const [d] = parse("const { x, label: name } = p;").body;
    expect(d).toMatchObject({ pattern: { kind: "ObjectPattern", props: [{ key: "x", name: "x" }, { key: "label", name: "name" }] } });
  });

  it("lowers for...of patterns and [...x] as Array.from(x)", () => {
    const [loop, copy] = parse("for (const [k, v] of m) {}\nconst xs = [...s];").body;
    expect(loop).toMatchObject({ kind: "ForOfStmt", pattern: { kind: "ArrayPattern", elems: [{ name: "k" }, { name: "v" }] } });
    expect(copy).toMatchObject({ init: { kind: "CallExpr", callee: { kind: "MemberExpr", object: { name: "Array" }, property: "from" } } });
  });

  // Default values and nested patterns are lowered by destructuring.ts (destructuringPatterns.test.ts).
  it("lowers default values and nested patterns into plain declarations", () => {
    const [first, nested] = parse("const [a = 1] = xs;\nconst [[b]] = ys;").body;
    expect(first).toMatchObject({ kind: "LetDecl", name: "a", init: { kind: "BinaryExpr", op: "??", patternDefault: true,
      left: { kind: "IndexExpr", object: { name: "xs" } }, right: { value: 1 } } });
    expect(nested).toMatchObject({ kind: "LetDecl", pattern: { kind: "ArrayPattern", elems: [{ name: "pair" }] } });
  });

  it.each([
    ["const [a, ...[b]] = xs;", /rest of an array pattern is a plain name/],
    ["let t: [int, string?] = [1];", /optional/],
  ])("rejects %s", (source, error) => {
    expect(() => parse(source)).toThrow(error);
  });
});

describe("tuples: generated Rust", () => {
  it("maps tuple types, literals, indexing and length", () => {
    const out = rust('let t: [int, string] = [1, "a"];\nt[0] = 2;\nconsole.log(t[1], t.length);');
    expect(out).toContain('let mut t: (i32, String) = (1, String::from("a"));');
    expect(out).toContain("t.0 = 2;");
    expect(out).toContain('println!("{} {}", t.1, 2);');
  });

  it("returns a tuple from a function", () => {
    const out = rust("function f(a: int): [int, int] {\n  return [a, a + 1];\n}\nconsole.log(f(1)[1]);");
    expect(out).toContain("fn f(a: i32) -> (i32, i32) {\n    (a, a + 1)\n}");
  });

  it("treats a tuple of Copy values as Copy", () => {
    const out = rust("function sum(p: [int, int]): int {\n  return p[0] + p[1];\n}\nconst p: [int, int] = [1, 2];\nconsole.log(sum(p), sum(p));");
    expect(out).toContain("fn sum(p: (i32, i32)) -> i32");
  });
});

describe("destructuring: generated Rust", () => {
  it("moves out of a value that is no longer used", () => {
    const out = rust('const pair: [int, string] = [7, "seven"];\nconst [n, s] = pair;\nconsole.log(n, s);');
    expect(out).toContain("let (n, s) = pair;");
  });

  it("borrows the non-Copy parts of a value still in use", () => {
    const out = rust('const pair: [int, string] = [7, "seven"];\nconst [n, s] = pair;\nconsole.log(n, s, pair[1]);');
    expect(out).toContain("let (n, ref s) = pair;");
  });

  it("copies each part out when the rest of the block modifies the value", () => {
    const out = rust(POINT + 'let p: Point = { x: 1, y: 2, label: "p" };\nconst { x, label } = p;\np.label = "q";\nconsole.log(x, label, p.label);');
    expect(out).toContain("let x = p.x;\n    let label = p.label.clone();\n    p.label = String::from(\"q\");");
  });

  it("matches a borrowed parameter through the reference", () => {
    const out = rust(POINT + "function show(p: Point): string {\n  const { x, label } = p;\n  return label + x;\n}");
    expect(out).toContain("let &Point { x, ref label, .. } = p;");
  });

  it("renames properties and marks modified bindings mut", () => {
    const out = rust(POINT + 'const p: Point = { x: 1, y: 2, label: "p" };\nlet { x, label: name } = p;\nx += 1;\nconsole.log(x, name);');
    expect(out).toContain("let Point { mut x, label: name, .. } = p;");
  });

  it("destructures this in a method", () => {
    const out = rust("class R {\n  w: int;\n  h: int;\n  constructor(w: int, h: int) {\n    this.w = w;\n    this.h = h;\n  }\n  area(): int {\n    const { w, h } = this;\n    return w * h;\n  }\n}");
    expect(out).toContain("let R { w, h } = *self;");
  });

  it("copies the elements of an array by index", () => {
    const out = rust('const xs = ["a", "b", "c"];\nconst [first, , third] = xs;\nconsole.log(first, third);');
    expect(out).toContain("let first = xs[0].clone();\n    let third = xs[2].clone();");
  });

  it("stores a computed array in a temporary first", () => {
    const out = rust("const xs = [1, 2];\nconst [a, b] = xs.map(x => x * 2);\nconsole.log(a, b);");
    expect(out).toMatch(/let items = xs\.iter\(\)[^\n]*;\n    let a = items\[0\];\n    let b = items\[1\];/);
  });

  it("destructures the elements of a for...of loop", () => {
    const out = rust('const pairs: [string, int][] = [["a", 1]];\nfor (const [k, v] of pairs) console.log(k, v);');
    expect(out).toContain("for &(ref k, v) in pairs.iter() {");
  });
});

describe("Map and Set iteration: generated Rust", () => {
  const MAP = "let m = new Map<string, int>();\nm.set(\"a\", 1);\n";

  it("keeps HashMap when the Map is never iterated", () => {
    const out = rust(MAP + "console.log(m.get(\"a\"));");
    expect(out).toContain("HashMap");
    expect(out).not.toContain("OrderedMap");
  });

  it("uses the insertion-ordered runtime when a Map is iterated", () => {
    const out = rust(MAP + "for (const [k, v] of m) console.log(k, v);");
    expect(out).toContain("let mut m: OrderedMap<String, i32> = OrderedMap::new();");
    expect(out).toContain("for (k, &v) in m.iter() {");
    expect(out).toContain("struct OrderedMap<K, V> {");
    expect(out).not.toContain("struct OrderedSet");
    expect(out).not.toContain("use std::collections");
  });

  it("iterates keys() and values()", () => {
    const out = rust(MAP + "for (const k of m.keys()) console.log(k);\nfor (const v of m.values()) console.log(v);");
    expect(out).toContain("for k in m.keys().map(String::as_str) {");
    expect(out).toContain("for v in m.values().copied() {");
  });

  it("modifies the values in place with values_mut / iter_mut", () => {
    const out = rust("let g = new Map<string, int[]>();\nfor (let xs of g.values()) xs.push(1);\nfor (let [k, xs] of g) xs.push(2);");
    expect(out).toContain("for xs in g.values_mut() {");
    expect(out).toContain("for (k, xs) in g.iter_mut() {");
  });

  it("copies a modified Copy binding", () => {
    const out = rust(MAP + "for (let [k, v] of m) {\n  v += 1;\n  console.log(k, v);\n}");
    expect(out).toContain("for (k, &(mut v)) in m.iter() {");
  });

  it("iterates only the keys when the value is not bound", () => {
    const out = rust("let m = new Map<int, string>();\nfor (const [k] of m) console.log(k);");
    expect(out).toContain("for k in m.keys().copied() {");
  });

  it("iterates a Set", () => {
    const out = rust("let s = new Set<string>();\ns.add(\"a\");\nfor (const x of s) console.log(x);");
    expect(out).toContain("let mut s: OrderedSet<String> = OrderedSet::new();");
    expect(out).toContain("for x in s.iter().map(String::as_str) {");
    expect(out).toContain("struct OrderedSet<T> {");
  });

  it("builds a Map or a Set from initial values", () => {
    const out = rust('let m = new Map([["a", 1], ["b", 2]]);\nlet s = new Set<int>([1, 2]);\nconsole.log(m.size, s.size);');
    expect(out).toContain('let m: HashMap<String, i32> = vec![(String::from("a"), 1), (String::from("b"), 2)].into_iter().collect::<HashMap<_, _>>();');
    expect(out).toContain("let s: HashSet<i32> = vec![1, 2].into_iter().collect::<HashSet<_>>();");
  });

  it("collects a mapped array directly into a Set", () => {
    const out = rust("const xs = [1, 2];\nconst s = new Set<int>(xs.map(x => x % 2));\nconsole.log(s.size);");
    expect(out).toContain(".collect::<HashSet<_>>()");
    expect(out).not.toContain("collect::<Vec<_>>().into_iter()");
  });

  it("copies a borrowed array of initial values element by element", () => {
    const out = rust("function f(xs: int[]): int {\n  const s = new Set<int>(xs);\n  return s.size;\n}");
    expect(out).toContain("xs.iter().copied().into_iter().collect::<HashSet<_>>()");
  });

  it("copies collections with Array.from and spread", () => {
    const out = rust(MAP + "const ks = Array.from(m.keys());\nconst es = Array.from(m.entries());\nlet s = new Set<int>();\nconst xs = [...s];\nconsole.log(ks.length, es.length, xs.length);");
    expect(out).toContain("let ks = m.keys().cloned().collect::<Vec<_>>();");
    expect(out).toContain("let es = m.iter().map(|(k, v)| (k.clone(), *v)).collect::<Vec<_>>();");
    expect(out).toContain("let xs = s.iter().copied().collect::<Vec<_>>();");
  });
});

describe("destructuring and iteration: diagnostics", () => {
  it.each([
    ['const t: [int, string] = [1, "a"];\nconst i = 0;\nconsole.log(t[i]);', /index of a tuple must be an integer constant/],
    ['const t: [int, string] = [1, "a"];\nconsole.log(t[2]);', /index 2 is out of bounds: this tuple has 2 element/],
    ['const t: [int, string] = [1, "a", 3];', /this tuple has 2 element\(s\), 3 given/],
    ["const t: [int, string] = [1, 2];", /element 1 of the tuple: expected String, found i32/],
    ['const t = [1, "a"];', /elements of an array must have the same type/],
    ['const t: [int, string] = [1, "a"];\nconst [a, b, c] = t;', /the pattern expects 3/],
    ["const n = 5;\nconst [a] = n;", /cannot destructure a value of type `i32`/],
    ["interface P { x: int }\nconst p: P = { x: 1 };\nconst { z } = p;", /`P` has no field `z`/],
    ['type U = { kind: "a"; n: int } | { kind: "b" };\nconst u: U = { kind: "b" };\nconst { kind } = u;', /cannot destructure the union `U`/],
    ['const t: [int, string] = [1, "a"];\nconsole.log(t.size);', /a tuple has no property `size`/],
    ["let m = new Map<string, int>();\nfor (const e of m) console.log(1);", /iterate a Map with a \[key, value\] pattern/],
    ["let m = new Map<string, int>();\nconst k = m.keys();", /can only be iterated with for...of or copied with Array.from/],
    ["let m = new Map<string, int>();\nfor (const [k, v] of m) m.delete(k);", /`m` is modified while it is iterated/],
    ["let xs = [1, 2];\nfor (const x of xs) xs.push(x);", /`xs` is modified while it is iterated/],
    ['let m = new Map<string, string>();\nfor (let [k, v] of m) v += "!";', /`v` is modified, but it is read from the Map/],
    ['const pairs: [int, string][] = [[1, "a"]];\nfor (let [n, s] of pairs) s += "!";', /`s` is modified, but it is read from a value that stays in use/],
    ["const g = new Map<string, int[]>();\nfor (let xs of g.values()) xs.push(1);", /constant Map/],
    ["const n = 5;\nconst xs = Array.from(n);", /`Array.from` expects an array, a Set, a Map/],
    ["let m = new Map<string, int>(1);", /initial values of a Map must be an array/],
  ])("rejects %s", (source, error) => {
    expect(() => rust(source)).toThrow(error);
  });

  it("points the modified collection hint to a copy", () => {
    const e = compileError("let m = new Map<string, int>();\nfor (const k of m.keys()) m.delete(k);");
    expect(e.hint).toBe("iterate over a copy: for (const k of Array.from(m.keys()))");
  });
});

describe("destructuring and iteration: native", () => {
  native("runs examples/inventory.ts like Node.js, without warnings", () => {
    const r = compileAndRun(readFileSync("examples/inventory.ts", "utf8"));
    expect(r).toMatchObject({
      stdout: [
        "pen: 1.50", "book: 12.99", "lamp: 24.05", "stock value: 8715",
        "pen x 5", "lamp x 1", "office 2", "home 2",
        "ordered: pen", "ordered: lamp", "2 products sold, first: pen", "",
      ].join("\n"),
      code: 0, warnings: "",
    });
  });

  native("keeps insertion order through updates and deletions", () => {
    const r = compileAndRun(`let m = new Map<string, int>([["zoe", 30], ["adam", 25]]);
m.set("bob", 40);
m.set("zoe", 31);
m.delete("adam");
m.set("adam", 1);
for (const [who, age] of m) console.log(who, age);
let s = new Set<int>([3, 1, 3, 2]);
s.delete(1);
for (let i = 0; i < 40; i++) s.add(i + 10);
for (let i = 0; i < 39; i++) s.delete(i + 10);
for (const n of s) console.log(n);
console.log(m.size, s.size);
`);
    expect(r).toMatchObject({ stdout: "zoe 31\nbob 40\nadam 1\n3\n2\n49\n3 3\n", code: 0, warnings: "" });
  });

  native("destructures borrowed, reused and computed values", () => {
    const r = compileAndRun(`interface Item { name: string; qty: int }
function bump(item: Item): void {
  item.qty += 1;
}
function divmod(a: int, b: int): [int, int] {
  return [(a - a % b) / b, a % b];
}
let it: Item = { name: "pen", qty: 2 };
const { name, qty } = it;
bump(it);
console.log(name, qty, it.qty);
const [q, r] = divmod(17, 5);
console.log(q, r);
const [w1, w2] = ["hello", "world"].map(w => w + "!");
console.log(w1, w2);
let counts = new Map<string, int>();
for (const word of ["b", "a", "b"]) counts.set(word, (counts.get(word) ?? 0) + 1);
for (let [word, c] of counts) {
  c *= 10;
  console.log(word, c);
}
const entries = Array.from(counts.entries());
console.log(entries.length, entries[0][0], entries[0][1]);
`);
    expect(r).toMatchObject({ stdout: "pen 2 3\n3 2\nhello! world!\nb 20\na 10\n2 b 2\n", code: 0, warnings: "" });
  });

  native("panics when an array is too short to destructure", () => {
    const r = compileAndRun("const xs = [1];\nconst [a, b] = xs;\nconsole.log(a, b);");
    expect(r.code).not.toBe(0);
    expect(r.stderr).toContain("index out of bounds");
  });
});
