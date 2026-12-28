import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());

const BAG = `
  class Bag {
    private items: int[] = [];
    put(x: int): int { this.items.push(x); return x; }
    size(x: int): int { return this.items.length + x; }
    add(x: int, y: int): int { this.items.push(x); return y; }
    twice(): int { return this.size(this.put(3)); }
  }
`;

describe("arguments that modify the receiver", () => {
  native("are computed before the call, as in JavaScript", async () => {
    const r = compileAndRun(BAG + `
      class Shelf { bag: Bag; constructor() { this.bag = new Bag(); } run(): int { return this.bag.size(this.bag.put(4)); } }
      function grow(xs: int[]): int { xs.push(1); return xs.length; }
      function sum(xs: int[], n: int): int { return xs.length * 10 + n; }
      function both(b: Bag): int { return b.size(b.put(1)) + 1; }
      let b = new Bag();
      console.log(b.size(b.put(1)), b.add(b.put(2), b.size(1)), b.twice());
      b.add(b.put(5), b.put(6));
      const text = \`\${b.size(b.put(0)) + b.size(b.put(0)) * 2}\`;
      let shelf = new Shelf();
      let xs = [7];
      console.log(text, shelf.run(), sum(xs, grow(xs)), both(b), b.size(b.size(1)));
    `);
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "2 3 7\n26 5 22 12 21\n" });
  });

  it("change nothing for the other calls", () => {
    const code = rust(BAG + "let b = new Bag();\nconsole.log(b.size(b.size(1)), b.add(1, b.size(2)));");
    expect(code).toContain("b.size(b.size(1))");
    expect(code).toContain("b.add(1, b.size(2))");
  });
});

describe("loops over an optional variable", () => {
  native("read its value until the next one", async () => {
    const r = compileAndRun(`
      class Queue {
        private xs: string[]; private at: int = 0;
        constructor(xs: string[]) { this.xs = xs; }
        next(): string | undefined { if (this.at >= this.xs.length) return undefined; this.at += 1; return this.xs[this.at - 1]; }
      }
      interface Row { id: int; name: string; }
      function step(n: int): int | undefined { return n > 3 ? undefined : n + 1; }
      function row(id: int): Row | undefined { return id > 2 ? undefined : { id, name: "r" }; }
      let q = new Queue(["ab", "stop", "def"]);
      let total = 0;
      let kept: string[] = [];
      let x = q.next();
      while (x !== undefined) { total += x.length; kept.push(x); if (x === "stop") break; x = q.next(); }
      console.log(total, kept.join("+"), x ?? "none");
      let sum = 0;
      let k = step(0);
      while (k !== undefined) { const v = k * 2; sum += v; if (v === 4) { k = step(k); continue; } k = step(k); }
      let s: string | undefined = "aaa";
      while (s !== undefined && s.length > 1) { console.log(s); s = s.slice(1); }
      for (let n = step(1); n !== undefined; n = step(n)) sum += n;
      let r = row(1);
      while (r !== undefined && r.id < 5) { sum += r.id * r.name.length; r = row(r.id + 1); }
      console.log(sum, k === undefined, s ?? "none", r === undefined);
    `);
    expect(r.rust).toContain("while let Some(x_value) = x.as_deref() {");
    expect(r.rust).toContain("while let Some(k_value) = k {");
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "6 ab+stop stop\naaa\naa\n32 true a true\n" });
  });

  it("keep the plain test when the variable is read after it changes", () => {
    const code = rust(`
      function step(n: int): int | undefined { return n > 3 ? undefined : n + 1; }
      let k = step(0);
      while (k !== undefined) { k = step(2); console.log(k ?? 0); break; }
    `);
    expect(code).toContain("while k.is_some() {");
  });
});

native("an object literal is given where the value may be undefined", async () => {
  const r = compileAndRun(`
    interface Row { id: int; name: string; }
    function plain(id: int): Row | undefined { if (id > 2) return undefined; return { id, name: "r" }; }
    function copy(row: Row): Row | undefined { return { ...row, id: 9 }; }
    const a = plain(1);
    let b: Row | undefined = { id: 4, name: "b" };
    console.log(a?.id ?? 0, copy({ id: 1, name: "c" })?.id ?? 0, b?.name ?? "-", plain(3) === undefined);
  `);
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "1 9 b true\n" });
});

describe("an int with a decimal literal", () => {
  it("is refused with the conversion to write", () => {
    const error = compileError("const id: int = 3;\nconsole.log(id * 12.5);");
    expect(error.message).toBe("operation `*` between `i32` and `f64`");
    expect(error.hint).toBe("convert the integer: id as double");
    expect(rust("const d: double = 3;\nconsole.log(d * 2, (3 as double) * 1.5);")).toContain("d * 2");
  });
});

native("a trait implemented in two modules has one signature", async () => {
  const root = mkdtempSync(join(tmpdir(), "rust-ts traits "));
  try {
    writeFileSync(join(root, "sink.ts"), `
      export interface Sink { take(xs: int[]): int; }
      export class Len implements Sink { take(xs: int[]): int { return xs.length; } }
      export function feed(s: Sink, xs: int[]): int { return s.take(xs) + xs.length; }
    `);
    const r = compileAndRun(`
      import { feed, Len, type Sink } from "./sink";
      class Keep implements Sink { private all: int[][] = []; take(xs: int[]): int { this.all.push(xs); return this.all.length; } }
      let keep = new Keep();
      let len = new Len();
      const xs = [1, 2, 3];
      console.log(keep.take(xs), len.take(xs), feed(keep, xs), feed(len, xs));
    `, "release", join(root, "main.ts"));
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "1 3 5 6\n" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
