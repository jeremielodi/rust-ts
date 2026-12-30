import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());

native("borrows indexed elements of fixed arrays without requiring Clone", () => {
  const r = compileAndRun(`
    interface Row { name: string; }
    function first<T, N extends number>(xs: FixedArray<T, N>): T { return xs[0]; }
    const rows: FixedArray<Row, 2> = [{ name: "one" }, { name: "two" }];
    console.log(first(rows).name);
    const saved = first(rows);
    console.log(saved.name);
  `);
  expect(r.rust).toContain("fn first<'a, T, const N: usize>(xs: &'a [T; N]) -> &'a T");
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "one\none\n" });
});

native("borrows a fixed array and its first element through a const generic trait", () => {
  const r = compileAndRun(`
    interface Row { name: string; }
    interface Source<N extends number> {
      items(): FixedArray<Row, N>;
      first(): Row;
    }
    class Shelf<N extends number> implements Source<N> {
      rows: FixedArray<Row, N>;
      constructor(rows: FixedArray<Row, N>) { this.rows = rows; }
      items(): FixedArray<Row, N> { return this.rows; }
      first(): Row { return this.rows[0]; }
    }
    function show(s: Source<2>): void { console.log(s.first().name, s.items()[1].name); }
    const rows: FixedArray<Row, 2> = [{ name: "one" }, { name: "two" }];
    const shelf = new Shelf<2>(rows);
    show(shelf);
    const saved = shelf.items();
    const dynamic: Row[] = shelf.items();
    console.log(saved[0].name, dynamic[1].name);
  `);
  expect(r.rust.match(/fn items\(&self\) -> &\[Row; N\]/g)).toHaveLength(2);
  expect(r.rust.match(/fn first\(&self\) -> &Row/g)).toHaveLength(2);
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "one two\none two\n" });
});

native("keeps a fixed-array selection owned across different inputs", () => {
  const r = compileAndRun(`
    function pick<N extends number>(a: FixedArray<string, N>, b: FixedArray<string, N>, left: bool): string {
      return left ? a[0] : b[0];
    }
    const a: FixedArray<string, 1> = ["one"];
    const b: FixedArray<string, 1> = ["two"];
    console.log(pick(a, b, false).toUpperCase());
  `);
  expect(r.rust).toMatch(/fn pick<.*\) -> String/);
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "TWO\n" });
});

describe("arrays of a fixed size", () => {
  it("are Rust arrays, with sizes as const generics", () => {
    const code = rust(`
      function sum<N extends number>(xs: FixedArray<int, N>): int { return xs.reduce((a, b) => a + b, 0); }
      class Grid<R extends number, C extends number> {
        cells: FixedArray<FixedArray<int, C>, R>;
        constructor(cells: FixedArray<FixedArray<int, C>, R>) { this.cells = cells; }
      }
      const row: FixedArray<int, 3> = [1, 2, 3];
      const grid = new Grid([[1, 2], [3, 4], [5, 6]]);
      console.log(sum(row), sum([1, 2]), grid.cells[2][1]);
    `);
    expect(code).toContain("fn sum<const N: usize>(xs: &[i32; N]) -> i32 {");
    expect(code).toContain("struct Grid<const R: usize, const C: usize> {\n    cells: [[i32; C]; R],\n}");
    expect(code).toContain("impl<const R: usize, const C: usize> Grid<R, C> {");
    expect(code).toContain("let row: [i32; 3] = [1, 2, 3];");
    expect(code).toContain("Grid::<3, 2>::new([[1, 2], [3, 4], [5, 6]])");
  });

  it("are filled without a Vec", () => {
    const code = rust(`
      const zeros = new Array<int>(64).fill(0) as FixedArray<int, 64>;
      const bytes = new Array<byte>(16).fill(0) as FixedArray<byte, 16>;
      const names = new Array<string>(2).fill("ab") as FixedArray<string, 2>;
      console.log(zeros.length, bytes.length, names[1]);
    `);
    expect(code).toContain("let zeros = [0; 64];");
    expect(code).toContain("let bytes = [0u8; 16];");
    expect(code).toContain('let names = std::array::from_fn::<_, 2, _>(|_| String::from("ab"));');
  });

  it.each([
    ["a literal of another length", "const a: FixedArray<int, 3> = [1, 2];", "this array has 3 element(s), 2 given"],
    ["another length given to fill", "const a = new Array<int>(3).fill(0) as FixedArray<int, 4>;", "this array has 4 element(s), 3 given"],
    ["push", "let a: FixedArray<int, 2> = [1, 2];\na.push(3);", "push changes the length of a FixedArray"],
    ["an ordinary array", "const l = [1, 2];\nconst a: FixedArray<int, 2> = l;", "expected [i32; 2], found Vec<i32>"],
    ["an ordinary array as an argument", "function f(a: FixedArray<int, 2>): int { return a[0]; }\nconst l = [1, 2];\nconsole.log(f(l));", "expected [i32; 2], found Vec<i32>"],
    ["a spread", "function f(a: FixedArray<int, 2>): int { return a[0]; }\nconst l = [1];\nconsole.log(f([...l, 2]));", "expected [i32; 2], found Vec<i32>"],
    ["another size", "function f(a: FixedArray<int, 2>): int { return a[0]; }\nconst l: FixedArray<int, 3> = [1, 2, 3];\nconsole.log(f(l));", "expected [i32; 2], found [i32; 3]"],
    ["a literal for a size chosen by the caller", "function f<N extends number>(a: FixedArray<int, N>): FixedArray<int, N> { return [1, 2]; }", "cannot have the size N"],
    ["a size used as a type", "function f<N extends number>(n: N): int { return 1; }", "N is a size, not the type of a value"],
    ["a type used as a size", "const a: FixedArray<int, int> = [1];", "a size is a whole number or a parameter N extends number"],
    ["a number as a type", "const a: 4 = 4;", "only string literal types are supported"],
    ["an unused size", "class A<N extends number> { x: int = 1; }", "unused class type parameter N"],
  ])("refuse %s", (_, source, message) => {
    expect(compileError(source).message).toContain(message);
  });

  it("leave the name FixedArray to a program that declares it", () => {
    expect(rust("class FixedArray { a: int = 1; }\nconsole.log(new FixedArray().a);")).toContain("struct FixedArray {");
  });

  native("are read as any array, and copied where a T[] is needed", async () => {
    const r = compileAndRun(`
      interface Point { x: int; y: int }
      interface Board { cells: FixedArray<int, 3>; name: string }
      interface Shape { area(): int; }
      class Square implements Shape { side: int; constructor(side: int) { this.side = side; } area(): int { return this.side * this.side; } }
      class Ring<T, N extends number> {
        private items: FixedArray<T, N>;
        private next: int = 0;
        constructor(items: FixedArray<T, N>) { this.items = items; }
        put(value: T): void { this.items[this.next] = value; this.next = (this.next + 1) % this.items.length; }
        all(): T[] { return this.items.slice(0); }
      }
      function total(xs: int[]): int { let t = 0; for (const x of xs) t += x; return t; }
      function first<T, N extends number>(xs: FixedArray<T, N>): T { return xs[0]; }
      function names(): FixedArray<string, 2> { return ["a", "b"]; }
      function maybe(n: int): FixedArray<int, 2> | undefined { if (n > 1) return undefined; return [5, 6]; }

      const row: FixedArray<int, 3> = [1, 2, 3];
      const list: int[] = row;
      console.log(total(row), total([...row, 4]), list.length, row.includes(2), first(names()), names().join("-"));
      console.log(row.filter(x => x > 1).length, row.slice(1).length, row.concat([4]).length, [...row, ...row].length);
      const [p, q] = row;
      let ring = new Ring<string, 2>(["p", "q"]);
      ring.put("z");
      const points: FixedArray<Point, 2> = [{ x: 1, y: 2 }, { x: 3, y: 4 }];
      let sum = 0;
      for (const point of points) sum += point.x * point.y;
      console.log(p, q, ring.all().join(","), sum);
      const board: Board = { cells: [3, 1, 2], name: "b" };
      const copy = { ...board, name: "c" };
      const shapes: FixedArray<Shape, 2> = [new Square(1), new Square(2)];
      let area = 0;
      for (const shape of shapes) area += shape.area();
      console.log(copy.cells[0], board.cells.length, copy.name, board.name, area);
      const pair = maybe(1);
      if (pair) console.log(pair[1]);
      let rows: FixedArray<int, 2>[] = [];
      rows.push([1, 2]);
      let sorted: FixedArray<int, 3> = [3, 1, 2];
      sorted.sort((a, b) => a - b);
      let big = new Array<long>(2).fill(0) as FixedArray<long, 2>;
      big[0] += 3000000000;
      console.log(rows[0][1], sorted.join(" "), big[0], big[1]);
    `);
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "6 10 3 true a a-b\n2 2 4 6\n1 2 z,q 14\n3 3 c b 5\n6\n2 1 2 3 3000000000 0\n" });
  });

  native("give the output of Node.js", async () => {
    const file = "examples/fixedArrays.ts";
    const r = compileAndRun(readFileSync(file, "utf8"));
    const node = spawnSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", "examples/async/run.mjs", file], { encoding: "utf8" });
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "10 30 4\n60 150\n1 3 0 0 2 2 6 0 0 4\n" });
    expect(node.stdout).toBe(r.stdout);
  });
});
