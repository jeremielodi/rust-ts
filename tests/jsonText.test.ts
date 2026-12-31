// JSON.stringify (src/codegen/jsonText.ts), compared with Node.js on programs and on random values.
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);
const using = (code: string) => `type U = { k: "a"; n: int } | { k: "b" };
class C { x: int = 1; }
interface P { id: int; note?: string }
function f(p: P, ps: P[], o: int | undefined, m: Map<string, int>, u: U, c: C, b: bigint, n: int, t: string): void {
  console.log(${code});
}
console.log(1);
`;

describe("JSON.stringify: the generated code", () => {
  it.each([
    ["JSON.stringify(p)", "crate::rust_ts_json_text(&p)"],
    ["JSON.stringify(ps, null, 2)", 'crate::rust_ts_json_lines(&ps, "  ")'],
    ["JSON.stringify(ps, undefined, '\\t')", 'crate::rust_ts_json_lines(&ps, "\\t")'],
    ["JSON.stringify(p, null, 0)", "crate::rust_ts_json_text(&p)"],
    ["JSON.stringify(p, null, 20)", 'crate::rust_ts_json_lines(&p, "          ")'],
    ["JSON.stringify(p, null, n)", '" ".repeat(n.max(0).min(10) as usize)'],
    ["JSON.stringify({ id: n })", 'crate::rust_ts_json_text(&serde_json::json!({ "id": n }))'],
    ["JSON.stringify(ps.map(p => ({ id: p.id })))", 'serde_json::json!({ "id": p.id })'],
  ])("%s", (code, expected) => {
    expect(rust(using(code))).toContain(expected);
  });

  it.each([
    ["JSON.stringify(o)", "gives undefined for an absent value"],
    ["JSON.stringify(m)", "turns a Map or a Set into {}"],
    ["JSON.stringify(u)", "JSON.stringify expects primitives, arrays, object literals or local data interfaces"],
    ["JSON.stringify({ c })", "JSON.stringify expects primitives"],
    ["JSON.stringify(b)", "JSON.stringify expects primitives"],
    ["JSON.stringify(p, null, t)", "is an integer or a string literal"],
    ["JSON.stringify(p, (k, v) => v)", "the replacer of JSON.stringify is not supported"],
    ["JSON.stringify()", "expects a value and an indentation"],
  ])("refuses %s", (code, message) => {
    expect(() => compile(using(code))).toThrow(message);
  });
});

const VALUES = `interface Tag { label: string; weight: double }
interface User { id: int; name: string; tags: Tag[]; note?: string; ok: boolean; pair: [int, string]; big: long }
const u: User = { id: 1, name: "Zoé \\"q\\" \\\\ \\n\\t\\u0001 \\u2028 😀 </b>", tags: [{ label: "a", weight: 1.0 }, { label: "b", weight: 0.1 }], ok: true, pair: [2, "x"], big: 9007199254740991 };
console.log(JSON.stringify(u));
console.log(JSON.stringify(u, null, 2));
console.log(JSON.stringify([1, 2, 3]), JSON.stringify("a\\"b"), JSON.stringify(1.5), JSON.stringify(true), JSON.stringify(3));
console.log(JSON.stringify({ id: u.id, name: "n", nested: { a: [1, 2], b: {} }, list: [] }));
console.log(JSON.stringify({ z: 1, a: u.note, b: u.tags }));
const xs: double[] = [0.0, -0.0, 1e21, 1e-7, 123456789012345680.0, 1.7976931348623157e308, 5e-324, 0.000123, 0.00001, 100.0, NaN, Infinity, 1e15, 1e16, 999999999999999.9];
console.log(JSON.stringify(xs));
const r = Object.fromEntries(u.tags.map(t => [t.label, t.weight]));
console.log(JSON.stringify(r), JSON.stringify(r, null, "\\t"));
const empty: int[] = [];
console.log(JSON.stringify({ empty, o: {} }, null, 4));
for (const n of [0, 1, 12, -3]) console.log(JSON.stringify(u.tags, null, n));
console.log(JSON.stringify(u.tags, null, "--------------x"), JSON.stringify(u.tags, undefined, ""));
const text = JSON.stringify(u);
const back: User = JSON.parse(text);
console.log(back.name === u.name, back.tags.length, JSON.stringify(back) === text);
const opts: User[] = [u, { ...u, note: "hi" }];
console.log(JSON.stringify(opts.map(o => ({ id: o.id, note: o.note }))));
console.log(JSON.stringify({ ...u.tags[0], extra: 1 }));
console.log(JSON.stringify(new Date(0)), JSON.stringify({ at: new Date(86400000) }));
function dump(v: User): string { return JSON.stringify(v).slice(0, 12); }
console.log(dump(u), \`x\${JSON.stringify(u.pair)}\`, JSON.stringify(u.name).length);
`;
const LISTS = `interface Item { id: int; name: string; price: double; tags: string[]; note?: string; at: Date }
let items: Item[] = [
  { id: 1, name: "pen", price: 1.5, tags: ["a"], at: new Date(0) },
  { id: 2, name: "ink", price: 20.0, tags: [], note: "blue", at: new Date(1700000000000) },
];
console.log(JSON.stringify(items.map(i => ({ id: i.id, tags: i.tags.map(t => ({ t })) }))));
console.log(JSON.stringify({ total: items.length, items: items.map(i => ({ ...i, price: i.price * 2.0 })) }, null, 2));
console.log(JSON.stringify(items.map(i => { const label = i.name + "!"; return { label, n: i.tags.length }; })));
console.log(JSON.stringify(items.filter(i => i.price > 2.0).map(i => i.name)));
console.log(JSON.stringify(items.map(i => i.note)), JSON.stringify(items[0]));
const m = new Map<string, int>([["x", 1], ["y", 2]]);
console.log(JSON.stringify([...m.entries()]), JSON.stringify(Object.fromEntries(m)), JSON.stringify([...m.keys()]));
function body(i: Item): string { return JSON.stringify({ id: i.id, note: i.note, nested: { price: i.price } }); }
for (const i of items) console.log(body(i));
const key = JSON.stringify([1, 2]); const cache = new Map<string, int>([[key, 3]]); console.log(cache.get(JSON.stringify([1, 2])) ?? 0);
if (JSON.stringify(items[0].tags) !== JSON.stringify(items[1].tags)) console.log("different");
const copy: Item[] = items.slice(); items.push({ id: 3, name: "x", price: 0.0, tags: [], at: new Date(NaN) }); console.log(JSON.stringify(items).length, copy.length);
console.log(JSON.stringify(items[2]));
const s = "text"; console.log(JSON.stringify(s) + JSON.stringify(s.length) + JSON.stringify(items.length > 2) + JSON.stringify(\`t\${s}\`));
`;

/** Doubles of every size and texts with the characters that JSON escapes, always the same ones. */
function random(): string {
  let seed = 7;
  const next = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const doubles = Array.from({ length: 1500 }, (_, i) => (i % 2 ? next() * 10 ** Math.floor(next() * 600 - 300) : Math.round(next() * 1e9) / 10 ** Math.floor(next() * 9)) * (next() < 0.5 ? -1 : 1));
  const chars = [0, 8, 9, 10, 12, 13, 31, 34, 39, 47, 92, 127, 128, 0xe9, 0x2028, 0xfeff, 0xffff, 0x1f600];
  const texts = Array.from({ length: 500 }, () => Array.from({ length: Math.floor(next() * 10) }, () => String.fromCodePoint(chars[Math.floor(next() * chars.length)]!)).join(""));
  return `const xs: double[] = JSON.parse(${JSON.stringify(JSON.stringify(doubles))});
const ss: string[] = JSON.parse(${JSON.stringify(JSON.stringify(texts))});
for (const x of xs) console.log(JSON.stringify(x));
for (const s of ss) console.log(JSON.stringify(s));
console.log(JSON.stringify({ xs, ss }).length);
`;
}

describe.skipIf(!hasRustc())("JSON.stringify: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-json-text-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  it.concurrent.each([["example", ""], ["values", VALUES], ["lists", LISTS], ["random", random()]])("prints what Node.js prints: %s", async (name, source) => {
    const file = source ? join(dir, name + ".ts") : "examples/jsonText.ts", exe = join(dir, name + ".exe");
    if (source) writeFileSync(file, source);
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file]);
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", file, "--dev", "-o", exe]);
    expect(build.stderr).not.toContain("warning:");
    const native = await run(exe);
    expect(native.stdout.replace(/\r/g, "")).toBe(node.stdout.replace(/\r/g, ""));
    expect(native.stdout.length).toBeGreaterThan(200);
  }, 240_000);
});
