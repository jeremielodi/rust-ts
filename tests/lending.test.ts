import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());

const LEND = `
  /** @associatedType Item
   *  @lends Item */
  interface Lend<Item> { next(): Item | undefined; }
`;
const ROWS = LEND + `
  class Rows implements Lend<string[]> {
    private rows: string[][];
    private at: int = 0;
    constructor(rows: string[][]) { this.rows = rows; }
    next(): string[] | undefined {
      if (this.at >= this.rows.length) return undefined;
      this.at += 1;
      return this.rows[this.at - 1];
    }
  }
`;

describe("@lends: generated Rust", () => {
  it("makes a generic associated type and returns a reference", () => {
    const code = rust(ROWS);
    expect(code).toContain("type Item<'a> where Self: 'a;");
    expect(code).toContain("fn next(&mut self) -> Option<Self::Item<'_>>;");
    expect(code).toContain("type Item<'a> = &'a Vec<String>;");
    expect(code).toContain("fn next(&mut self) -> Option<&Vec<String>> {");
    expect(code).toContain("Some(&self.rows[(self.at - 1) as usize])");
  });

  it("keeps the owned associated type without the tag", () => {
    const code = rust(ROWS.replace("*  @lends Item ", ""));
    expect(code).toContain("type Item;");
    expect(code).toContain("Some(self.rows[(self.at - 1) as usize].clone())");
  });

  it("reads the loop idioms as while let, without a copy", () => {
    const code = rust(ROWS + `
      function a<L extends Lend<string[]>>(s: L): int {
        let n = 0;
        let row = s.next();
        while (row !== undefined) { n += row.length; row = s.next(); }
        return n;
      }
      function b<L extends Lend<string[]>>(s: L): int {
        let n = 0;
        while (true) { const row = s.next(); if (row === undefined) break; n += row.length; }
        return n;
      }
    `);
    expect(code).toContain("fn a<L: for<'a> Lend<Item<'a> = &'a Vec<String>>>(s: &mut L) -> i32 {");
    expect(code.match(/while let Some\(row\) = s\.next\(\) \{/g)).toHaveLength(2);
    expect(code).not.toContain("clone");
  });

  it("copies the value where an owned one is needed", () => {
    const code = rust(ROWS + `
      function all<L extends Lend<string[]>>(s: L): string[][] {
        let kept: string[][] = [];
        while (true) { const row = s.next(); if (row === undefined) break; kept.push(row); }
        return kept;
      }
      function head<L extends Lend<string[]>>(s: L): string[] | undefined { return s.next(); }
    `);
    expect(code).toContain("kept.push(row.clone());");
    expect(code).toContain("s.next().cloned()");
  });
});

describe("@lends: diagnostics", () => {
  it("refuses a value read after its source has moved on", () => {
    const error = compileError(ROWS + `
      let s = new Rows([["a"], ["b"]]);
      const a = s.next();
      if (a !== undefined) { const b = s.next(); console.log(a.length, b === undefined); }
    `);
    expect(error.message).toBe("`a` is lent by `s`, which is used again before the last read of `a`");
  });

  it("refuses an implementation that has nothing to lend", () => {
    expect(compileError(LEND + `
      class New implements Lend<string[]> { private n: int = 0; next(): string[] | undefined { const x = ["a"]; return x; } }
    `).message).toBe("Item is lent: the method must return a part of this");
  });

  it("refuses the trait as the type of a value", () => {
    const error = compileError(ROWS + "function f(x: Lend<string[]>): int { return 1; }");
    expect(error.message).toBe("Lend lends its values: it cannot be the type of a value");
    expect(error.hint).toContain("S extends Lend<...>");
  });

  it("refuses a bare parameter once the trait lends slices", () => {
    expect(compileError(LEND + `
      class W implements Lend<int[]> { private d: int[] = [1]; next(): int[] | undefined { return this.d.subarray(0, 1); } }
      function g<T, L extends Lend<T>>(s: L): int { return 1; }
    `).hint).toBe("Lend<T[]>");
  });

  it("checks the tag and the use of the lent type", () => {
    expect(compileError("/** @lends Item */\ninterface L<Item> { next(): Item; }").message)
      .toBe("@lends must name an @associatedType of the interface");
    expect(compileError("/** @associatedType Item\n * @lends Item */\ninterface L<Item> { next(): Item; put(x: Item): void; }").message)
      .toBe("the lent type Item can only be returned");
    expect(compileError("/** @associatedType Item\n * @lends Item */\ninterface L<Item> { all(): Item[]; }").message)
      .toBe("the lent type Item is returned alone, or with undefined");
  });
});

describe("@lends: native", () => {
  native("lends windows as slices, in a generic class", async () => {
    const r = compileAndRun(LEND + `
      class Windows<T> implements Lend<T[]> {
        private data: T[];
        private size: int;
        private at: int = 0;
        constructor(data: T[], size: int) { this.data = data; this.size = size; }
        next(): T[] | undefined {
          if (this.at + this.size > this.data.length) return undefined;
          this.at += 1;
          return this.data.subarray(this.at - 1, this.at - 1 + this.size);
        }
      }
      function total(xs: int[]): int { let t = 0; for (const x of xs) t += x; return t; }
      function best<L extends Lend<int[]>>(s: L): int {
        let best = 0;
        while (true) { const w = s.next(); if (w === undefined) break; best = Math.max(best, total(w)); }
        return best;
      }
      function count<T, L extends Lend<T[]>>(s: L): int {
        let n = 0;
        while (true) { const w = s.next(); if (w === undefined) break; n += w.length; }
        return n;
      }
      let w = new Windows<int>([1, 5, 2, 8, 3], 2);
      let z = new Windows<string>(["a", "b", "c"], 2);
      console.log(best(w), count(z));
    `);
    expect(r.rust).toContain("type Item<'a> = &'a [T] where Self: 'a;");
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "11 4\n" });
  });

  native("lends strings, numbers, optional fields and lookups", async () => {
    const r = compileAndRun(LEND + `
      interface User { id: int; name: string; }
      class Names implements Lend<string> {
        private names: string[]; private at: int = 0;
        constructor(names: string[]) { this.names = names; }
        next(): string | undefined { if (this.at >= this.names.length) return undefined; this.at += 1; return this.names[this.at - 1]; }
      }
      class Nums implements Lend<int> {
        private xs: int[]; private at: int = 0;
        constructor(xs: int[]) { this.xs = xs; }
        next(): int | undefined { if (this.at >= this.xs.length) return undefined; this.at += 1; return this.xs[this.at - 1]; }
      }
      class Cell<T> implements Lend<T> {
        private value: T | undefined;
        constructor(value: T) { this.value = value; }
        next(): T | undefined { return this.value; }
      }
      /** @associatedType Row
       *  @lends Row */
      interface Table<Row> { find(id: int): Row | undefined; byName(name: string): Row | undefined; }
      class Users implements Table<User> {
        private users: User[]; private index: Map<string, User>;
        constructor(users: User[], index: Map<string, User>) { this.users = users; this.index = index; }
        find(id: int): User | undefined { return this.users.find(u => u.id === id); }
        byName(name: string): User | undefined { return this.index.get(name); }
      }
      function join<L extends Lend<string>>(s: L): string {
        let out = "";
        while (true) { const n = s.next(); if (n === undefined) break; if (n === "skip") continue; out += n + n.length; }
        return out;
      }
      function sum<L extends Lend<int>>(s: L): int { let t = 0; let n = s.next(); while (n !== undefined) { t += n; n = s.next(); } return t; }
      function firstOf<T, L extends Lend<T>>(s: L): T | undefined { return s.next(); }
      let names = new Names(["ab", "skip", "c"]);
      let nums = new Nums([1, 2, 3]);
      let cell = new Cell<string>("x");
      console.log(join(names), sum(nums), firstOf(cell) ?? "none");
      const ada: User = { id: 1, name: "Ada" };
      let index = new Map<string, User>();
      index.set("Ada", ada);
      const users = new Users([ada, { id: 2, name: "Bob" }], index);
      const v = users.byName("Ada");
      console.log(users.find(2)?.name ?? "-", v?.id ?? 0);
    `);
    expect(r.rust).toContain("self.value.as_ref()");
    expect(r.rust).toContain("self.index.get(name)\n");
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "ab2c1 6 x\nBob 1\n" });
  });

  native("lends through modules", async () => {
    const root = mkdtempSync(join(tmpdir(), "rust-ts lending "));
    try {
      writeFileSync(join(root, "rows.ts"), ROWS.replace("interface Lend", "export interface Lend").replace("class Rows", "export class Rows"));
      const r = compileAndRun(`
        import { Rows, type Lend } from "./rows";
        function cells<L extends Lend<string[]>>(s: L): int {
          let n = 0;
          while (true) { const row = s.next(); if (row === undefined) break; n += row.length; }
          return n;
        }
        let rows = new Rows([["a", "b"], ["c"]]);
        console.log(cells(rows));
      `, "release", join(root, "main.ts"));
      expect(r).toMatchObject({ code: 0, warnings: "", stdout: "3\n" });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  native("runs the example as Node.js does", async () => {
    const file = "examples/lending.ts";
    const r = compileAndRun(readFileSync(file, "utf8"), "release", file);
    const node = execFileSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", "examples/async/run.mjs", file], { encoding: "utf8" });
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: node });
  });
});

native("passes a view of an array to a function", async () => {
  const r = compileAndRun(`
    function total(xs: int[]): int { let t = 0; for (const x of xs) t += x; return t; }
    const xs = [1, 2, 3];
    const part = xs.subarray(1);
    console.log(total(part), part.length);
  `);
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "5 2\n" });
});
