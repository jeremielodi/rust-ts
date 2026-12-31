// outer: for (...) { ... continue outer; } (src/labels.ts), compared with Node.js.
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);
const twice = (jump: string) => `outer: for (const x of [1, 2]) { for (const y of [1, 2]) { if (x === y) ${jump}; console.log(x, y); } }`;

describe("labels: the generated code", () => {
  it("uses the labels of Rust", () => {
    const code = rust(twice("continue outer"));
    expect(code).toContain("'outer: for x in");
    expect(code).toContain("continue 'outer;");
    expect(rust(twice("break outer"))).toContain("break 'outer;");
  });

  it("leaves out a label that changes nothing", () => {
    const code = rust("one: for (const x of [1, 2]) { if (x === 1) continue one; console.log(x); }");
    expect(code).not.toContain("'one");
  });

  it("renames a label that Rust does not accept", () => {
    expect(rust(twice("break outer").replaceAll("outer", "loop"))).toContain("'loop_loop: for x in");
  });

  it("knows that an endless loop does not end", () => {
    const body = (inner: string) => `function f(): int { let n = 0; top: while (true) { while (true) { n++; if (n > 5) return n; if (n > 3) ${inner}; } } }\nconsole.log(f());`;
    expect(() => compile(body("continue top"))).not.toThrow();
    expect(() => compile(body("break top"))).toThrow("on every path");
  });

  it.each([
    ["block: { console.log(2); break block; }", "a label names a loop"],
    ["a: for (const x of [1]) { for (const y of [2]) { try { break a; } finally { console.log(y); } } }", "break in a try with finally is not supported"],
    ["function* g(): Generator<int> { yield 1; }\na: for (const x of [1, 2]) { for (const y of g()) { if (y === 1) continue a; } }", ""],
  ])("handles %s", (code, message) => {
    if (message) expect(() => compile(code)).toThrow(message);
    else expect(() => compile(code)).not.toThrow();
  });
});

const ALL = String.raw`
outer: for (let i = 0; i < 4; i++) { for (let j = 0; j < 4; j++) { if (j === 2) continue outer; if (i === 2) break outer; console.log(i, j); } console.log("never"); }
rows: for (const row of [[1, 2], [3, -1, 4], [5]]) { for (const c of row) { if (c < 0) continue rows; } console.log("ok", row.length); }
let n = 0; a: while (true) { n++; b: while (true) { n += 2; if (n > 20) break a; if (n % 2 === 0) continue a; if (n > 9) break b; } n++; } console.log(n);
let k = 0; again: do { k++; for (const x of [1, 2, 3]) { if (x === 2) continue again; console.log("k", k, x); } } while (k < 3); console.log(k);
function find(grid: string[][], what: string): string { let at = "none"; search: for (let y = 0; y < grid.length; y++) for (let x = 0; x < grid[y].length; x++) if (grid[y][x] === what) { at = x + ":" + y; break search; } return at; }
console.log(find([["a", "b"], ["c", "d"]], "d"), find([["a"]], "z"));
function classify(xs: string[]): int { let seen = 0; each: for (const x of xs) { switch (x) { case "stop": break each; case "skip": continue; case "one": seen++; break; default: seen += 10; } seen += 100; } return seen; }
console.log(classify(["one", "skip", "two", "stop", "one"]));
let tries = 0; retry: for (let i = 0; i < 5; i++) { for (const m of ["x", "y"]) { try { tries++; if (i === 1) throw new Error("bad"); if (i === 3) break retry; if (m === "y") continue retry; } catch (e) { console.log((e as Error).message, i); continue retry; } } } console.log(tries);
class Item { constructor(public name: string, public tags: string[]) {} }
const items = [new Item("a", ["p", "q"]), new Item("b", ["r"]), new Item("c", ["q"])]; let kept: Item[] = [];
scan: for (const it of items) { for (const t of it.tags) { if (t === "q") continue scan; } kept.push(it); } console.log(kept.map(i => i.name).join());
function primes(max: int): int[] { let out: int[] = []; next: for (let p = 2; p <= max; p++) { for (const q of out) { if (q * q > p) break; if (p % q === 0) continue next; } out.push(p); } return out; } console.log(primes(40).join());
lone: for (const x of [1, 2]) { if (x === 1) continue lone; console.log(x); }
let s = ["m", "n"]; loop: while (s.length > 0) { const top = s.pop()!; for (const z of ["m"]) { if (z === top) break loop; } console.log("pop", top); } console.log(s.length);
function* gen(): Generator<int> { up: for (let i = 0; i < 4; i++) { for (let j = 0; j < 3; j++) { if (j === i) continue up; yield i * 10 + j; } } } console.log([...gen()].join());
function pick(m: Map<string, int[]>): string { let r = "-"; all: for (const [key, vs] of m) { for (const v of vs) { if (v === 3) { r = key; break all; } } } return r; } console.log(pick(new Map<string, int[]>([["a", [1]], ["b", [2, 3]], ["c", [3]]])));
function forever(): int { let c = 0; top: while (true) { while (true) { c++; if (c > 5) return c; if (c % 2 === 0) continue top; } } } console.log(forever());
function sw(xs: string[]): int { let i = 0; while (true) { switch (xs[i]) { case "a": i++; break; case "b": return i; default: i += 2; } } } console.log(sw(["a", "z", "q", "b"]));
`;
const VALUES = `
function* g(): Generator<int> { try { yield 1; yield 2; yield 3; } finally { console.log("closed"); } }
a: for (const y of g()) { for (const x of [1, 2]) { if (y === 2) break a; if (x === 2) continue a; console.log(y, x); } }
let list = ["p", "q"]; w: for (const n of list) { let own = n + "!"; for (const c of ["x", "q"]) { if (c === n) continue w; own += c; } console.log(own, n); } console.log(list.length);
`;

describe.skipIf(!hasRustc())("labels: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-labels-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  it.each([["example", ""], ["all", ALL], ["values", VALUES]])("%s", async (name, source) => {
    const file = name === "example" ? "examples/labels.ts" : join(dir, name + ".ts");
    if (source) writeFileSync(file, source);
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file]);
    const native = await run(process.execPath, ["--import", "tsx", "src/index.ts", "run", file]);
    expect(native.stderr).not.toContain("warning");
    expect(native.stdout.replace(/\r/g, "").split("\n")).toEqual(node.stdout.replace(/\r/g, "").split("\n"));
  }, 300_000);
});
