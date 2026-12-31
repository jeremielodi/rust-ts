// x ??= value, ||= and &&= (src/assignedDefaults.ts), do...while (src/doWhile.ts), compared with Node.js.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);
const using = (code: string) => `interface P { n?: int; s: string }
function next(): int { return 1; }
function one(p: P): P { return p; }
function f(p: P, a: int, b: int): void {
  let q = { ...p }; let i = a;
  ${code}
  console.log(q.s, i, b);
}
console.log(1);
`;

describe("assigned defaults and do...while: the generated code", () => {
  it.each([
    ["q.n ??= next();", "if q.n.is_none() {"],
    ['q.s ||= "x";', "if q.s.is_empty() {"],
    ["i &&= i + 1;", "if i != 0 {"],
    ["do { i++; } while (i < b);", "if !(i < b) { break; }"],
    ["do { i++; if (i === 3) continue; } while (i < b);", "break 'step_1;"],
    ["do { const b = i; i += b; } while (b > i);", "        {\n            let b = i;"],
    ["do { i++; if (i > 3) break; } while (true);", "loop {\n        i += 1;"],
  ])("%s", (code, expected) => {
    expect(rust(using(code))).toContain(expected);
  });

  it("accepts a function that ends with an endless loop", () => {
    expect(() => compile("function f(): int { let k = 0; while (true) { k++; if (k === 4) return k; } }\nconsole.log(f());")).not.toThrow();
    expect(() => compile("function f(): int { let k = 0; while (true) { k++; if (k === 4) break; } }\nconsole.log(f());")).toThrow("on every path");
    expect(() => compile("function f(): int { let k = 0; do { k++; if (k === 4) return k; } while (k < 9); }\nconsole.log(f());")).toThrow("on every path");
  });

  it.each([
    ["one(q).n ??= 1;", "the target of ??= is written without a call"],
    ["const z = (i ||= 1); console.log(z);", "`||=` is a statement in rust-ts"],
  ])("refuses %s", (code, message) => {
    expect(() => compile(using(code))).toThrow(message);
  });
});

const DEFAULTS = `interface Opts { limit?: int; name: string; tags?: string[]; ratio?: double }


function next(): int { return 10; }
function fill(o: Opts): Opts { let p = { ...o }; p.limit ??= next(); p.name ||= "guest"; p.tags ??= ["none"]; p.ratio ??= 1.5; return p; }
const a = fill({ name: "" }); console.log(a.limit ?? -1, a.name, (a.tags ?? []).join(), a.ratio ?? 0.0);
const b = fill({ name: "x", limit: 0, tags: [], ratio: 0.0 }); console.log(b.limit ?? -1, b.name, (b.tags ?? []).length, b.ratio ?? 9.0);
let total = 0; total &&= total + 5; console.log(total); total ||= 7; total &&= total + 5; console.log(total);
let first: string | undefined = undefined; for (const w of ["a", "b"]) first ??= w; console.log(first ?? "?");
class Cache { value?: int; hits: int = 0; get2(): int { this.value ??= next(); this.hits++; return this.value; } }
let c = new Cache(); console.log(c.get2(), c.get2(), c.hits);
let r: Record<string, int> = {}; const k = "k"; r[k] ??= 3; r[k] ??= 4; r["z"] ??= 5; console.log(r[k] ?? 0, r["z"] ?? 0);
function len(s: string | undefined): int { let t = s; t ??= "four"; return t.length; } console.log(len(undefined), len("ab"));
let ok = false; ok ||= a.name !== ""; ok &&= a.name === ""; console.log(ok);
`;
const LOOPS = `let n = 100; do { n = n - 45; } while (n > 10); console.log(n);
let i = 0; do { i++; if (i === 2) continue; if (i > 5) break; console.log("i", i); } while (i < 8); console.log(i);
do { console.log("once"); } while (false);
let x = 0; do { const x = 5; console.log(x); } while (x > 3); console.log(x);
function find(xs: int[], t: int): int { let j = 0; do { if (xs[j] === t) return j; j++; } while (j < xs.length); return -1; }
console.log(find([4, 5, 6], 6), find([4], 9));
function loop(): int { let k = 0; do { k++; if (k === 4) break; } while (true); return k; } console.log(loop());
function digits(v: int): string { let out = ""; let m = v; do { out = \`\${m % 10}\${out}\`; m = Math.trunc(m / 10); } while (m); return out; } console.log(digits(0), digits(9070));
let y = 0; do { let z = 0; do { z++; if (z === 2) continue; y += z; } while (z < 3); } while (y < 10); console.log(y);
let q = [3, 2, 1]; let got: int | undefined; do { got = q.pop(); console.log(got ?? -1); } while (got !== undefined && got < 3);
function* gen(): Generator<int> { let g = 0; do { yield g; g++; if (g === 2) continue; } while (g < 4); } console.log([...gen()].join());
let t = 0; do { t++; try { if (t < 3) throw new Error("no"); console.log("yes", t); } catch (e) { console.log((e as Error).message); continue; } } while (t < 4);
let u = 0; do u++; while (u < 3); console.log(u);
do { u++; break; } while (u < 100); console.log(u);
`;
const ENDLESS = `function f(): int { let k = 0; while (true) { k++; if (k === 4) return k; } }
console.log(f());
`;

describe.skipIf(!hasRustc())("assigned defaults and do...while: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-small-forms-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  it.each([["example", ""], ["defaults", DEFAULTS], ["loops", LOOPS], ["endless", ENDLESS]])("%s", async (name, source) => {
    const file = name === "example" ? "examples/smallForms.ts" : join(dir, name + ".ts");
    if (source) writeFileSync(file, source);
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file]);
    const native = compileAndRun(source || readFileSync(file, "utf8"));
    expect(native).toMatchObject({ code: 0, warnings: "" });
    expect(native.stdout.replace(/\r/g, "").split("\n")).toEqual(node.stdout.replace(/\r/g, "").split("\n"));
  }, 300_000);
});
