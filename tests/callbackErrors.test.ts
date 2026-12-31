// Errors thrown in array callbacks that a try catches (src/codegen/fallibleCallbacks.ts).
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);

const CHECK = `function check(n: int): int { if (n < 0) throw new Error("negative"); return n; }
`;

describe("errors of callbacks: the generated code", () => {
  it("stays an iterator chain when no try can catch them", () => {
    const code = rust(CHECK + "const xs = [1, 2];\nconsole.log(xs.map(x => check(x)).length, xs.some(x => check(x) > 1));");
    expect(code).toContain(".map(");
    expect(code).toContain(".any(");
    expect(code).not.toContain("RustTsError");
  });

  it("keeps the chain of a callback that cannot throw, in a try too", () => {
    const code = rust(CHECK + "const xs = [1, 2];\ntry { console.log(check(1), xs.map(x => x * 2).join()); } catch { console.log(0); }");
    expect(code).toContain(".map(");
  });

  it("writes a loop that the error can leave", () => {
    const code = rust(CHECK + "function all(xs: int[]): int[] { return xs.map(x => check(x)); }\ntry { console.log(all([1]).length); } catch { console.log(0); }");
    expect(code).toContain("let mut mapped: Vec<i32> = Vec::with_capacity(xs.len());");
    expect(code).toContain("for &x in xs.iter() {");
    expect(code).toContain("mapped.push(check(x)?);");
  });
});

describe("errors of callbacks: refused programs", () => {
  const callback = "an error thrown in a callback cannot be caught yet";
  const kept = "an error thrown in an arrow function kept in a variable cannot be caught yet";
  it.each([
    ["sort", "let xs = [2, 1];\ntry { xs.sort((a, b) => check(a) - b); } catch { console.log(0); }", callback],
    ["sort in a function called in a try", "function f(): int { let xs = [2, 1]; xs.sort((a, b) => check(a) - b); return 1; }\ntry { console.log(f()); } catch { console.log(0); }", callback],
    ["an iterator chain", "const xs = [2, 1];\ntry { console.log(xs.values().map(x => check(x)).toArray().length); } catch { console.log(0); }", callback],
    ["a Map", "const m = new Map<string, int>([[\"a\", 1]]);\ntry { m.forEach(v => { check(v); }); } catch { console.log(0); }", callback],
    ["a function of the program", "function apply(f: (n: int) => int): int { return f(-1); }\ntry { console.log(apply(n => check(n))); } catch { console.log(0); }", callback],
    ["a kept arrow", "const g = (n: int): int => check(n);\ntry { console.log(g(1)); } catch { console.log(0); }", kept],
    ["a kept arrow in a function called in a try", "function f(k: int): int { const g = (n: int): int => check(n + k); return g(1); }\ntry { console.log(f(1)); } catch { console.log(0); }", kept],
  ])("%s", (_, source, message) => {
    expect(() => rust(CHECK + source)).toThrow(message);
  });

  it("accepts a kept arrow that cannot throw, or whose errors reach no try", () => {
    expect(() => rust("const k = 2;\nconst g = (n: int): int => n * k;\ntry { console.log(g(1)); } catch { console.log(0); }")).not.toThrow();
    expect(() => rust(CHECK + "const g = (n: int): int => check(n);\nconsole.log(g(1));")).not.toThrow();
    expect(() => rust(CHECK + "function f(): int { let xs = [2, 1]; xs.sort((a, b) => check(a) - b); return 1; }\nconsole.log(f());")).not.toThrow();
  });
});

const PROGRAMS: Record<string, string> = {
  numbers: `function check(n: int): int { if (n < 0) throw new Error("negative " + n); return n * 2; }
function even(n: int): boolean { if (n === 13) throw new RangeError("unlucky"); return n % 2 === 0; }
function all(xs: int[]): string {
  const a = xs.map(check);
  const b = xs.map(x => check(x) + 1);
  const c = xs.filter(even);
  const d = xs.filter((x, i) => even(x) && i > 0);
  const f = xs.find(x => even(x) && x > 2);
  const g = xs.findIndex(even);
  const g2 = xs.findIndex((x, i) => even(x) && i > 1);
  const h = xs.some(even), k = xs.every(x => even(x)), k2 = xs.every(x => check(x) > 0);
  const r = xs.reduce((t, x) => t + check(x), 100);
  const r2 = xs.reduce((t, x, i) => { const y = check(x); return t + y * i; });
  const l = xs.findLast(even), m = xs.findLastIndex(x => even(x)), n = xs.reduceRight((t, x) => t * 2 + check(x), 1);
  let total = 0;
  xs.forEach(x => { total += check(x); });
  xs.forEach((x, i) => { if (even(x)) total -= i; });
  return [a.join(), b.join(), c.join(), d.join(), \`\${f ?? -1} \${g} \${g2} \${h} \${k} \${k2} \${r} \${r2} \${l ?? -1} \${m} \${n} \${total}\`].join("|");
}
const lists: int[][] = [[1, 2, 3, 4], [2, 4, 6], [1, 13, 2], [2, 13], [1, -1, 2], [5]];
for (const xs of lists) { try { console.log(all(xs)); } catch (e) { console.log(String(e)); } }
let seen = 0;
try { lists[0].forEach(x => { seen += x; if (x === 3) throw new Error("stop"); }); } catch (e) { console.log(String(e), seen); }
try { console.log(lists[0].filter(x => check(x) > 2).map(x => check(x - 2)).reduce((a, b) => a + b, 0)); } catch (e) { console.log(String(e)); }
try { console.log(lists[4].filter(x => check(x) > 2).map(x => x + 1).length); } catch (e) { console.log(String(e)); }
try { console.log(lists.map(l => l.map(check).join("+")).join(" ")); } catch (e) { console.log(String(e)); }
try { console.log(lists.map(l => l.some(even) ? 1 : 0).join()); } catch (e) { console.log(String(e)); }
try { for (const y of lists[0].map(x => check(x - 2))) console.log(y); } catch (e) { console.log(String(e)); }
try { const e0: int[] = []; console.log(e0.map(check).length, e0.every(even), e0.some(even), e0.find(even) === undefined); } catch { console.log("no"); }
console.log(lists[0].map(check).join());
function found(xs: int[]): int { const found = 7; let kept = 0; const z = xs.find(x => check(x) === found - 1); const q = xs.filter(x => check(x) > kept); return (z ?? 0) + q.length; }
try { console.log(found(lists[0]), found(lists[4])); } catch (e) { console.log(String(e)); }
try { console.log(lists[0].filter(x => { const y = x + 1; return check(y) > 4; }).join(), lists[0].every(x => { const y = x; return check(y) > 1; })); } catch { console.log("no"); }
`,
  objects: `interface User { id: int; name: string; tags: string[]; }
class Store {
  users: User[] = [];
  seen: string[] = [];
  valid(u: User): boolean { if (u.name === "") throw new TypeError("no name for " + u.id); return true; }
  add(names: string[]): void { names.forEach((n, i) => { if (n === "bad") throw new Error("bad at " + i); this.users.push({ id: this.users.length + 1, name: n, tags: [n + "!"] }); this.seen.push(n); }); }
  names(): string[] { return this.users.filter(u => this.valid(u)).map(u => u.name.toUpperCase()); }
  find(id: int): User { const u = this.users.find(u => { if (id > 90) throw new RangeError("id " + id); return u.id === id; }); if (u === undefined) throw new Error("none " + id); return u; }
}
let s = new Store();
for (const names of [["ann", "bob"], ["cid", "bad", "dan"], [""]]) { try { s.add(names); console.log(s.names().join()); } catch (e) { console.log(String(e), s.users.length); } }
console.log(s.seen.join());
for (const id of [2, 50, 99]) { try { console.log(s.find(id).name); } catch (e) { console.log(String(e)); } }
function parse(t: string): int { const n = t.length; if (n > 3) throw new Error("long " + t); return n; }
const words = ["a", "bb", "ccc", "dddd"];
try { console.log(words.slice(0, 3).map(parse).join(), words.map(w => parse(w)).join()); } catch (e) { console.log(String(e)); }
try { const w = words.filter(w => parse(w) > 1); console.log(w.join()); } catch (e) { console.log(String(e)); }
try { const w = words.slice(0, 3).filter((w, i) => parse(w) > 1 && i > 0); console.log(w.join()); } catch (e) { console.log(String(e)); }
try { const u = s.users.find(u => parse(u.name) > 2); console.log(u?.name ?? "-", u?.tags[0] ?? "-"); } catch (e) { console.log(String(e)); }
try { console.log(s.users.find(u => parse(u.name) > 2)?.name ?? "none"); console.log(s.users.find(u => parse(u.name) > 2)!.tags.length); } catch (e) { console.log(String(e)); }
try { const long = words.reduce((a, w) => parse(w) > parse(a) ? w : a, ""); console.log(long); } catch (e) { console.log(String(e)); }
try { const m = words.slice(0, 3).reduce((a, w) => a + parse(w) + w); console.log(m); } catch (e) { console.log(String(e)); }
try { const us = s.users.map(u => { s.valid(u); const c: User = { id: u.id, name: u.name + "?", tags: u.tags }; return c; }); console.log(us.length); } catch (e) { console.log(String(e)); }
const grid = [[1, 2], [3, 40]];
try { grid.forEach((row, y) => row.forEach((v, x) => { if (v > 9) throw new Error(\`\${x},\${y}\`); console.log(v); })); } catch (e) { console.log(String(e)); }
try { try { words.forEach(w => { parse(w); }); } finally { console.log("fin"); } } catch (e) { console.log(String(e)); }
function safe(w: string): int { try { return parse(w); } catch { return -1; } }
const r = words.map(w => safe(w));
console.log(r.join());
`,
  interfaces: `interface Shape { area(): int; }
class Sq implements Shape { s: int; constructor(s: int) { if (s > 9) throw new Error("size " + s); this.s = s; } area(): int { if (this.s === 0) throw new Error("flat"); return this.s * this.s; } }
class Dot implements Shape { n: int = 1; area(): int { return this.n; } }
function make(k: int): Shape { if (k < 0) return new Dot(); return new Sq(k); }
function total(ks: int[]): int { const shapes: Shape[] = ks.map(k => make(k)); return shapes.reduce((t, s) => t + s.area(), 0); }
for (const ks of [[1, -1, 3], [2, 10], [0]]) { try { console.log(total(ks)); } catch (e) { console.log(String(e)); } }
try { const sq = [1, 2].map(k => new Sq(k)); console.log(sq.filter(q => q.area() > 1).length, sq.length); } catch (e) { console.log(String(e)); }
try { const shapes: Shape[] = [new Sq(0), new Dot()]; console.log(shapes.some(s => s.area() > 0)); } catch (e) { console.log(String(e)); }
function pick(xs: string[], id: string): string { return xs.map(x => { if (x === id) throw new Error("dup " + x); return x; }).join(); }
try { console.log(pick(["a"], "b"), pick(["a", "b"], "b")); } catch (e) { console.log(String(e)); }
const big = ["12", "x"];
try { console.log(big.map(t => BigInt(t)).length); } catch (e) { console.log(String(e)); }
try { const vals: int[][] = ["[1,2]", "[3"].map(t => { const v: int[] = JSON.parse(t); return v; }); console.log(vals.length); } catch (e) { console.log((e as Error).name); }
`,
  async: `class Repo { rows: string[] = ["a", "bb"]; async all(): Promise<string[]> { return this.rows; } }
function len(t: string): int { if (t === "bb") throw new Error("bad row " + t); return t.length; }
async function load(r: Repo, skip: boolean): Promise<int> { const rows = await r.all(); const n = rows.filter(x => !skip || x !== "bb").map(x => len(x)); return n.reduce((a, b) => a + b, 0); }
async function twice(xs: int[]): Promise<int[]> { return await Promise.all(xs.map(async (x) => { return x * 2; })); }
export async function main(): Promise<void> {
  const r = new Repo();
  for (const skip of [true, false]) { try { console.log(await load(r, skip)); } catch (e) { console.log(String(e)); } }
  try { const d = await twice([1, 2]); console.log(d.join()); d.forEach(x => { if (x > 3) throw new RangeError("big " + x); console.log(x); }); } catch (e) { console.log(String(e)); }
}
`,
};

describe.skipIf(!hasRustc())("errors of callbacks: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-callback-errors-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it.concurrent.each(["example", ...Object.keys(PROGRAMS)])("prints what Node.js prints: %s", async name => {
    const own = join(dir, name), exe = join(own, "main.exe");
    mkdirSync(own);
    const main = name === "example" ? "examples/callbackErrors.ts" : join(own, "main.ts");
    if (name !== "example") writeFileSync(main, PROGRAMS[name]!);
    const launcher = name === "async" ? ["examples/async/run.mjs"] : [];
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", ...launcher, main]);
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", main, "--dev", "-o", exe]);
    expect(build.stderr).not.toContain("warning:");
    const native = await run(exe);
    expect(native.stdout.replace(/\r/g, "")).toBe(node.stdout.replace(/\r/g, ""));
    expect(native.stdout.length).toBeGreaterThan(20);
  }, 240_000);
});
