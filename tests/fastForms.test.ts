import { describe, expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

// The forms found by the benchmarks (bench/): the same result with less work.
describe("counters", () => {
  it("counts with a usize when an inner counter starts from an index", () => {
    const code = rust(`function f(xs: int[]): int {
  let n = 0;
  for (let i = 0; i < xs.length; i++) for (let j = i + 1; j < xs.length; j++) { if (xs[i] > xs[j]) n += 1; }
  return n;
}
console.log(f([3, 1, 2]));`);
    expect(code).toContain("for i in 0..xs.len() {");
    expect(code).toContain("for j in i + 1..xs.len() {");
    expect(code).toContain("if xs[i] > xs[j] {");
  });

  it("keeps an int when the counter is also a value", () => {
    const code = rust(`function f(xs: int[]): int {
  let n = 0;
  for (let i = 0; i < xs.length; i++) for (let j = i + 1; j < xs.length; j++) { if (xs[i] > j) n += 1; }
  return n;
}
console.log(f([3, 1, 2]));`);
    expect(code).toContain("for i in 0..xs.len() as i32 {");
    expect(code).toContain("for j in i + 1..xs.len() as i32 {");
  });

  it("keeps a while when the array grows", () => {
    expect(rust(`function f(xs: int[]): void { for (let j = 1; j < xs.length; j++) if (xs.length < 5) xs.push(j); }
let xs = [1, 2]; f(xs); console.log(xs.length);`)).toContain("while j < (xs.len() as i32)");
  });
});

describe("several arrays at the same index", () => {
  it("visits them together", () => {
    const code = rust(`function f(row: double[], b: double[][], k: int, size: int): void {
  for (let j = 0; j < size; j++) row[j] += 2.0 * b[k][j];
}
let row = [1.5]; f(row, [[2.5]], 0, 1); console.log(row[0]);`);
    expect(code).toContain("if size > 0 {");
    expect(code).toContain("for (row_j, &b_j) in row[..count].iter_mut().zip(&b[k as usize][..count]) {");
    expect(code).toContain("*row_j += 2.0 * b_j;");
  });

  it("leaves the loops that read the written array elsewhere", () => {
    const code = rust(`function f(g: int[][], n: int): void { for (let j = 0; j < n; j++) g[0][j] = g[1][j]; }
let g = [[1], [2]]; f(g, 1); console.log(g[0][0]);`);
    expect(code).toContain("g[0][j as usize] = g[1][j as usize];");
  });
});

describe("numbers and text", () => {
  it("divides integers without doubles when the result is exact", () => {
    const code = rust(`function f(a: int, b: long): void { console.log(Math.floor(a / 2), Math.trunc(a / 3), Math.floor(b / 2), Math.floor(a / a)); }
f(5, 6 as long);`);
    expect(code).toContain("a.div_euclid(2), a / 3, (b as f64 / 2.0).floor() as i64, (a as f64 / a as f64).floor() as i32");
  });

  it("writes into the text, and copies it first when the value reads it", () => {
    const code = rust(`let t = ""; for (let i = 0; i < 2; i++) { t += \`\${i};\`; t += i; t += \`\${t.length}!\`; }
console.log(t);`);
    expect(code).toContain("use std::fmt::Write as _;");
    expect(code).toContain('write!(t, "{i};").unwrap();');
    expect(code).toContain('write!(t, "{i}").unwrap();');
    expect(code).toContain('t.push_str(&format!("{}!"');
  });

  it("reads the words in place", () => {
    const code = rust(`const t = "a b"; let n = 0; for (const w of t.split(" ")) if (w === "a") n += 1; console.log(n);`);
    expect(code).toContain("t.split(' ') {");
  });

  it("copies the words when the loop changes the text", () => {
    expect(rust(`let t = "a b"; for (const w of t.split(" ")) t += w; console.log(t);`)).toContain("collect::<Vec<String>>()");
  });

  it("updates a Map entry with a computed value in one lookup", () => {
    expect(rust(`let m = new Map<int, int>(); for (let i = 0; i < 9; i++) { const k = i % 2; m.set(k, (m.get(k) ?? 0) + (i % 3)); }
console.log(m.get(0) ?? 0);`)).toContain("*m.entry(k).or_insert(0) += i % 3;");
  });

  it("does not take the result of a call as the value of a case", () => {
    const code = rust(`class C { n: int = 0; next(): int { this.n += 1; return this.n; } }
let c = new C();
switch (c.next()) { case 1: c.next(); break; default: console.log("other"); }
console.log(c.n);`);
    expect(code).toContain("c.next();\n");
  });
});

describe.skipIf(!hasRustc)("native", () => {
  it("gives the results of Node.js", () => {
    expect(compileAndRun(`function pairs(xs: int[]): int {
  let n = 0;
  for (let i = 0; i < xs.length; i++) for (let j = i + 1; j < xs.length; j++) { if (xs[i] === 9) continue; n += xs[i] * xs[j]; }
  return n;
}
function row(out: double[], b: double[][], k: int, size: int): void { for (let j = 0; j < size; j++) out[j] += 2.0 * b[k][j]; }
function dot(a: int[], b: int[]): int { let sum = 0; for (let i = 0; i < a.length; i++) sum += a[i] * b[i]; return sum; }
function halves(a: int): void { console.log(Math.floor(a / 2), Math.trunc(a / 2), Math.floor(a / 7)); }
enum Op { Set, Take, Delete }
function run(op: Op, xs: int[], m: Map<string, int>): void {
  switch (op) {
    case Op.Set: m.set("a", 1); break;
    case Op.Take: xs.pop(); break;
    default: m.delete("a");
  }
}
let out = [1.5, 2.5];
row(out, [[1, 2]], 0, 2); row(out, [[1, 2]], 7, 0); row(out, [[1, 2]], 7, -3);
console.log(out[0], out[1], pairs([1, 9, 2, 3]), pairs([]), dot([1, 2], [3, 4, 5]), dot([], []));
halves(-7); halves(7); halves(-2147483647);
let xs = [1, 2]; let m = new Map<string, int>();
run(Op.Set, xs, m); run(Op.Take, xs, m); console.log(xs.length, m.size); run(Op.Delete, xs, m); console.log(m.size);
let text = "";
for (const w of "x,,é,'q".split(",")) { text += \`[\${w}]\`; text += w.length; }
for (const w of "aé😀".split("")) text += w.length;
console.log(text, \`\${xs.length}\`.length);`).stdout).toBe(
`3.5 6.5 20 0 11 0
-4 -3 -1
3 3 1
-1073741824 -1073741823 -306783379
1 1
0
[x]1[]0[é]1['q]21111 1
`);
  }, 60_000);
});
