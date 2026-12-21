// Step 12: Map<K, V> → HashMap and Set<T> → HashSet.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "../src/parser.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const native = it.skipIf(!hasRustc());

/** `rust-ts run` on an example: stdout and exit code. */
function runExample(file: string): { code: number; out: string } {
  const out = execFileSync(process.execPath, ["--import", "tsx", "src/index.ts", "run", file], { encoding: "utf8", stdio: "pipe" });
  return { code: 0, out };
}

describe("Map and Set: frontend", () => {
  it("keeps the type arguments of new Map and new Set", () => {
    const [decl] = parse("const m = new Map<string, int>();").body;
    expect(decl).toMatchObject({ init: { kind: "NewExpr", className: "Map", typeArgs: [{ name: "string" }, { name: "int" }] } });
    const [set] = parse("const s = new Set<string>();").body;
    expect(set).toMatchObject({ init: { kind: "NewExpr", className: "Set", typeArgs: [{ name: "string" }] } });
  });
});

describe("Map and Set: generated Rust", () => {
  it("creates empty collections with their type and import", () => {
    const out = rust("let m = new Map<string, int>();\nlet s = new Set<long>();\nconsole.log(m.size, s.size);");
    expect(out).toContain("use std::collections::HashMap;");
    expect(out).toContain("use std::collections::HashSet;");
    expect(out).toContain("let m: HashMap<String, i32> = HashMap::new();");
    expect(out).toContain("let s: HashSet<i64> = HashSet::new();");
    expect(out).toContain("m.len() as i32, s.len() as i32");
  });

  it("takes the type from the declaration", () => {
    expect(rust("let m: Map<int, bool> = new Map();\nm.set(1, true);")).toContain("let mut m: HashMap<i32, bool> = HashMap::new();");
  });

  it("lowers Map methods", () => {
    const out = rust(`
let m = new Map<string, int>();
m.set("a", 1);
const k = "b";
console.log(m.get("a") ?? 0, m.has(k), m.delete("a"));
m.delete(k);
m.clear();`);
    expect(out).toContain('m.insert(String::from("a"), 1);');
    expect(out).toContain('m.get("a").copied().unwrap_or(0), m.contains_key(&k), m.remove("a").is_some()');
    expect(out).toContain("m.remove(&k);");
    expect(out).toContain("m.clear();");
  });

  it("lowers Set methods", () => {
    const out = rust("let s = new Set<int>();\ns.add(3);\nconsole.log(s.has(3), s.delete(4));");
    expect(out).toContain("s.insert(3);");
    expect(out).toContain("s.contains(&3), s.remove(&4)");
  });

  it("clones non-Copy values read from a Map", () => {
    expect(rust('let m = new Map<int, string>();\nm.set(1, "x");\nconst v = m.get(1) ?? "none";\nconsole.log(v);'))
      .toContain("let v = match m.get(&1).cloned() { Some(value) => value, None => String::from(\"none\") };");
  });

  it("evaluates a costly fallback only for missing keys", () => {
    const out = rust(`
function fallback(): int { console.log("computed"); return 7; }
let m = new Map<string, int>();
m.set("a", 0);
console.log(m.get("a") ?? fallback());`);
    expect(out).toContain('match m.get("a").copied() { Some(value) => value, None => fallback() }');
  });

  it("turns counters into one hash lookup", () => {
    const owned = rust("let m = new Map<int, int>();\nconst k = 4;\nm.set(k, (m.get(k) ?? 0) + 1);");
    expect(owned).toContain("*m.entry(k).or_insert(0) += 1;");
    const borrowed = rust(`
function count(words: string[]): Map<string, int> {
  let m = new Map<string, int>();
  for (const w of words) m.set(w, (m.get(w) ?? 0) + 2);
  return m;
}`);
    expect(borrowed).toContain("if let Some(slot) = m.get_mut(w) {\n            *slot += 2;\n        } else {\n            m.insert(w.to_owned(), 2);\n        }");
  });

  it("moves an owned key that is not used again, clones one that is", () => {
    expect(rust('let m = new Map<string, int>();\nconst w = "x";\nm.set(w, 1);')).toContain("m.insert(w, 1);");
    expect(rust('let m = new Map<string, int>();\nconst w = "x";\nm.set(w, 1);\nconsole.log(w);')).toContain("m.insert(w.clone(), 1);");
  });

  it("supports collections as class fields", () => {
    const out = rust(`
class Index {
  words: Set<string> = new Set();
  add(word: string): void { this.words.add(word); }
}`);
    expect(out).toContain("words: HashSet<String>,");
    expect(out).toContain("Self { words: HashSet::new() }");
    // The parameter is consumed: taken by value and moved into the set, without a copy.
    expect(out).toContain("fn add(&mut self, word: String) {\n        self.words.insert(word);");
  });
});

describe("Map and Set: diagnostics", () => {
  it.each([
    ["const m = new Map();", /element type.*unknown/],
    ["let m = new Map<string, int>([[\"a\", \"b\"]]);", /the initial values of Map: expected i32, found String/],
    ["let m = new Map<string, int>(1);", /initial values of a Map must be an array/],
    ["const m = new Map<string, int>();\nm.set(\"a\", 1);", /constant/],
    ["let m = new Map<double, int>();", /floating-point number cannot be used as a Map key/],
    ["interface P { x: int }\nlet s = new Set<P>();", /`P` cannot be used as a Set element/],
    ["let m = new Map<string, int>();\nm.set(\"a\", 1).set(\"b\", 2);", /chaining after `set`/],
    ["let m = new Map<string, int>();\nconst x = m.set(\"a\", 1);", /does not return the Map|produces no value/],
    ["let m = new Map<string, int>();\nm.set(1, 1);", /the key of Map.set: expected String, found i32/],
    ["let m = new Map<string, int>();\nm.set(\"a\", \"b\");", /the value of Map.set: expected i32, found String/],
    ["let m = new Map<string, int>();\nconsole.log(m.get());", /expects 1 argument/],
    ["let s = new Set<int>();\nconsole.log(s.get(1));", /`Set` has no method `get`/],
    ["let m = new Map<string, int>();\nm.forEach(1);", /`Map` has no method `forEach`/],
    ["let m = new Map<string, int>();\nconsole.log(m.length);", /unknown property `length`/],
    ["class Box {}\nconst b = new Box<int>();", /is not generic/],
  ])("rejects %s", (source, error) => {
    expect(() => rust(source)).toThrow(error);
  });
});

describe("Map and Set: native", () => {
  native("counts words: a, b, a", () => {
    const r = compileAndRun(readFileSync("examples/wordcount.ts", "utf8"));
    expect(r).toMatchObject({ stdout: "a: 2\nb: 1\nc: 0\ndistinct words: 2\n", code: 0, warnings: "" });
  });

  native("detects duplicates with a Set", () => {
    const r = compileAndRun(readFileSync("examples/duplicates.ts", "utf8"));
    expect(r).toMatchObject({
      stdout: "distinct words: 2\ncontains b: true\nduplicates: a\nremoved a: true removed z: false\nleft: 1\n",
      code: 0,
      warnings: "",
    });
  });

  native("reads an owned string key, then reuses the collection", () => {
    const r = compileAndRun(`
function main(): void {
  let m = new Map<string, int>();
  const word = "zero";
  m.set(word, 0);
  // A zero value is present: the fallback is not used.
  console.log(m.get(word) ?? 5, m.has(word), word);
  m.set("one", 1);
  console.log(m.size, m.get("one") ?? 0);
}`);
    expect(r).toMatchObject({ stdout: "0 true zero\n2 1\n", code: 0, warnings: "" });
  });

  native("runs the examples through rust-ts run", () => {
    expect(runExample("examples/wordcount.ts").out).toBe("a: 2\nb: 1\nc: 0\ndistinct words: 2\n");
    expect(runExample("examples/duplicates.ts").out).toContain("distinct words: 2\n");
  });
});
