// P8-1g: methods, ternaries and loops that return a reference instead of a copy.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc, runRust, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());
native("keeps a generic method owned if a branch returns caller data", () => {
  const r = compileAndRun(`
    interface Row { name: string; }
    class Shelf {
      current: Row = { name: "stored" };
      pick<K>(keys: K[], fallback: Row): Row {
        return keys.length > 0 ? this.current : fallback;
      }
    }
    const shelf = new Shelf();
    const other: Row = { name: "other" };
    const empty: int[] = [];
    console.log(shelf.pick(empty, other).name, shelf.pick(["key"], other).name);
  `);
  expect(r.rust).toMatch(/fn pick<K.*\(&self, .*\) -> Row/);
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "other stored\n" });
});

native("borrows a class element selected by a generic method argument", () => {
  const r = compileAndRun(`
    interface Row { name: string; }
    class Shelf<T> {
      rows: T[];
      constructor(rows: T[]) { this.rows = rows; }
      pick<K>(key: K, index: (k: K) => int): T { return this.rows[index(key)]; }
    }
    const shelf = new Shelf<Row>([{ name: "one" }, { name: "two" }]);
    console.log(shelf.pick(1, n => n).name);
    const saved = shelf.pick("one", s => s === "one" ? 0 : 1);
    console.log(saved.name);
  `);
  expect(r.rust).toMatch(/fn pick<K.*\(&self, .*\) -> &T/);
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "two\none\n" });
});

native("matches a generic reference with a concrete String implementation", () => {
  const r = compileAndRun(`
    interface Source<T> { title(): T; }
    class Named implements Source<string> {
      name: string = "Ada";
      title(): string { return this.name; }
    }
    const a: Source<string> = new Named();
    console.log(a.title().toUpperCase());
    const saved = a.title();
    console.log(saved);
  `);
  expect(r.rust).toContain("fn title(&self) -> &String");
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "ADA\nAda\n" });
});

native("keeps generic text results owned when a branch returns a literal", () => {
  const r = compileAndRun(`
    interface Source<T> { title(): T; }
    class Named implements Source<string> {
      name: string = "Ada";
      title(): string { return this.name === "" ? "guest" : this.name; }
    }
    const a: Source<string> = new Named();
    console.log(a.title().toUpperCase());
  `);
  expect(r.rust).toContain("fn title(&self) -> T");
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "ADA\n" });
});

native("borrows through a generic interface and a specialized bound", () => {
  const r = compileAndRun(`
    interface Row { name: string; }
    interface Source<T> { top(): T; }
    class Single implements Source<Row> {
      row: Row = { name: "one" };
      top(): Row { return this.row; }
    }
    class Shelf<U> implements Source<U> {
      rows: U[];
      constructor(rows: U[]) { this.rows = rows; }
      top(): U { return this.rows[0]; }
    }
    function show<S extends Source<Row>>(s: S): void { console.log(s.top().name); }
    function save(s: Source<Row>): Row { return s.top(); }
    const a = new Single();
    show(a);
    const b = new Shelf<Row>([{ name: "two" }]);
    show(b);
    console.log(save(a).name);
  `);
  expect(r.rust).toContain("fn top(&self) -> &T");
  expect(r.rust).toContain("fn top(&self) -> &U");
  expect(r.rust).toContain("fn top(&self) -> &Row");
  expect(r.rust).toContain("s.top().clone()");
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "one\ntwo\none\n" });
});

native("lends asserted search results from a parameter and a receiver", () => {
  const r = compileAndRun(`
    interface Row { name: string; }
    function pick(rows: Row[]): Row { return rows.find(row => { return row.name === "two"; })!; }
    class Shelf {
      rows: Row[] = [{ name: "one" }, { name: "two" }];
      last(): Row { return this.rows.findLast((row, i) => i === 0)!; }
    }
    const shelf = new Shelf();
    console.log(pick(shelf.rows).name, shelf.last().name);
    const saved = shelf.last();
    console.log(saved.name);
  `);
  expect(r.rust).toContain("fn last(&self) -> &Row");
  expect(r.rust).toMatch(/fn pick.*-> &.*Row/);
  expect(r.rust).not.toContain(".cloned().expect(");
  expect(r.rust).toContain("shelf.last().clone()");
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "two one\none\n" });
});

native("keeps a search result owned when either of two arrays can supply it", () => {
  const r = compileAndRun(`
    interface Row { name: string; }
    function choose(a: Row[], b: Row[], left: bool): Row {
      return left ? a.find(x => true)! : b.find(x => true)!;
    }
    const a: Row[] = [{ name: "one" }];
    const b: Row[] = [{ name: "two" }];
    console.log(choose(a, b, false).name);
  `);
  expect(r.rust).toMatch(/fn choose.*-> Row/);
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "two\n" });
});

native("keeps a borrowed signature consistent across a trait and both implementations", () => {
  const r = compileAndRun(`
    interface Row { name: string; }
    interface Source { top(): Row; title(): string; }
    class Single implements Source {
      row: Row = { name: "one" };
      top(): Row { return this.row; }
      title(): string { return this.row.name; }
    }
    class Many implements Source {
      rows: Row[] = [{ name: "two" }];
      top(): Row { return this.rows[0]; }
      title(): string { return this.rows[0].name; }
    }
    function show(source: Source): void { console.log(source.top().name, source.title()); }
    const a = new Single();
    show(a);
    show(new Many());
    const row = a.top();
    console.log(row.name);
  `);
  expect(r.rust.match(/fn top\(&self\) -> &Row/g)).toHaveLength(3);
  expect(r.rust.match(/fn title\(&self\) -> &str/g)).toHaveLength(3);
  expect(r.rust).toContain("a.top().clone()");
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "one one\ntwo two\none\n" });
});

native("keeps all implementations owned when one creates a new result", () => {
  const r = compileAndRun(`
    interface Label { text(): string; }
    class Stored implements Label { name: string = "a"; text(): string { return this.name; } }
    class Built implements Label { name: string = "b"; text(): string { return this.name + "!"; } }
    function show(label: Label): void { console.log(label.text()); }
    show(new Stored());
    show(new Built());
  `);
  expect(r.rust.match(/fn text\(&self\) -> String/g)).toHaveLength(3);
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "a\nb!\n" });
});
native("resolves nested fields against the type arguments of each receiver", () => {
  const r = compileAndRun(`
    interface Entry<V> { value: V; }
    interface Row { name: string; }
    class Holder<T> {
      entry: Entry<T>;
      constructor(entry: Entry<T>) { this.entry = entry; }
      get(): T { return this.entry.value; }
      fallback(other: T, useStored: boolean): T {
        if (useStored) return this.entry.value;
        return other;
      }
    }
    const holder = new Holder<Row>({ value: { name: "stored" } });
    console.log(holder.get().name);
    const other: Row = { name: "other" };
    console.log(holder.fallback(other, false).name);
  `);
  expect(r.rust).toContain("fn get(&self) -> &T");
  expect(r.rust).not.toMatch(/fn fallback\([^)]*\) -> &T/);
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "stored\nother\n" });
});

native("lends elements of a generic class across different instantiations", () => {
  const r = compileAndRun(`
    interface Row { label: string; }
    class Shelf<T> {
      items: T[];
      constructor(items: T[]) { this.items = items; }
      first(): T { return this.items[0]; }
      pick(last: boolean): T { return last ? this.items[this.items.length - 1] : this.items[0]; }
    }
    const rows = new Shelf<Row>([{ label: "one" }, { label: "two" }]);
    console.log(rows.first().label, rows.pick(true).label);
    const nums = new Shelf<int>([2, 3]);
    console.log(nums.first() + nums.pick(true));
    let words = new Shelf<string>(["old"]);
    const saved = words.first();
    words.items[0] = "new";
    console.log(saved, words.first());
  `);
  expect(r.rust).toContain("fn first(&self) -> &T");
  expect(r.rust).toContain("fn pick(&self, last: bool) -> &T");
  expect(r.rust).not.toMatch(/T: Clone|\.clone\(\)\.label/);
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "one two\n5\nold new\n" });
});
it("keeps an owned result when generic branches read different arrays", () => {
  const code = rust(`
    function choose<T>(a: T[], b: T[], left: boolean): T {
      return left ? a[0] : b[0];
    }
    console.log(choose(["a"], ["b"], false));
  `);
  expect(code).toContain("fn choose<T: Clone>(a: &Vec<T>, b: &Vec<T>, left: bool) -> T");
});

native("lends generic elements and copies only at an owned use", () => {
  const r = compileAndRun(`
    interface Row { label: string; }
    function first<T>(xs: T[]): T { return xs[0]; }
    function owned<U>(xs: U[]): U { return first(xs); }
    function pick<T>(xs: T[], last: boolean): T {
      if (last) return xs[xs.length - 1];
      return xs[0];
    }
    const rows: Row[] = [{ label: "one" }, { label: "two" }];
    console.log(first(rows).label, pick(rows, true).label);
    const ns = [2, 3];
    console.log(first(ns) + pick(ns, true));
    let words = ["hello", "world"];
    const saved = owned(words);
    words[0] = "new";
    console.log(saved, first(words));
  `);
  expect(r.rust).toContain("fn first<'a, T>(xs: &'a Vec<T>) -> &'a T");
  expect(r.rust).toContain("fn pick<'a, T>(xs: &'a Vec<T>, last: bool) -> &'a T");
  expect(r.rust).toContain("fn owned<U: Clone>(xs: &Vec<U>) -> U");
  expect(r.rust).not.toMatch(/T: Clone|\.clone\(\)\.label/);
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "one two\n5\nhello new\n" });
});
const BOX = `interface Row { name: string; tags: string[]; }
class Box { last: Row = { name: "none", tags: [] }; rows: Row[] = [{ name: "a", tags: ["x"] }];
  latest(): Row { return this.last; } nm(): string { return this.last.name; } first(): Row { return this.rows[0]; }
  rename(n: string): string { this.last.name = n; return n; } same(o: string): boolean { return this.latest().name === o; } }
function show(r: Row): string { return r.name + r.tags.length; }
let b = new Box();
`;

describe("a part of a value: generated code", () => {
  it("returns a reference from a method whose result is read", () => {
    const code = rust(BOX + "console.log(b.latest().tags.length, b.nm());");
    expect(code).toContain("fn latest(&self) -> &Row {\n        &self.last\n    }");
    expect(code).toContain("fn nm(&self) -> &str {\n        &self.last.name\n    }");
    expect(code).toContain("b.latest().tags.len() as i32, b.nm())");
  });
  it("keeps the owned result of a method whose result is only kept", () => {
    expect(rust(BOX + "const r = b.first(); console.log(r.name);")).toContain("fn first(&self) -> Row {");
  });
  it("copies beside a call that changes the object", () => {
    expect(rust(BOX + 'console.log(b.latest().name, b.rename("z"));')).toContain("b.latest().clone().name, b.rename(");
  });
  it("lends the branches of a ternary, a loop variable and a literal", () => {
    const code = rust(`interface P { a: string; b: string; }
function pick(p: P, ok: boolean): string { return ok ? p.a : p.b; }
function find(ps: P[], a: string): P { for (const p of ps) { if (p.a === a) return p; } return ps[0]; }
function word(p: P, on: boolean): string { if (!on) return "off"; return p.a; }
const ps: P[] = [{ a: "1", b: "2" }]; console.log(pick(ps[0], true), find(ps, "1").b, word(ps[0], false));`);
    expect(code).toContain("fn pick<'a>(p: &'a P, ok: bool) -> &'a str {\n    if ok { &p.a } else { &p.b }");
    expect(code).toContain("return p;");
    expect(code).toContain('return "off";');
  });
});

describe("a part of a value: native", () => {
  native("copies where the value is kept, moved or changed beside", async () => {
    const source = `const old = b.latest().name; const n = b.rename("k"); console.log(old, n, b.latest().name === b.rename("p"), b.latest().name, b.same("p"));
const held = b.latest(); console.log(show(b.latest()), show(held), b.nm() + b.first().name, \`\${b.nm()}!\`);
let last = b.latest(); last.tags.push("t"); console.log(b.latest().tags.length, [b.nm(), b.first().name].join());
const m = new Map<string, int>([[b.nm(), 3]]); console.log(m.get(b.nm()) ?? 0, b.nm() === "p" ? b.nm() : "no", b.nm().toUpperCase());
for (const t of b.first().tags) console.log(t, b.first().tags.map(x => x + b.nm()).join());`;
    expect(compileAndRun(BOX + source)).toMatchObject({ code: 0, stdout: "none k false p true\np0 p0 pa p!\n1 p,a\n3 p P\nx xp\n" });
  });

  native("gives the output of Node.js", async () => {
    const file = "examples/lentParts.ts";
    const r = runRust(compile(readFileSync(file, "utf8"), file));
    const node = spawnSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file], { encoding: "utf8" });
    expect(r).toMatchObject({ code: 0, warnings: "" });
    expect(node.stdout).toBe(r.stdout);
    expect(r.stdout).toBe("2 stock 0\npaper card card hidden\nfound\n");
  });
});
