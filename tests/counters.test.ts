// Returned functions with their own state, results that a function shares with what it captured
// (src/codegen/staleCopies.ts), and indices that read the list they write to (src/codegen/indexOrder.ts).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());

native("runs the example", () => {
  expect(compileAndRun(readFileSync("examples/counters.ts", "utf8"))).toMatchObject({ code: 0, warnings: "",
    stdout: "15 20 1\n1: one\n1: one two\n2: three\n6 15 3\n2 3\n" });
});

describe("returned functions with a state", () => {
  native("keep locals and parameters of their own", () => {
    const r = compileAndRun(`
      function counter(n: int): () => int { n *= 2; return () => { n++; return n; }; }
      function text(s: string, sep: string): (x: string) => string { return x => { s += sep + x; return s; }; }
      function stack(): (x: int) => int[] { let xs: int[] = []; return x => { xs.push(x); return xs.slice(); }; }
      const a = counter(2), b = counter(0), t = text("a", "-"), s = stack();
      const first = s(1);
      console.log(a(), a(), b(), t("b"), t("c"), s(2).length, first.length);
    `);
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "5 6 1 a-b a-b-c 2 1\n" });
  });

  it("refuses to return the state itself", () => {
    expect(() => rust("function hold(): (x: int) => int[] { let xs: int[] = []; return x => { xs.push(x); return xs; }; }\nconst h = hold();\nconsole.log(h(1).length);"))
      .toThrow("a stored function cannot return its mutable array directly");
  });
});

describe("a function that returns what it captured", () => {
  const C = "class C { xs: int[] = [1]; }\n";
  it.each([
    ["a variable", "const base: int[] = [1];\nconst get = () => base;\nlet a = get(); a.push(2); console.log(get().length);"],
    ["the original read again", "const base: int[] = [1];\nconst get = () => base;\nlet a = get(); a.push(2); console.log(base.length);"],
    ["the original changed", "let base: int[] = [1];\nconst get = () => base;\nconst a = get(); base.push(2); console.log(a.length);"],
    ["a change of the result itself", "const base: int[] = [1];\nconst get = () => base;\nget().push(2); console.log(get().length);"],
    ["a list", "const base: int[] = [1];\nconst fs: (() => int[])[] = [() => base];\nlet a = fs[0](); a.push(2); console.log(fs[0]().length);"],
    ["a field", "const base: int[] = [1];\ninterface H { get: () => int[]; }\nconst h: H = { get: () => base };\nlet a = h.get(); a.push(1); console.log(base.length);"],
    ["an element", "let users: int[][] = [[1], [2]];\nconst fs: ((i: int) => int[])[] = [i => users[i]];\nlet a = fs[0](1); a[0] = 9; console.log(fs[0](1)[0]);"],
    ["a returned function", `${C}function make(c: C): () => C { return () => c; }\nconst g = make(new C());\nlet a = g(); a.xs.push(5); console.log(g().xs.length);`],
    ["a part of an argument", `${C}function make(c: C): () => int[] { return () => c.xs; }\nconst c = new C(); const g = make(c);\nlet a = g(); a.push(5); console.log(c.xs.length);`],
  ])("refuses a change that the other name would not show: %s", (_, source) => {
    expect(() => rust(source)).toThrow(/this changes a value that/);
  });

  native("accepts reads, copies and functions that make a new object", () => {
    const r = compileAndRun(`
      class User { name: string; constructor(n: string) { this.name = n; } }
      class Makers {
        all: Map<string, () => User> = new Map<string, () => User>();
        add(k: string, f: () => User): void { this.all.set(k, f); }
        get(k: string): User { return this.all.get(k)!(); }
      }
      const base: int[] = [1];
      const get = () => base, copy = () => base.slice();
      const makers: (() => int[])[] = [() => [1], () => [2, 3]];
      let a = makers[0](), b = copy(), c = new Makers();
      a.push(2); b.push(3); c.add("a", () => new User("x"));
      let u = c.get("a"); u.name = "y";
      console.log(get().length, copy().length, b.length, makers[0]().length, a.length, c.get("a").name, u.name);
    `);
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "1 1 2 1 2 x y\n" });
  });
});

describe("an index that reads its own list", () => {
  it("is computed first, and other indices stay in place", () => {
    const code = rust("let xs: int[] = [3, 1]; const i: int = 0;\nxs[xs.length - 1] = 5; xs[i] = 2;\nconsole.log(xs[xs.length - 1], xs[i]);");
    expect(code).toContain("{ let index = ((xs.len() as i32) - 1) as usize; xs[index] = 5; }");
    expect(code).toContain("    xs[i as usize] = 2;");
  });

  native("in assignments, calls, arguments and fields", () => {
    const r = compileAndRun(`
      class Grid { rows: int[][] = [[0]]; add(x: int): void { this.rows[this.rows.length - 1].push(x); } }
      interface P { tags: string[]; n: int; }
      function add(r: int[]): void { r.push(9); }
      function bump(v: int[]): void { v[v.length - 1] = 4; v[v[0] % v.length]++; }
      let xs: int[] = [3, 1, 2], rows: int[][] = [[1], [2]], ss: string[] = ["a"], ps: P[] = [{ tags: [], n: 0 }], g = new Grid();
      xs[xs.length - 1] += 2; xs[xs.length - 1]++; xs[xs[1]] = xs[0] + xs.length;
      console.log(xs.join()); bump(xs); console.log(xs.join());
      ss[ss.length - 1] += "b"; ss[ss.length - 1] += ss[0]; console.log(ss.join());
      rows[rows.length - 1][rows[0].length - 1]++; rows[rows.length - 1].push(rows[rows.length - 1].length); add(rows[rows.length - 1]);
      console.log(rows[1].join(), rows[rows.length - 1].pop() ?? 0);
      ps[ps.length - 1].tags.push("x"); ps[ps.length - 1].n += 2; ps[ps.length - 1].tags[ps[0].tags.length - 1] = "y";
      g.add(3); console.log(ps[0].tags.join(), ps[0].n, g.rows[0].join());
      xs[xs.length - 1] = xs.push(7); console.log(xs.join());
    `);
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "3,6,5\n4,6,4\nabab\n3,1,9 9\ny 2 0,3\n4,6,4,7\n" });
  });
});
