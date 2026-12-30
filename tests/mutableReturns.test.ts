// P8-1: values returned by a function that are changed in place, borrowed reads, and records of borrowed texts.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc, runRust, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());

const chosen = `class Item { id: int; n: int = 0; tags: string[] = []; constructor(id: int) { this.id = id; } bump(): void { this.n += this.id; } add(k: int): void { this.n += k; } }
function get(xs: Item[], i: int): Item { if (i < 0) throw new Error("neg"); return xs[i]; }
let xs = [new Item(1), new Item(2)];
try { get(xs, 1).n = 4; get(xs, -1).n = 5; } catch (e) { console.log((e as Error).message); }
function run(ys: Item[]): void { get(ys, 0).n = 8; for (let i = 0; i < 2; i++) get(ys, i).add(i); }
run(xs); xs.at(-1)!.n += 1; const i = -2; xs.at(i)!.tags.push("t"); [new Item(1)].forEach(x => { console.log(x.id); });
xs.findLast(x => x.id > 0)!.bump(); xs.find((x, k) => k === 0 && x.id === 1)!.bump(); console.log(xs[0].n, xs[1].n, xs[0].tags.length);
`;
const arguments_ = `class Item { id: int; name: string = "nm"; n: int = 0; tags: string[] = []; constructor(id: int) { this.id = id; } bump(): void { this.n += this.id; } add(k: int): Item { this.n += k; return this; } }
function last(xs: Item[]): Item { return xs[xs.length - 1]; }
class H { xs: Item[] = [new Item(1), new Item(2)]; go(): int { this.xs[0].add(this.xs.length).add(this.xs[1].id); last(this.xs).tags.push(this.xs[0].name + "!"); return this.xs[0].n + this.xs[1].tags[0].length; } }
let xs = [new Item(1), new Item(2)]; xs[0].add(xs.length); xs[0].tags.push(xs[1].name); last(xs).tags.push(xs[0].name); last(xs).name += xs[0].name; last(xs).name = last(xs).name + "z"; 
let h = new H(); console.log(xs[0].n, xs[0].tags[0], last(xs).tags.length, xs[1].name, h.go(), xs[0].add(xs[1].tags.length).n); xs[0].bump();
`;
const chains = `class Item { id: int; n: int = 0; tags: string[] = []; constructor(id: int) { this.id = id; } bump(): void { this.n += this.id; } add(k: int): void { this.n += k; } }
class Q { parts: string[] = []; n: int = 0; where(s: string): Q { this.parts.push(s); return this; } limit(n: int): Q { if (n < 0) { return this; } this.n = n; return this; } text(): string { return this.parts.join(" ") + this.n; } }
function build(): Q { return new Q().where("a").limit(3); }
let q = new Q(); q.where("x").where("y").limit(2); q.where("z"); q.where("w"); q.where("v"); const copy = q.where("u");
console.log(q.text(), copy.parts.length > 3, build().text(), new Q().where("k").text(), q.limit(7).n); if (new Item(1).n > 2) new Item(2).bump(); new Item(1).add(1); console.log(new Item(3).tags.length, new Item(3).id);
`;
const nested = `class Item { id: int; n: int = 0; tags: string[] = []; constructor(id: int) { this.id = id; } bump(): void { this.n += this.id; } add(k: int): void { this.n += k; } }
interface Rec { name: string; items: Item[]; best?: Item; }
class Repo<T> { rows: T[] = []; at2(i: int): T { return this.rows[i]; } all(): T[] { return this.rows; } }
function best(r: Rec): Item { return r.best!; }
function pick(r: Rec, id: int): Item { const k = id * 1; for (const it of r.items) { if (it.id === k) { return it; } } return r.items[0]; }
function find(m: Map<string, Item[]>, k: string): Item[] { return m.get(k)!; }
let r: Rec = { name: "r", items: [new Item(1), new Item(2)], best: new Item(5) };
best(r).n = 4; pick(r, 2).bump(); pick(r, 9).add(1); let repo = new Repo<Item>(); repo.all().push(new Item(8)); repo.at2(0).bump();
let m = new Map<string, Item[]>([["a", [new Item(1)]]]); find(m, "a").push(new Item(2)); find(m, "a")[1].n = 6;
console.log(r.name, r.best!.n, r.items.map(x => x.n).join(","), repo.rows[0].n, m.get("a")![1].n, repo.at2(0).tags.length);
`;
const indices = `class Item { id: int; n: int = 0; tags: string[] = []; constructor(id: int) { this.id = id; } bump(): void { this.n += this.id; } add(k: int): void { this.n += k; } }
function last(xs: Item[]): Item { return xs[xs.length - 1]; }
function mid(xs: Item[], b: boolean): Item { return b ? xs[xs.length - 2] : xs[(xs.length - 1) % 3]; }
let xs = [new Item(1), new Item(2)]; last(xs).add(xs.length); last(xs).n += last(xs).n; mid(xs, true).n = 3; mid(xs, false).tags.push("q");
const c = last(xs); console.log(c.n, xs[0].n, xs[1].tags.length, last(xs).id);
`;
const calls = `class Item { id: int; n: int = 0; tags: string[] = []; constructor(id: int) { this.id = id; } bump(): void { this.n++; } }
function either(xs: Item[], b: boolean): Item { return b ? xs[0] : xs[1]; }
function outer(xs: Item[]): Item { return either(xs, false); }
function first<T>(xs: T[]): T { return xs[0]; }
function grow(i: Item): void { i.n += 10; }
let xs = [new Item(1), new Item(2)]; either(xs, true).n = 5; outer(xs).bump(); first(xs).tags.push("t"); grow(outer(xs)); console.log(xs[0].n, xs[1].n, xs[0].tags.length);
`;
const grid = `class Grid { rows: int[][] = [[1, 2], [3, 4]]; name: string = "g"; row(i: int): int[] { return this.rows[i]; } }
function rowOf(g: Grid, i: int): int[] { return g.rows[i]; }
let g = new Grid();
rowOf(g, 1)[0] = 8; console.log(g.rows[1][0]);
rowOf(g, 1).push(9); console.log(g.rows[1].length);
g.row(0).push(5); console.log(g.rows[0].length);
`;
const records = `interface Entry { key: string; value: string; line: int; }
function entry(key: string, value: string, line: int): Entry { return { key, value, line }; }
function keyOf(e: Entry): string { return e.key; }
function show(e: Entry): string { return e.key + "=" + e.value + ":" + e.line; }
const k = "name"; const v = "Ada";
const e = entry(k, v, 3);
const f: Entry = { key: k, value: "lit", line: 4 };
console.log(e.key, e.value, e.line, keyOf(e), show(f), keyOf(f).length, k, v);
const name = keyOf(e); console.log(name.toUpperCase(), keyOf(f).toUpperCase());
`;
const forwarded = `interface Tag { a: string; b: string; }
interface Gen<T> { name: string; list: T[]; v: T; }
function nameOf<T>(g: Gen<T>): string { return g.name; }
function make(a: string, b: string): Tag { return { a, b: b + "?" }; }
function both(t: Tag): string { return t.a + t.b; }
const x = "x"; const t = make(x, x); console.log(both(t), t.a, t.b, x);
const g: Gen<int> = { name: "g", list: [1], v: 2 }; console.log(nameOf(g), nameOf(g).length, g.list.length, g.v);
const texts = ["p", "q"]; for (const s of texts) { const u: Tag = { a: s, b: x }; console.log(both(u)); }
`;
const copies = `interface Pair { a: string; b: string; }
function pick(p: Pair, left: boolean): string { return left ? p.a : p.b; }
function run(x: string, y: string): string { const p: Pair = { a: x, b: y }; const q = pick(p, true); return q + pick(p, false) + p.a; }
function own(x: string): string[] { const p: Pair = { a: x, b: "z" }; let out: string[] = []; out.push(p.a); out.push(x); return out; }
const names = ["u", "v"];
const all = names.map(n => { const p: Pair = { a: n, b: n + "!" }; return p.b; });
let hello = "hi"; const h: Pair = { a: hello, b: hello }; hello += "!"; console.log(h.a, hello);
console.log(run("1", "2"), own("k").join(), all.join());
`;
const statics = `interface Pair { a: string; b: string; }
function pick(names: string[], i: int): string { return names[i]; }
function* gen(names: string[]): Generator<string> { const q = pick(names, 0); yield q; const p: Pair = { a: q, b: "t" }; yield p.a + p.b; yield q; }
const T = "top"; const E: Pair = { a: T, b: "x" };
function read(): string { return E.a + E.b; }
for (const s of gen(["g", "h"])) console.log(s);
console.log(read());
`;
const reads = `interface Pair { a: string; b: string; }
class Row { cells: string[] = ["c"]; width(k: int): int { return this.cells.length + k; } push(s: string): int { this.cells.push(s); return this.cells.length; } }
function last(xs: Row[]): Row { return xs[xs.length - 1]; }
function wrapAll(xs: string[]): string[] { let out: string[] = []; for (const x of xs) { const p: Pair = { a: x, b: x }; out.push(p.a); out.push(p.b + "!"); } return out; }
function choose(flag: boolean, x: string): string { let r = ""; if (flag) { const p: Pair = { a: x, b: "n" }; r = p.a; } return r + x; }
let xs = [new Row(), new Row()];
console.log(last(xs).width(xs.length), wrapAll(["1", "2"]).join(), choose(true, "w"));
const l = last(xs); const f = (n: int): int => l.width(n); console.log(f(3), l.cells.join());
const r = last(xs); const { cells } = r; console.log(cells.length, r.cells.length);
`;
const moves = `interface Pair { a: string; b: string; }
function dup(p: Pair): Pair { return p; }
function keep(p: Pair, list: Pair[]): void { list.push(p); }
function key(p: Pair): string { return p.a; }
const s = "s"; const p: Pair = { a: s, b: "t" }; let list: Pair[] = []; keep(p, list); console.log(dup(p).b, list.length, key(p), s);
`;
const WRITES = {
  "items.ts": `export class Item { n: int = 0; bump(): Item { this.n++; return this; } }
export class Shelf { items: Item[] = [new Item(), new Item()]; at2(i: int): Item { return this.items[i]; } }
export function last(xs: Item[]): Item { return xs[xs.length - 1]; }
export function first(xs: Item[]): Item { return pick(xs, 0); }
function pick(xs: Item[], i: int): Item { return xs[i]; }
export namespace Tools { export function count(n: int): int { return n + 1; } }
`,
  "other.ts": `import { Shelf, last, type Item } from "./items";
export function change(s: Shelf, xs: Item[]): void { s.at2(1).bump().bump(); last(xs).n += 10; }
`,
  "main.ts": `import { Shelf, Item, first, last, Tools } from "./items";
import { change } from "./other";
let s = new Shelf(); let xs = [new Item(), new Item()];
change(s, xs); first(xs).n = 4; last(xs).bump(); s.at2(0).n = Tools.count(6);
console.log(s.items[0].n, s.items[1].n, xs[0].n, xs[1].n, last(xs).n);
`,
};
const READS = {
  "data.ts": `export class Item { name: string; n: int; constructor(name: string, n: int) { this.name = name; this.n = n; } }
export interface Box3<T> { label: string; v: T; }
export function last(xs: Item[]): Item { return xs[xs.length - 1]; }
export function nameOf(i: Item): string { return i.name; }
export function first(xs: string[]): string { return xs[0]; }
export function labelOf<T>(b: Box3<T>): string { return b.label; }
`,
  "use.ts": `import { Item, last, nameOf } from "./data";
export function total(xs: Item[]): int { return last(xs).n + nameOf(xs[0]).length; }
`,
  "main.ts": `import { Item, first, labelOf, last, nameOf, type Box3 } from "./data";
import { total } from "./use";
const xs = [new Item("a", 1), new Item("bb", 2)];
const b: Box3<int> = { label: "lab", v: 1 };
const l = last(xs); const n = nameOf(l);
console.log(nameOf(last(xs)), last(xs).n, n, [["q"], ["r"]].map(first).join(), labelOf(b).length, b.v, total(xs), xs.length);
let ys = [new Item("z", 9)]; last(ys).n = 10; const k = last(ys); ys.push(new Item("y", 1)); console.log(k.n, last(ys).name);
`,
};
const item = "class Item { n: int = 0; bump(): void { this.n++; } }\n";

function program<T>(files: Record<string, string>, use: (code: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-lent-"));
  try {
    for (const [name, source] of Object.entries(files)) writeFileSync(join(dir, name), source);
    return use(compile(files["main.ts"]!, join(dir, "main.ts")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("changes through a returned value", () => {
  it("adds a function that lends for writing, and keeps the one that reads", () => {
    const code = rust(indices);
    expect(code).toContain("fn last<'a>(xs: &'a Vec<Item>) -> &'a Item {");
    expect(code).toContain("fn last_mut<'a>(xs: &'a mut Vec<Item>) -> &'a mut Item {");
    // Never read: only the variant is written.
    expect(code).not.toContain("fn mid(");
  });

  it("returns &mut Self for `return this`", () => {
    const code = rust(chains);
    expect(code).toContain("-> &mut Self {");
    expect(code).not.toContain("where_mut");
  });

  it("adds nothing when the result is only read", () => {
    expect(rust(item + "function f(xs: Item[]): Item { return xs[0]; }\nlet xs = [new Item()]; xs[0].bump(); console.log(f(xs).n);")).not.toContain("f_mut");
  });

  it.each([
    ["a local copy", "function f(xs: Item[]): Item { const x = xs[0]; return x; }\nlet xs = [new Item()]; f(xs).n = 1;", "this change would be lost"],
    ["a new value or an element", "function f(xs: Item[]): Item { if (xs.length > 1) return new Item(); return xs[0]; }\nlet xs = [new Item()]; f(xs).bump();", "this change would be lost"],
    ["a method of an interface", "interface Has { item(): Item; }\nclass A implements Has { i: Item = new Item(); item(): Item { return this.i; } }\nlet h: Has = new A(); h.item().n = 3;", "this change would be lost"],
    ["a constant array", "const xs = [new Item()]; xs.find(x => x.n === 0)!.n = 1;", "it is a constant"],
    ["an argument that changes the array", "class R { n: int = 0; add(k: int): void { this.n += k; } }\nfunction f(xs: R[]): R { return xs[0]; }\nlet xs = [new R()]; f(xs).add(xs.push(new R()));", "this argument changes the value that the call modifies"],
  ])("refuses %s", (_, source, message) => {
    expect(() => rust(item + source)).toThrow(message);
  });
});

describe("borrowed reads and records", () => {
  it("borrows every text of a record, from a factory and from a literal", () => {
    const code = rust(records);
    expect(code).toContain("key: &'a str,");
    expect(code).toContain("value: &'b str,");
    expect(code).toContain("fn entry<'a, 'b>(key: &'a str, value: &'b str, line: i32) -> Entry<'a, 'b> {");
    expect(code).toContain('Entry { key: &k, value: "lit", line: 4 }');
  });

  it("copies the texts that change, move or are captured", () => {
    expect(rust(copies)).not.toContain("struct Pair<");
    expect(rust(statics)).not.toContain("struct Pair<");
  });

  it("keeps a view while its source is only read", () => {
    const code = rust("function tail(xs: int[], n: int): int[] { return xs.subarray(n); }\nconst xs = [1, 2, 3]; const t = tail(xs, 1); console.log(t.length, xs.length);\nlet ys = [1, 2]; const u = tail(ys, 1); ys.push(3); console.log(u.length, ys.length);");
    expect(code).toContain("let t = tail(&xs, 1);");
    expect(code).toContain("let u = tail(&ys, 1).to_vec();");
  });

  it("borrows from exported and generic functions, unless one is used as a value", () => {
    program(READS, code => {
      expect(code).toContain("pub fn last<'a>(xs: &'a Vec<Item>) -> &'a Item {");
      expect(code).toContain("pub fn label_of<'a, T>(b: &'a Box3<T>) -> &'a str {");
      expect(code).toContain("pub fn first(xs: &Vec<String>) -> String {");
    });
  });
});

describe("borrowed and written results: native", () => {
  native.each([
    ["find, at and try/catch", chosen, "neg\n1\n9 8 1\n"],
    ["arguments that read what the receiver borrows", arguments_, "2 nm 1 nmnmz 7 3\n"],
    ["return this", chains, "x y z w v u2 true a3 k0 7\n0 3\n"],
    ["generic classes, Map and optional fields", nested, "r 4 1,2 8 6 0\n"],
    ["indices and ternaries", indices, "4 3 1 2\n"],
    ["functions that forward another one", calls, "5 11 1\n"],
    ["fields of a parameter and methods", grid, "8\n3\n3\n"],
    ["records with several borrowed texts", records, "name Ada 3 name name=lit:4 4 name Ada\nNAME NAME\n"],
    ["generic readers and loops", forwarded, "xx? x x? x\ng 1 1 2\npx\nqx\n"],
    ["texts that must be copied", copies, "hi hi!\n121 k,k u!,v!\n"],
    ["reads through a reference", reads, "3 1,1!,2,2! ww\n4 c\n1 1\n"],
    ["records that are given away", moves, "t 1 s s\n"],
  ])("runs %s", async (_, source, stdout) => {
    expect(compileAndRun(source)).toMatchObject({ code: 0, stdout });
  });

  native("runs generators and module constants", async () => {
    expect(runRust(rust(statics), "debug", "2021")).toMatchObject({ code: 0, stdout: "g\ngt\ng\ntopx\n" });
  });

  native("gives views to threads as copies", async () => {
    const source = "interface Pair { a: string; b: string; }\nfunction prefix(text: string, end: int): string { return text.slice(0, end); }\nfunction main(): void { const text = \"hello\"; const p = prefix(text, 2); const e: Pair = { a: text, b: \"z\" };\nconst h = spawn(() => { return p + e.a + e.b; }); console.log(h.join(), text); }";
    expect(compileAndRun(source)).toMatchObject({ code: 0, stdout: "hehelloz hello\n" });
  });

  native.each([["written", WRITES, "7 2 4 11 11\n"], ["read", READS, "bb 2 bb q,r 3 1 3 2\n10 y\n"]])("runs modules whose results are %s", async (_, files, stdout) => {
    expect(program(files, code => runRust(code))).toMatchObject({ code: 0, stdout });
  });

  native("gives the output of Node.js", async () => {
    const file = "examples/writtenReturns.ts";
    const r = runRust(compile(readFileSync(file, "utf8"), file));
    const node = spawnSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file], { encoding: "utf8" });
    expect(r).toMatchObject({ code: 0, warnings: "" });
    expect(node.stdout).toBe(r.stdout);
    expect(r.stdout).toContain("3 write 15 rust+done\n1 3 30, 45\n");
  });
});
