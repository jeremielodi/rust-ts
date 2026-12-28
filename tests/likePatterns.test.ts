import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());
const node = (...args: string[]) =>
  spawnSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", ...args], { encoding: "utf8" });

const fn = (type: string, arms: string) =>
  `interface P { x: int; y: int; s: string }\nfunction f(v: ${type}): int { return match(v, [${arms}]); }`;

describe("like patterns", () => {
  it("become slice, tuple and struct patterns", () => {
    const code = rust(`
      interface Point { x: int; y: int }
      function sum(xs: int[]): int {
        return match(xs, [like([], () => 0), like([_], ([only]) => only), like([_, rest], ([first, ...others]) => first + others.length)]);
      }
      function axis(p: Point): int { return match(p, [like({ x: 0 }, ({ y }) => y), otherwise(p => p.x)]); }
      function pair(p: [int, string]): string { return match(p, [like([0, _], () => "zero"), otherwise(([, name]) => name)]); }
      function both(a: boolean, b: boolean): int { return match([a, b], [like([true, true], () => 2), otherwise(() => 0)]); }
      console.log(sum([1]), axis({ x: 1, y: 2 }), pair([1, "a"]), both(true, false));
    `);
    for (const line of [
      "match xs[..] {", "[only] => only,", "[first, ref others @ ..] => first + (others.len() as i32),",
      "match *p {", "Point { x: 0, y } => y,", "ref p => p.x,",
      '(0, _) => String::from("zero"),', "(_, ref name) => name.to_owned(),",
      "match [a, b] {", "[true, true] => 2,",
    ]) expect(code).toContain(line);
  });

  it("copy the value only when an arm modifies it while reading its parts", () => {
    const code = rust(`
      let words = ["x", "y"];
      const a = match(words, [like([_, rest], ([w]) => { words.push(w); return 1; }), otherwise(() => 0)]);
      const b = match(words, [like([_, rest], () => { words.push("z"); return 1; }), otherwise(() => 0)]);
      console.log(a, b);
    `);
    expect(code).toContain("match words.clone()[..] {");
    expect(code).toContain("match words[..] {");
  });

  it.each([
    ["every length", "int[]", "like([], () => 0), like([_], ([a]) => a), like([_, _, rest], ([a]) => a)"],
    ["every last value", "boolean[]", "like([], () => 0), like([rest, true], () => 1), like([rest, false], () => 2)"],
    ["fixed suffix", "FixedArray<boolean, 3>", "like([_, rest, true], () => 1), like([rest, false], () => 2)"],
    ["every pair of booleans", "[boolean, boolean]", "like([true, _], () => 0), like([_, true], () => 1), like([false, false], () => 2)"],
  ])("need no otherwise for %s", (_, type, arms) => {
    expect(() => rust(fn(type, arms))).not.toThrow();
  });

  it.each([
    ["an empty list", "int[]", "like([_, rest], ([a]) => a)", "non-exhaustive match"],
    ["longer lists", "int[]", "like([], () => 0), like([_], ([a]) => a)", "non-exhaustive match"],
    ["a pair of booleans", "[boolean, boolean]", "like([true, _], () => 0), like([_, true], () => 1)", "non-exhaustive match"],
    ["an arm already covered", "int[]", "like([_, rest], () => 0), like([1], () => 1), otherwise(() => 2)", "unreachable match arm"],
    ["a field already covered", "P", "like({ x: 1 }, () => 0), like({ x: 1, y: 2 }, () => 1), otherwise(() => 2)", "unreachable match arm"],
    ["another type", "P", 'like({ x: "a" }, () => 0), otherwise(() => 2)', 'the pattern "a" does not match type i32'],
    ["a value out of range", "byte[]", "like([300], () => 0), otherwise(() => 2)", "pattern outside the range of u8"],
    ["an unknown field", "P", "like({ z: 1 }, () => 0), otherwise(() => 2)", "P has no field z"],
    ["the length of a tuple", "[int, int]", "like([1], () => 0), otherwise(() => 2)", "this value has 2 element(s), the pattern 1"],
    ["too many names", "int[]", "like([_], ([a, b]) => 0), otherwise(() => 2)", "the pattern has no such element"],
    ["a misplaced ...", "int[]", "like([_, _, rest], ([a, ...r]) => 0), otherwise(() => 2)", "must stand where the pattern has rest"],
    ["disjoint ends at length four", "boolean[]", "like([], () => 0), like([_], () => 1), like([_, true, rest], () => 2), like([rest, false, _], () => 3), like([_, _], () => 4)", "non-exhaustive match"],
    ["two rests", "int[]", "like([rest, 1, rest], () => 0), otherwise(() => 2)", "only one rest"],
    ["suffix binding", "int[]", "like([rest, _], ([x]) => x), otherwise(() => 2)", "before rest"],
    ["covered suffix", "int[]", "like([rest, 1], () => 0), like([2, rest, 1], () => 1), otherwise(() => 2)", "unreachable match arm"],
    ["range beside like", "int", "range(1, 2, () => 0), like(3, () => 1), otherwise(() => 2)", "cannot be mixed with like"],
    ["a computed value", "int[]", "like([v.length], () => 1), otherwise(() => 2)", "a pattern is made of literals"],
    ["missing inner length", "int[][]", "like([], () => 0), like([[_, rest], rest], () => 1)", "non-exhaustive"],
    ["covered inner suffix", "int[][]", "like([[rest, 1], rest], () => 0), like([[2, 1]], () => 1), otherwise(() => 2)", "unreachable"],
    ["a default value", "int[]", "like([_], ([a = 1]) => 1), otherwise(() => 2)", "a match arm has no default value"],
  ])("report %s", (_, type, arms, message) => {
    expect(compileError(fn(type, arms)).message).toContain(message);
  });

  native("match as Node.js does", async () => {
    const source = `
      interface Rows { left?: int[]; right: int[][] }
      function both(r: Rows): int {
        return match(r, [
          like({ left: [rest, 5], right: [[1, _], rest] }, ({ right: [[, y]] }) => y),
          otherwise(() => -1)
        ]);
      }
      console.log(both({ right: [[1, 3]] }), both({ left: [2, 5], right: [[1, 7]] }), both({ left: [5], right: [[]] }));
      interface Bag { words: string[] }
      function readBag(b: Bag): string {
        return match(b, [
          like({ words: ["go", _, rest] }, when(({ words: [, x] }) => x.length > 1, ({ words: [, x, ...tail] }) => x + tail.length)),
          like({ words: [] }, () => "empty"),
          like({ words: [_, rest] }, ({ words: [first] }) => first)
        ]);
      }
      console.log(readBag({ words: [] }), readBag({ words: ["go", "a"] }), readBag({ words: ["go", "now", "!"] }));
      interface Point { x: double; y: double }
      interface Pair<A, B> { a: A; b: B }
      interface Deep { p: Point; name: string; on: boolean; next?: int }
      class Box { label: string; size: int; constructor(label: string, size: int) { this.label = label; this.size = size; }
        tag(): string { return match(this, [like({ size: 0 }, () => "empty"), otherwise(b => b.label)]); }
        grow(): int { return match(this, [like({ size: 0 }, () => { this.size = 5; return 1; }), otherwise(({ size, label }) => { this.size += size; return this.size + label.length; })]); } }
      class Stack { items: string[] = []; 
        push(s: string): void { this.items.push(s); }
        step(): string { return match(this.items, [like([], () => "-"), like([_, rest], ([a, ...others]) => { this.items.push(a + "x"); return a + others.length; })]); } }
      function first<T>(xs: T[], d: T): T { return match(xs, [like([_, rest], ([x]) => x), otherwise(() => d)]); }
      function tail(xs: string[]): string[] { return match(xs, [like([_, rest], ([, ...t]) => t), otherwise(t => t)]); }
      function axis(p: Point): string { return match(p, [like({ x: 0 }, ({ y }) => \`y\${y}\`), like({ y: -1.5 }, p => \`x\${p.x}\`), otherwise(() => "no")]); }
      function deep(d: Deep): string { return match(d, [like({ p: { x: 1 }, on: true }, ({ p, name }) => name + p.y), like({ on: false }, ({ p: { x: left }, next }) => \`\${left} \${next ?? 9}\`), otherwise(({ name: n }) => n)]); }
      function bools(a: boolean, b: boolean): int { return match([a, b], [like([true, true], () => 2), like([false, _], () => 0), like([_, false], () => 1)]); }
      function gen(p: Pair<int, string>): string { return match(p, [like({ a: 1, b: "z" }, ({ b }) => b + "!"), otherwise(({ b }) => b)]); }
      function rgb(c: FixedArray<byte, 3>): string { return match(c, [like([255, _, _], ([, g, b]) => \`red \${g} \${b}\`), like([_, rest], ([r, ...o]) => \`\${r} \${o.length}\`)]); }
      function act(xs: int[]): void { match(xs, [like([1, rest], () => { console.log("one"); }), otherwise(all => { console.log(all.length); })]); }
      let bx = new Box("bx", 0);
      console.log(bx.tag(), bx.grow(), bx.tag(), bx.grow(), bx.size);
      let st = new Stack(); st.push("a"); st.push("b");
      console.log(st.step(), st.items.join(","));
      console.log(first([3, 4], 0), first(["q"], "d"), tail(["a", "b", "c"]).join("+"), tail([]).length);
      console.log(axis({ x: 0, y: 2.5 }), axis({ x: 3, y: -1.5 }), axis({ x: 1, y: 1 }));
      console.log(deep({ p: { x: 1, y: 2 }, name: "n", on: true }), deep({ p: { x: 4, y: 2 }, name: "n", on: false, next: 3 }), deep({ p: { x: 4, y: 2 }, name: "zz", on: true }));
      console.log(bools(true, true), bools(false, true), bools(true, false), gen({ a: 1, b: "z" }), gen({ a: 2, b: "z" }), rgb([255, 1, 2]), rgb([4, 5, 6]));
      act([1, 2]); act([2, 3, 4]);
      let words = ["x", "y"];
      const got = match(words, [like([_, _], ([p, q]) => { words.push(p); return q; }), otherwise(() => "none")]);
      console.log(got, words.length);
      const grid = [[1, 2], [3]];
      console.log(match(grid[1], [like([_], ([n]) => n), otherwise(() => 0)]));
      function mk(n: int): [int, string] { return [n, "m"]; }
      console.log(match(mk(2), [like([2, _], ([, s]) => s), otherwise(([n]) => \`\${n}\`)]));
      function word(s: string): int { return match(s, [like("a", () => 1), otherwise(t => t.length)]); }
      console.log(word("a"), word("abc"));
    `;
    const dir = mkdtempSync(join(tmpdir(), "rust-ts-like-"));
    try {
      const file = join(dir, "like.ts");
      writeFileSync(file, source);
      const r = compileAndRun(source);
      const expected = node(file);
      expect(expected.status).toBe(0);
      expect(r).toMatchObject({ code: 0, warnings: "", stdout: expected.stdout });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  native("run the example as Node.js does", async () => {
    const file = "examples/likePatterns.ts";
    const r = compileAndRun(readFileSync(file, "utf8"));
    const expected = node("examples/async/run.mjs", file);
    expect(expected.status).toBe(0);
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: expected.stdout });
  });
});
