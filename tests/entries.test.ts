// Lists of [key, value] pairs (src/entryPairs.ts, src/codegen/entries.ts), forEach on a Map and a Set
// (src/codegen/collectionLoops.ts) and Array.isArray (src/codegen/arrayTest.ts), compared with Node.js.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);
const using = (code: string) => `interface P { id: int; name: string; n: int; x: double }
type U = { kind: "a"; list: int[] } | { kind: "b" };
function f(ps: P[], ns: int[], m: Map<string, int>, r: Record<string, int>, s: Set<string>, o: int[] | undefined, u: U): void {
${code}
}
console.log(1);
`;

describe("entries, forEach and Array.isArray: the generated code", () => {
  it.each([
    ["const o2 = Object.fromEntries(ps.map(p => [p.name, p.n])); console.log(o2);", "ps.iter().map(|p| (p.name.clone(), p.n)).collect::<crate::RustTsRecord<_>>()"],
    ["const o2 = Object.fromEntries(ps.map(p => [p.id, p.n])); console.log(o2);", ".map(|(key, value)| (key.to_string(), value)).collect::<crate::RustTsRecord<_>>()"],
    ["const m2 = new Map(ps.map(p => [p.id, p.name])); console.log(m2.size);", "let m2: HashMap<i32, String> = ps.iter().map(|p| (p.id, p.name.clone())).collect::<HashMap<_, _>>();"],
    ["const e = ps.map(p => [p.name, p.n] as const); console.log(e.length);", "(p.name.clone(), p.n)"],
    ["console.log(new Set(s).size);", "s.iter().cloned().collect::<HashSet<_>>()"],
    ["console.log(new Set(m.keys()).size);", "m.keys().cloned().collect::<HashSet<_>>()"],
    ["m.forEach((n, k) => console.log(k, n));", "m.iter().for_each(|(k, &n)| {"],
    ["m.forEach(n => console.log(n));", "m.values().for_each(|&n| {"],
    ["m.forEach((_, k) => console.log(k));", "m.keys().for_each(|k| {"],
    ["s.forEach(x => console.log(x));", "s.iter().for_each(|x| {"],
    ["console.log(Array.isArray(ns), Array.isArray(r));", '"true false"'],
    ["if (Array.isArray(o)) console.log(o.length);", "if let Some(o) = &o {"],
    ["if (!Array.isArray(o)) console.log(0);", "if o.is_none() {"],
  ])("%s", (code, expected) => {
    expect(rust(using(code))).toContain(expected);
  });

  it.each([
    ["console.log(Object.fromEntries(ns));", "needs a list of [key, value] pairs"],
    ["console.log(Object.fromEntries());", "takes one list of entries"],
    ["console.log(Object.fromEntries(ps.map(p => [p.x, p.n])));", "must be strings or integers, not `f64`"],
    ['const o2: Record<string, string> = Object.fromEntries(ps.map(p => [p.name, p.n])); console.log(o2["a"]);', "mismatched types for the entries of Object.fromEntries"],
    ["let c = new Map(m); c.forEach((n, k) => { c.delete(k); });", "`c` is modified while it is iterated"],
    ["m.forEach((n, k, all) => console.log(n));", "takes the value and the key"],
    ["s.forEach((a, b) => console.log(a));", "takes the element"],
    ["m.forEach(async n => { console.log(n); });", "async callbacks are not supported yet"],
    ["console.log(Array.isArray(u));", "type is known at compile time, not `U`"],
    ["console.log(Array.isArray(ns.slice(1)));", "reads a variable or a field"],
  ])("refuses %s", (code, message) => {
    expect(() => compile(using(code))).toThrow(message);
  });
});

const ENTRIES = `interface User { id: int; name: string; age: int; tags: string[] }
const users: User[] = [
  { id: 3, name: "Zoé", age: 41, tags: ["a", "b"] },
  { id: 1, name: "Ali", age: 17, tags: [] },
  { id: 2, name: "Eve", age: 29, tags: ["b"] },
  { id: 1, name: "Ali", age: 18, tags: ["c"] },
];
const ages = Object.fromEntries(users.map(u => [u.name, u.age]));
for (const [k, v] of Object.entries(ages)) console.log(k, v);
const byId: Record<string, User> = Object.fromEntries(users.map(u => [u.id, u]));
console.log(Object.keys(byId).join(","));
console.log(byId["1"]?.age ?? -1);
const halves: Record<string, double> = Object.fromEntries(users.map(u => [u.name, 0.5]));
console.log(Object.values(halves).length);
const adults = Object.fromEntries(Object.entries(ages).filter(([, age]) => age >= 18));
console.log(Object.keys(adults).join(" "));
const doubled = Object.fromEntries(Object.entries(ages).map(([k, v]) => [k.toUpperCase(), v * 2]));
console.log(Object.entries(doubled).map(([k, v]) => \`\${k}=\${v}\`).join(";"));
const stock = new Map<string, int>([["pear", 4], ["apple", 9], ["fig", 0]]);
const asObject = Object.fromEntries(stock);
console.log(Object.keys(asObject).join(","), asObject["apple"] ?? 0);
const again = Object.fromEntries(stock.entries());
console.log(Object.keys(again).length);
const index = new Map(users.map(u => [u.id, u]));
console.log(index.size, index.get(1)?.age ?? 0);
const labels = new Map(users.map(u => [u.name, u.tags.length] as [string, int]));
console.log(labels.get("Zoé") ?? -1);
const flags = new Map(users.map(u => [u.name, u.age > 20] as const));
console.log(flags.get("Eve") ?? false);
const picked = new Map(users.map(u => { if (u.age > 20) return [u.name, "old"]; return [u.name, "young"]; }));
picked.forEach((v, k) => console.log(k, v));
let total = 0;
stock.forEach((count, name) => { if (count === 0) return; total += count; console.log(name, count); });
stock.forEach(count => { total += count; });
stock.forEach((_, name) => { console.log(name.length); });
console.log(total);
const seen = new Set(users.map(u => u.name));
seen.forEach(n => console.log(n));
let names: string[] = [];
seen.forEach(n => names.push(n));
console.log(names.join("|"));
let copy = new Map(stock);
copy.set("kiwi", 1);
console.log(copy.size, stock.size);
let twin = new Set(seen);
twin.add("Max");
console.log(twin.size, seen.size);
const keys = new Set(stock.keys());
console.log(keys.has("fig"));
function show(n: string): void { console.log("<" + n + ">"); }
seen.forEach(show);
seen.forEach(n => show(n));
`;
const LOOPS = `interface Box { items?: int[]; one: string; pair: [int, string] }
function count(items: int[] | undefined): int { return Array.isArray(items) ? items.length : 0; }
function first(b: Box): int { const list = Array.isArray(b.items) ? b.items : []; return list.length > 0 ? list[0] : -1; }
console.log(count([1, 2]), count(undefined));
console.log(first({ items: [7], one: "x", pair: [1, "a"] }), first({ one: "x", pair: [1, "a"] }));
const b: Box = { items: [4, 5], one: "x", pair: [1, "a"] };
if (Array.isArray(b.one)) console.log("never"); else console.log("a text");
if (Array.isArray(b.pair)) console.log("a pair");
if (!Array.isArray(b.items)) console.log("none");
if (Array.isArray(b.items) && b.items.length > 1) console.log("several");
console.log(Array.isArray(b.items), Array.isArray(b.one));
function check(n: int, name: string): void { if (n < 0) throw new Error("negative: " + name); console.log("ok", name); }
const m = new Map<string, int>([["a", 1], ["b", -1], ["c", 2]]);
try { m.forEach((n, k) => { check(n, k); }); } catch (e) { console.log((e as Error).message); }
const s = new Set<int>([1, 2, -3]);
try { s.forEach(n => check(n, "s")); } catch (e) { console.log((e as Error).message); }
function all(m: Map<string, int>): void { m.forEach((n, k) => { if (n === 1) return; check(n, k); }); }
try { all(m); } catch (e) { console.log((e as Error).message); }
class Stock { private items: Map<string, int> = new Map<string, int>(); add(k: string, n: int): void { this.items.set(k, n); } total(): int { let t = 0; this.items.forEach(n => { t += n; }); return t; } }
let st = new Stock(); st.add("x", 2); st.add("y", 5); console.log(st.total());
const groups = new Map<string, int[]>([["odd", [1, 3]], ["even", [2]]]);
groups.forEach((list, name) => { list.forEach(n => console.log(name, n)); });
console.log(new Map<string, int>([["z", 1]]).size, Object.keys(Object.fromEntries([["k", 1], ["10", 2], ["9", 3]])).join(","));
`;
const BUILT = `interface P { id: int; name: string; n: int }
const ps: P[] = [{ id: 1, name: "a", n: 3 }, { id: 2, name: "b", n: 4 }];
const m = new Map<string, int>([["q", 1], ["w", 2], ["e", 3], ["r", 4], ["t", 5], ["y", 6]]);
console.log([...new Set(m.keys())].join());
const c = new Set(m.values());
c.forEach(v => console.log(v));
const inv = new Map(Array.from(m).map(([k, v]) => [v, k]));
console.log(inv.get(4) ?? "none");
let r2: Record<string, P> = Object.fromEntries(ps.map(p => [\`k\${p.id}\`, p]));
r2["z"] = ps[0];
console.log(Object.keys(r2).length, r2["k2"]?.name ?? "");
function index(list: P[]): Record<string, int> { return Object.fromEntries(list.map(p => [p.name, p.n])); }
function byName(list: P[]): Map<string, P> { return new Map(list.map(p => [p.name, p])); }
console.log(Object.values(index(ps)).join(), byName(ps).get("b")?.n ?? 0);
const lists = Object.fromEntries(ps.map(p => [p.name, [p.n, p.n + 1]]));
for (const [k, v] of Object.entries(lists)) console.log(k, v.join("/"));
const objs = Object.fromEntries(ps.map(({ name, n }) => [name, n * 10]));
console.log(objs["a"] ?? 0);
const nested = new Map(ps.map(p => [p.name, new Map([[p.name, p.n]])]));
nested.forEach((inner, k) => inner.forEach((v, j) => console.log(k, j, v)));
const flat = Object.fromEntries(ps.flatMap(p => [[p.name, p.n], [p.name + "2", p.n * 2]]));
console.log(Object.keys(flat).join());
const env = Object.fromEntries("a=1&b=2".split("&").map(s => { const i = s.indexOf("="); return [s.slice(0, i), s.slice(i + 1)]; }));
console.log(env["b"] ?? "");
let n = 0; m.forEach(() => { n++; }); m.forEach((v, k) => { if (k > "r") { n += v; } else { n -= v; } }); console.log(n);
const sizes = new Map(ps.map(p => [p.name, p.n > 3 ? "big" : "small"])); console.log(sizes.get("a") ?? "");
`;

describe.skipIf(!hasRustc())("entries, forEach and Array.isArray: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-entries-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  it.each([["example", ""], ["entries", ENTRIES], ["loops", LOOPS], ["built", BUILT]])("%s", async (name, source) => {
    const file = name === "example" ? "examples/entries.ts" : join(dir, name + ".ts");
    if (source) writeFileSync(file, source);
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file]);
    const native = compileAndRun(source || readFileSync(file, "utf8"));
    expect(native).toMatchObject({ code: 0, warnings: "" });
    expect(native.stdout.replace(/\r/g, "").split("\n")).toEqual(node.stdout.replace(/\r/g, "").split("\n"));
  }, 300_000);
});
