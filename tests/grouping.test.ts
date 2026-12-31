// The values of a Record changed in place, (r[key] ??= []).push(x), Object.groupBy, Map.groupBy and
// an accumulator that reduce changes (src/codegen/recordValues.ts, src/codegen/groupBy.ts,
// src/groups.ts, src/codegen/accumulators.ts), compared with Node.js.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);
const start = "let g: Record<string, int[]> = { a: [1] };\nconst k = \"a\";\n";

describe("grouping: the generated code", () => {
  it("changes the value of a key where it is", () => {
    const code = rust(start + "g[k]!.push(2);\ng[k].push(3);\ng[k][0] = 4;\nconsole.log(g[k].length);");
    expect(code.match(/g\.get_mut\(&k\)\.expect\(/g)).toHaveLength(3);
    expect(code).not.toContain("cloned()");
  });

  it("creates the value of a key with its first element", () => {
    expect(rust(start + "(g[k] ??= []).push(2);\nconsole.log(Object.keys(g).length);")).toContain("g.or_insert(&k, vec![]).push(2);");
  });

  it("tests a key without a copy of its value", () => {
    expect(rust(start + "if (!g[k]) g[k] = [];\nconsole.log(g[k] === undefined);")).toContain("if g.get(&k).is_none() {");
  });

  it("adds to a number with one search of the key", () => {
    expect(rust("let c: Record<string, int> = { a: 1 };\nc[\"a\"] += 2;\nc.a++;\nconsole.log(c.a);")).toMatch(/\*c\.get_mut\("a"\)\.expect\(.*\) \+= 2;/);
  });

  it("lets reduce change its accumulator", () => {
    expect(rust("const xs = [1, 2];\nconst ys = xs.reduce((all: int[], x) => { all.push(x); return all; }, []);\nconsole.log(ys.length);"))
      .toContain("|mut all: Vec<i32>, &x|");
  });

  it.each([
    ["const r: Record<string, int[]> = {};\n(r[\"a\"] ??= []).push(1);", "cannot modify `r`: it is a constant"],
    ["const r: Record<string, int[]> = { a: [] };\nr[\"a\"].push(1);", "it is a constant"],
    ["let x: int | undefined = undefined;\nconsole.log(x ??= 3);", "`??=` is a statement in rust-ts"],
    ["let xs = [1];\n(xs ??= []).push(2);", "the target of ??= is always set"],
    ["const g = Object.groupBy([1, 2], x => x > 1);", "the keys of Object.groupBy are texts or integers"],
    ["const g = Object.groupBy([1, 2]);", "groupBy takes a list and an arrow function"],
    ["interface P { n: int }\nfunction f(): void { const ps: P[] = [{ n: 1 }]; let r: Record<string, P[]> = {}; for (const p of ps) (r[\"a\"] ??= []).push(p); r[\"a\"][0].n = 9; console.log(ps[0].n); }\nf();", "this changes a value that `r` and `ps` share"],
  ])("refuses %s", (code, message) => {
    expect(() => compile(code)).toThrow(message);
  });
});

describe.skipIf(!hasRustc)("grouping: native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-group-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  async function same(name: string, code: string): Promise<void> {
    const file = join(dir, name + ".ts");
    writeFileSync(file, code);
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file]);
    const native = await run(process.execPath, ["--import", "tsx", "src/index.ts", "run", file]);
    expect(native.stderr).not.toMatch(/^warning/m);
    expect(native.stdout.replaceAll("\r\n", "\n")).toBe(node.stdout.replaceAll("\r\n", "\n"));
  }

  it("prints what Node.js prints for the example", async () => {
    await same("example", readFileSync("examples/grouping.ts", "utf8"));
  }, 120_000);

  it("keeps every change of a value", async () => {
    await same("changes", `interface P { name: string; n: int }
let t: Record<string, P> = { q: { name: "q", n: 0 } };
let g: Record<string, P[]> = { x: [{ name: "a", n: 1 }, { name: "b", n: 2 }] };
t["q"]!.n = 5; t["q"]!.n += 5; t.q!.n++; g["x"]![0].n = 9;
g.x!.sort((a, b) => a.n - b.n); const last = g.x!.pop();
console.log(t["q"]!.n, t.q.name, g["x"]!.length, g["x"]![0].name, last?.n);
`);
  }, 120_000);

  it("groups as Node.js does", async () => {
    await same("groups", `interface P { name: string; kind: string; n: int }
interface Doc { title: string; tags?: string[] }
class Index { by: Record<string, P[]> = {}; add(p: P): void { (this.by[p.kind] ??= []).push(p); } count(k: string): int { return (this.by[k] ?? []).length; } }
const ps: P[] = [{ name: "a", kind: "x", n: 1 }, { name: "b", kind: "y", n: 2 }, { name: "c", kind: "x", n: 3 }];
function show(g: Record<string, P[]>): string { return Object.entries(g).map(([k, v]) => k + ":" + v.map(p => p.name).join("+")).join(" "); }
function run(): void {
  let g1: Record<string, P[]> = {}; for (const p of ps) (g1[p.kind] ??= []).push(p); console.log(show(g1));
  let g2: Record<string, P[]> = {}; for (const p of ps) { if (!g2[p.kind]) { g2[p.kind] = []; } g2[p.kind].push(p); } console.log(show(g2));
  let g3: Record<string, P[]> = {}; for (const p of ps) { const k = p.kind; g3[k] = g3[k] || []; g3[k]!.push(p); } console.log(show(g3), g3["x"].length, g3["x"][1].name, g3.y[0].n);
  const g4 = ps.reduce((acc: Record<string, P[]>, p) => { (acc[p.kind] ??= []).push(p); return acc; }, {}); console.log(show(g4));
  console.log(JSON.stringify(ps.reduce<Record<string, int>>((a, p) => { a[p.kind] = (a[p.kind] ?? 0) + p.n; return a; }, {})));
  let c: Record<string, int> = {}; for (const p of ps) { c[p.kind] ??= 0; c[p.kind] += p.n; } c["x"]++; c.y *= 5; const by = 2; c.y -= by; console.log(JSON.stringify(c));
  let t: Record<string, Record<string, int>> = {}; for (const p of ps) { t[p.kind] ??= {}; t[p.kind][p.name] = p.n; t[p.kind][p.name] += 1; } console.log(JSON.stringify(t));
  let q: Record<string, P> = { q: { name: "q", kind: "q", n: 0 } }; q["q"]!.n = 5; q.q.n += 5; q["q"].name += "!"; console.log(q["q"].n, q.q.name, q["q"]!.n);
  g1["x"]!.sort((a, b) => b.n - a.n); const last = g1["x"].pop(); console.log(show(g1), g1.x[0].n, last?.name);
  let s: Record<string, string> = { a: "1" }; s["a"] += "2"; s.a += s["a"]; console.log(s["a"], s["a"].length, s.a.toUpperCase());
  let ix = new Index(); for (const p of ps) ix.add(p); console.log(ix.count("x"), ix.count("zz"));
  let d: Doc = { title: "t" }; (d.tags ??= []).push("u"); (d.tags ??= []).push("v"); console.log(d.title, d.tags?.join() ?? "");
  let m: Map<string, Set<int>> = new Map(); console.log(m.size, g1["none"]?.length ?? 0, g1["x"]?.[0]?.name);
  const o = Object.groupBy(ps, p => p.kind); console.log(Object.keys(o).join(), o["x"]!.length, o.y?.[0]?.name);
  const o2: Partial<Record<string, P[]>> = Object.groupBy(ps, ({ n }) => n > 1 ? "big" : "small"); console.log(o2["big"]?.map(p => p.name).join(), JSON.stringify(o2.small ?? []));
  const mg = Map.groupBy(ps, (p, i) => { if (i === 0) return 10; return p.n; }); for (const [k, v] of mg) console.log(k, v.length);
  console.log(Object.keys(Object.groupBy([3, 1, 12, 4], x => x % 10)).join());
}
run();
`);
  }, 120_000);

  it("accumulates as Node.js does", async () => {
    await same("reduce", `function odd(n: int): int { if (n > 90) throw new Error("big"); return n % 2; }
function run(): void {
  const xs = [1, 2, 3, 4];
  console.log(xs.reduce((a, x) => { a += x; a *= 2; return a; }, 0));
  console.log(xs.reduce((a: int[], x) => { a.push(x * 2); return a; }, []).join());
  console.log([...xs].map(x => x + 1).reduce((a: int[], x, i) => { if (i > 0) a.push(x); return a; }, []).join());
  const r = xs.reduce((m, x) => { m.set(odd(x), (m.get(odd(x)) ?? 0) + x); return m; }, new Map<int, int>());
  console.log(r.get(0) ?? 0, r.get(1) ?? 0);
  try { const s = [1, 99].reduce((m: Record<string, int>, x) => { m[\`k\${odd(x)}\`] = x; return m; }, {}); console.log(Object.keys(s).join()); } catch (e) { console.log((e as Error).message); }
  const nested = xs.reduce((a: Record<string, Record<string, int>>, x) => { (a[\`p\${x % 2}\`] ??= {})[\`v\${x}\`] = x; return a; }, {});
  console.log(JSON.stringify(nested));
  console.log(["a", "b"].reduce((s, x) => { s += x; return s; }, "-"));
}
run();
`);
  }, 120_000);

  it("reads and changes nested values", async () => {
    await same("nested", `interface Cell { v: int; tags: string[] }
function touch(r: Record<string, Cell>, k: string): void { if (!r[k]) r[k] = { v: 0, tags: [] }; r[k].v += 1; r[k].tags.push(k); }
function longest(r: Record<string, string[]>): int { let n = 0; for (const k of Object.keys(r)) { if (r[k].length > n) n = r[k].length; } return n; }
function run(): void {
  let r: Record<string, Cell> = {}; touch(r, "a"); touch(r, "a"); touch(r, "7");
  console.log(JSON.stringify(r), r["a"].tags.map(t => t + "!").join());
  console.log(longest({ a: ["x"], b: ["y", "z"] }), r["zz"] === undefined, r["a"] !== undefined, !r["a"], r["a"]?.tags[0]);
  for (const t of r["a"].tags) console.log(t);
  let g: Record<string, int[][]> = { a: [[1], [2]] }; g["a"][1].push(5); g["a"][0][0] = 8; g.a[1][0] += 3; console.log(JSON.stringify(g));
  const k = "a"; const first = g[k][0]; console.log(first.length, g[k].length);
  let deep: Record<string, Record<string, int[]>> = {}; ((deep["x"] ??= {})["y"] ??= []).push(3); console.log(JSON.stringify(deep));
}
run();
`);
  }, 120_000);
});
