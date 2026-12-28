import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());
const node = (...args: string[]) =>
  spawnSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", ...args], { encoding: "utf8" });

const fn = (type: string, arms: string) => `
  type S = { kind: "a"; n: int } | { kind: "b"; m: int };
  type Different = { kind: "a"; n: int } | { kind: "b"; n: string };
  enum C { X, Y }
  interface O { n?: int; c: C; next?: O }
  function f(v: ${type}): int { return match(v, [${arms}]); }`;

describe("like patterns over unions, enums and optional values", () => {
  it("become Rust patterns", () => {
    const code = rust(readFileSync("examples/unionPatterns.ts", "utf8"));
    for (const line of [
      "Event::Key { code: 27, .. } =>", "Event::Key { code: code @ 48..=57, .. } =>",
      "Event::Click { x, y } if x == y =>", 'if matches!(&value[..], "yes" | "no") =>', "Event::Close =>",
      "Entry { level: Level::Error, line: None, ref message } =>", "level: Level::Info | Level::Warning, line: Some(1)",
    ]) expect(code).toContain(line);
  });

  it("split ranges that share a bound, which rustc warns about", () => {
    expect(rust(fn("int", "like(range(0, 5), () => 1), like(range(5, 9), () => 2), otherwise(() => 3)"))).toContain("6..=9 => 2,");
    expect(rust(fn("[int, boolean]", "like([range(0, 5), true], () => 1), like([range(5, 9), _], () => 2), otherwise(() => 3)")))
      .toContain("(5 | 6..=9, _) => 2,");
  });

  it.each([
    ["the tag of a union", "S", "like({ n: 1 }, () => 1), otherwise(() => 2)", "same type on every selected member"],
    ["different field types", "Different", 'like({ kind: oneOf(["a", "b"]) }, ({ n }) => 1)', "same type on every selected member"],
    ["a repeated tag", "S", 'like({ kind: oneOf(["a", "a"]) }, () => 1), otherwise(() => 0)', "given twice"],
    ["a wrong tag", "S", 'like({ kind: "z" }, () => 1), otherwise(() => 2)', '"z" is not a tag of S'],
    ["a named tag", "S", 'like({ kind: "a" }, ({ kind }) => 1), otherwise(() => 2)', "the tag kind cannot be named"],
    ["the field of another member", "S", 'like({ kind: "a" }, ({ m }) => m), otherwise(() => 2)', "S has no field m"],
    ["a missing member", "S", 'like({ kind: "a" }, () => 1)', "non-exhaustive match"],
    ["a tag already covered", "S", 'like({ kind: "a" }, () => 1), like({ kind: oneOf(["a", "b"]) }, () => 2)', "unreachable alternative"],
    ["a missing enum member", "C", "like(C.X, () => 1)", "non-exhaustive match"],
    ["an unknown enum member", "C", "like(C.Z, () => 1), otherwise(() => 2)", "enum C has no member Z"],
    ["undefined for a value that is always there", "int", "like(undefined, () => 1), otherwise(() => 2)", "undefined does not match type i32"],
    ["an alternative given twice", "int", "like(oneOf([1, 1]), () => 1), otherwise(() => 2)", "given twice"],
    ["a range of doubles", "double", "like(range(1, 2), () => 1), otherwise(() => 2)", "range does not match type f64"],
    ["the fields of a recursive link", "O", "like({ next: { n: 1 } }, () => 1), otherwise(() => 2)", "a recursive link can only be tested"],
    ["a test that leaves values without an arm", "int[]", "like([], () => 1), like([_, rest], when(([a]) => a > 1, () => 2))", "non-exhaustive match"],
    ["two names for one part", "int[]", "like([_], when(([a]) => a > 1, ([b]) => b)), otherwise(() => 2)", "name this part a and b"],
    ["a test that is not a boolean", "int[]", "like([_], when(([a]) => a + 1, ([a]) => a)), otherwise(() => 2)", "not a boolean"],
  ])("report %s", (_, type, arms, message) => {
    expect(compileError(fn(type, arms)).message).toContain(message);
  });

  native("match as Node.js does", async () => {
    const source = `
      const YES = !false;
      const GO = "g" + "o";
      function token(s: string, ok: boolean): int {
        const pair: [string, boolean] = [s, ok];
        return match(pair, [like([GO, YES], () => 1), otherwise(() => 0)]);
      }
      console.log(token("go", true), token("go", false), token("stop", true));
      interface Start { kind: "start"; id: int; label: string }
      type Action = Start | { kind: "stop"; label: string; id: int } | { kind: "pause"; id: int };
      function show(a: Action): string {
        return match(a, [
          like({ id: 0 }, () => "zero"),
          like({ kind: oneOf(["start", "stop"]), id: 1 }, ({ label }) => label),
          like({ kind: "pause" }, () => "paused"),
          like({}, ({ id }) => "other" + id)
        ]);
      }
      const actions: Action[] = [{kind:"stop", label:"end", id:0}, {kind:"start", label:"begin", id:1}, {kind:"stop", label:"end", id:1}, {kind:"pause", id:3}, {kind:"stop", label:"x", id:4}];
      for (const a of actions) console.log(show(a));
      interface Circle { kind: "circle"; r: int; tag?: string }
      interface Rect { kind: "rect"; w: int; h: int }
      type Shape = Circle | Rect | { kind: "dot" };
      enum Color { Red = "red", Green = "green", Blue = "blue" }
      interface Point { x: int; y: int }
      interface Opt { n?: int; s?: string; p?: Point; c: Color; b: boolean }
      interface Node { v: int; next?: Node }
      function area(s: Shape): int { return match(s, [like({ kind: "circle", r: 0 }, () => 0), like({ kind: "circle", tag: "big" }, ({ r }) => r * 100), like({ kind: "circle" }, ({ r }) => r * r * 3), like({ kind: "rect" }, ({ w, h }) => w * h), like({ kind: "dot" }, () => 1)]); }
      function flat(s: Shape): boolean { return match(s, [like({ kind: oneOf(["dot", "rect"]) }, () => true), otherwise(() => false)]); }
      function warm(c: Color): int { return match(c, [like(Color.Red, () => 1), like(oneOf([Color.Green, Color.Blue]), () => 2)]); }
      function grade(n: int): string { return match(n, [like(range(0, 9), when(n => n % 2 === 0, n => \`even \${n}\`)), like(range(0, 9), n => \`low \${n}\`), like(range(9, 20), n => \`mid \${n}\`), like(range(20, 30), () => "high"), otherwise(n => \`\${n}\`)]); }
      function pair(p: [int, boolean]): int { return match(p, [like([range(0, 5), true], () => 1), like([range(5, 9), _], ([n]) => n), otherwise(() => 0)]); }
      function opt(o: Opt): string { return match(o, [
        like({ n: 1 }, ({ n, b }) => \`one \${n ?? 0} \${b}\`), like({ n: range(2, 9), s: undefined }, ({ c }) => \`few \${c}\`),
        like({ s: oneOf(["a", "b"]) }, ({ s }) => \`s=\${s ?? "?"}\`), like({ p: { x: 0 } }, ({ p }) => \`left \${p?.y ?? 0}\`), like({ p: undefined, b: true }, () => "no p"), otherwise(({ c }) => \`other \${c}\`)]); }
      function len(n: Node): int { return match(n, [like({ next: undefined }, () => 1), like({ v: 0 }, () => 0), otherwise(n => n.v)]); }
      function maybe(x: int | undefined): int { return match(x, [like(undefined, () => -1), like(0, () => 100), otherwise(x => x ?? 7)]); }
      function words(xs: string[]): string { return match(xs, [like([oneOf(["go", "run"]), rest], ([verb, ...others]) => verb + others.length), like([_, _], when(([a, b]) => a === b || a.length > 4, ([a]) => "same " + a)), otherwise(all => all.join("/"))]); }
      function bytes(b: byte): string { return match(b, [like(range(0, 127), () => "ascii"), like(range(128, 255), () => "high")]); }
      const shapes: Shape[] = [{ kind: "circle", r: 0 }, { kind: "circle", r: 2, tag: "big" }, { kind: "circle", r: 2 }, { kind: "rect", w: 3, h: 4 }, { kind: "dot" }];
      for (const s of shapes) console.log(area(s), flat(s));
      console.log(warm(Color.Red), warm(Color.Green), warm(Color.Blue));
      for (const n of [0, 3, 9, 10, 20, 25, 31]) console.log(grade(n));
      console.log(pair([5, true]), pair([5, false]), pair([9, true]), pair([1, false]));
      console.log(opt({ n: 1, c: Color.Red, b: true }), opt({ n: 4, c: Color.Red, b: true }), opt({ n: 4, s: "b", c: Color.Red, b: true }), opt({ p: { x: 0, y: 1 }, c: Color.Red, b: true }), opt({ c: Color.Blue, b: true }), opt({ p: { x: 2, y: 1 }, c: Color.Blue, b: false }));
      console.log(len({ v: 5 }), len({ v: 0, next: { v: 1 } }), len({ v: 3, next: { v: 1 } }), maybe(undefined), maybe(0), maybe(4));
      console.log(words(["go", "a", "b"]), words(["x", "x"]), words(["abcde", "x"]), words(["x", "y"]), words([]), bytes(3), bytes(200));
    `;
    const dir = mkdtempSync(join(tmpdir(), "rust-ts-union-"));
    try {
      const file = join(dir, "patterns.ts");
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
    const file = "examples/unionPatterns.ts";
    const r = compileAndRun(readFileSync(file, "utf8"));
    const expected = node("examples/async/run.mjs", file);
    expect(expected.status).toBe(0);
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: expected.stdout });
  });
});
