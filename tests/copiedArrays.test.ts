import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());

/** The output of Node.js for the same source. */
function node(source: string): string {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-copies-"));
  try {
    const file = join(dir, "main.ts");
    writeFileSync(file, source);
    const r = spawnSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(r.stderr);
    return r.stdout;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const PROGRAMS: [string, string][] = [
  ["array methods", `
interface P { n: string; v: int; }
const xs: int[] = [5, 3, 8, 3, 1];
const words: string[] = ["b", "a", "cc", "a"];
const ps: P[] = [{ n: "x", v: 2 }, { n: "y", v: 1 }, { n: "z", v: 2 }];
const nested: int[][] = [[1, 2], [], [3]];
console.log(nested.flat().join(), xs.flatMap(x => [x, x * 2]).join(), words.flatMap((w, i) => i % 2 === 0 ? [w, w + i] : []).join());
console.log(ps.flatMap(p => [p.n]).join(), nested.map(r => r.length).join());
console.log(xs.toSorted((a, b) => a - b).join(), xs.join(), ps.toSorted((a, b) => a.v - b.v).map(p => p.n).join());
console.log(xs.toSpliced(1, 2).join(), xs.toSpliced(1, 0, 7, 9).join(), xs.toSpliced(-2, 1).join(), words.toSpliced(0, 1, "q").join(), xs.toSpliced(2).join());
const i = -1;
const w = "new";
console.log(xs.with(0, 9).join(), xs.with(i, 9).join(), words.with(1, w).join(), w, words.join());
console.log(xs.findLast(x => x > 3) ?? 0, xs.findLastIndex(x => x === 3), xs.findLastIndex((x, i) => i < 2 && x > 0), words.findLast((w, i) => w === "a" && i < 3) ?? "-", xs.findLastIndex(x => x > 100));
console.log(ps.findLast(p => p.v === 2)?.n ?? "none");
console.log(xs.reduceRight((a, x) => a * 2 + x, 0), xs.reduceRight((a, x) => a - x), words.reduceRight((a, x, i) => a + x + i, "!"));
console.log(words.reduceRight((a, x) => a + x));
let f: int[] = [1, 2, 3, 4, 5];
f.fill(0, 1, 3); console.log(f.join());
f.fill(9, -2); console.log(f.join());
f.fill(7, 4, 2); console.log(f.join());
f.fill(6, i, 50); console.log(f.join());
console.log(xs.lastIndexOf(3, 2), xs.lastIndexOf(3, -1), xs.lastIndexOf(3, 0), xs.lastIndexOf(5, -5), xs.lastIndexOf(5, -6), words.lastIndexOf("a", 2), xs.lastIndexOf(3, 99));
for (const [i, x] of xs.entries()) console.log(i, x);
for (const [i, w] of words.entries()) console.log(i + 1, w, w.length);
for (const [i, p] of ps.entries()) { if (i > 1) break; console.log(p.n, i); }
for (const k of xs.keys()) console.log(k * 2);
for (let [i, x] of xs.entries()) { x += i; console.log(x); }
for (const [i] of xs.entries()) console.log(i);
for (const [, x] of words.entries()) console.log(x);
console.log(Array.from(xs.keys()).join(), [...words.keys()].join(), Array.from(words.entries()).length, Array.from(xs.entries())[1][1]);
`],
  ["text positions, surrogate pairs and number constants", `
const s = "héllo wörld 😀 end";
const e = "";
const a = "banana";
for (const i of [0, 1, 5, 12, 13, 14]) console.log(s.charCodeAt(i), s.codePointAt(i) ?? -1);
console.log(a.codePointAt(99) ?? -1, a.codePointAt(-1) ?? -1, a.charCodeAt(2));
const pairs: [int, int][] = [[0, 3], [3, 0], [-5, 2], [2, 99], [14, 16], [5, 5], [12, 14], [99, 100]];
for (const [x, y] of pairs) console.log("[" + s.substring(x, y) + "]" + a.substring(x, y));
console.log(a.substring(2), s.substring(6), a.substring(-1));
for (const i of [-3, 0, 1, 2, 3, 4, 5, 6, 7, 50]) {
  console.log(i, a.indexOf("an", i), a.lastIndexOf("an", i), a.includes("na", i), a.startsWith("na", i), a.endsWith("an", i), a.indexOf("", i), a.lastIndexOf("", i));
}
for (const i of [10, 12, 13, 14, 15, 18, 40]) {
  console.log(i, s.indexOf("😀", i), s.lastIndexOf("😀", i), s.lastIndexOf("e", i), s.includes("end", i), s.startsWith("😀", i), s.endsWith("😀", i), s.startsWith("", i), s.endsWith("", i), s.indexOf("", i), s.lastIndexOf("", i));
}
console.log(e.indexOf("a", 2), e.lastIndexOf("", 3), e.substring(1, 3).length, a.concat("-", s, "{}"), a.concat());
const bad: double = NaN;
console.log(NaN, Infinity, -Infinity, bad, Number.isNaN(bad), Number.MAX_SAFE_INTEGER, Number.EPSILON, Number.NEGATIVE_INFINITY);
let best = Infinity;
for (const v of [3.5, 2.5]) if (v < best) best = v;
console.log(best, bad === bad);
`],
  ["borrowed arrays, fields and interface values", `
interface Shape { area(): double; }
class Sq implements Shape { area(): double { return 1.5; } }
const all: Shape[] = [new Sq(), new Sq()];
for (const [i, s] of all.entries()) console.log(i, s.area());
function sorted(xs: string[]): string[] { return xs.toSorted((a, b) => a.length - b.length); }
function swap(xs: double[], i: int, v: double): double[] { return xs.with(i, v); }
class Bag { items: string[] = ["bb", "a"]; first(): string { return this.items.toSorted((a, b) => a.length - b.length)[0]; } all(): string { return this.items.flatMap(x => x.split("")).join("|"); } }
console.log(sorted(["ccc", "a"]).join(), swap([1.5, 2.5], 1, 3.0).length, new Bag().first(), new Bag().all());
const text = "a,b;c";
console.log(text.split(";").flatMap(t => t.split(",")).join("+"), [[["x"]]].flat().flat().join());
function has(s: string, t: string): boolean { return s.startsWith(t, 1) && s.includes(t, 1); }
console.log(has("xab", "ab"), "abc".charCodeAt(0) - "a".charCodeAt(0));
let total = 0;
for (const c of [0, 1, 2]) total += "abc".charCodeAt(c);
console.log(total);
`],
  ["values printed before a call that changes them", `
class Counter { count: int = 0; label: string = "c"; next(): int { this.count += 1; return this.count; } rename(s: string): string { this.label = s; return s; } }
let s = new Counter();
console.log(s.count, s.next(), s.count, s.next(), s.count);
console.log(s.next(), s.count, s.next());
console.log(\`\${s.label} \${s.count} \${s.rename("d")} \${s.label}\`);
const line = s.label + s.rename("e") + s.label;
console.log(line, s.label, s.rename("f"));
let xs = [1, 2, 3];
console.log(xs.length, xs.join(), xs.pop() ?? 0, xs.length);
console.log(xs[0], xs.shift() ?? 0, xs[0]);
let n = 1.5;
const grow = (): double => { n *= 2.0; return n; };
console.log(grow());
`],
  ["replace with a function", `
const text = "a-b-a é a";
let seen = 0;
const suffix = "!";
console.log(text.replace("a", m => m.toUpperCase() + suffix), text.replaceAll("a", (m, at) => \`[\${m}\${at}]\`), text.replace("zz", m => "x"));
console.log(text.replaceAll("a", m => { seen += 1; return m + seen; }), seen);
console.log(text.replaceAll("-", (m, i, all) => m + all.length), text.replaceAll("", m => "."));
const from = "b";
function up(s: string, t: string): string { return s.replace(t, x => x + x); }
console.log(up(text, from));
`],
];

describe("copies of arrays and positions in texts", () => {
  it("become iterator chains", () => {
    const code = rust(`
      const xs: int[] = [1, 2, 3];
      console.log(xs.findLast(x => x < 3) ?? 0, [[1], xs].flat().length, xs.flatMap(x => [x, x]).length);
      for (const [i, x] of xs.entries()) console.log(i, x);
      for (const i of xs.keys()) console.log(i);
    `);
    expect(code).toContain(".flatten().collect::<Vec<_>>()");
    expect(code).toContain("xs.iter().rev().find(");
    expect(code).toContain("for (i, x) in (0_i32..).zip(xs.iter().copied()) {");
    expect(code).toContain("for i in 0..xs.len() as i32 {");
  });

  it("copies the values printed before a change only", () => {
    const code = rust("class C { n: int = 0; next(): int { this.n += 1; return this.n; } }\nlet c = new C();\nconsole.log(c.n, c.next());\nconsole.log(c.next(), c.n);");
    expect(code).toContain('{ let arg = c.n; println!("{arg} {}", c.next()) };');
    expect(code).toContain('println!("{} {}", c.next(), c.n);');
  });

  it.each([
    ["flat on numbers", "const xs = [1];\nconsole.log(xs.flat().length);", "flat expects an array of arrays"],
    ["flat(2)", "const xs = [[1]];\nconsole.log(xs.flat(2).length);", "flat removes one level of arrays"],
    ["flatMap without an array", "const xs = [1];\nconsole.log(xs.flatMap(x => x).length);", "the function of flatMap must return an array"],
    ["entries without a pattern", "const xs = [1];\nfor (const e of xs.entries()) console.log(1);", "iterate entries() with a [index, value] pattern"],
    ["an array changed in its loop", "let xs = [1];\nfor (const i of xs.keys()) xs.push(i);", "`xs` is modified while it is iterated"],
    ["a double as a position", 'console.log("a".charCodeAt(1.5));', "charCodeAt expects an integer index"],
    ["localeCompare", 'console.log("a".localeCompare("b"));', "the string method localeCompare is not supported yet"],
  ])("refuses %s", (_, source, message) => {
    expect(compileError(source).message).toBe(message);
  });
});

describe("copies of arrays and positions in texts: Node and native", () => {
  native.each(PROGRAMS)("%s", async (_, source) => {
    const r = compileAndRun(source);
    expect(r).toMatchObject({ code: 0, warnings: "" });
    expect(r.stdout).toBe(node(source));
  });

  native("prints an object as it is after the call", async () => {
    const r = compileAndRun('class C { n: int = 0; next(): int { this.n += 1; return this.n; } }\nlet c = new C();\nconsole.log(c, c.next());\nlet xs = [1, 2];\nconsole.log(xs, xs.pop() ?? 0);');
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "C { n: 1 } 1\n[1] 2\n" });
  });

  native("stops the program for an index outside of the text or the array", async () => {
    for (const source of ['console.log("abc".charCodeAt(3));', "const i = -4;\nconsole.log([1, 2, 3].with(i, 0).length);"])
      expect(compileAndRun(source).code).not.toBe(0);
  });

  native("gives the output of Node.js for the example", async () => {
    const source = readFileSync("examples/copiedArrays.ts", "utf8");
    const r = compileAndRun(source);
    expect(r).toMatchObject({ code: 0, warnings: "" });
    expect(r.stdout).toBe(node(source));
  });
});
