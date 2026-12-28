import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());

const SHAPES = `
  interface Shape { area(): int; }
  class Square implements Shape { side: int; constructor(side: int) { this.side = side; } area(): int { return this.side * this.side; } }
  class Line implements Shape { size: int; constructor(size: int) { this.size = size; } area(): int { return this.size; } }
  function twice(a: Shape, b: Shape): int { return a.area() + b.area(); }
`;

describe("impl Trait", () => {
  it.each([
    ["new", "return new Square(n);"],
    ["a local variable", "const s = new Square(n); return s;"],
    ["a ternary", "return n > 1 ? new Square(n) : new Square(0);"],
    ["several returns", "if (n > 1) return new Square(n); return new Square(0);"],
    ["a switch", "switch (n) { case 1: return new Square(1); default: return new Square(n); }"],
  ])("hides the class given by %s", (_, body) => {
    expect(rust(SHAPES + `function make(n: int): Shape { ${body} }\nconsole.log(make(2).area(), twice(make(1), make(3)));`))
      .toContain("fn make(n: i32) -> impl Shape {");
  });

  it("works through a variable declared with the interface", () => {
    const code = rust(SHAPES + "function make(n: int): Shape { return new Square(n); }\nconst s: Shape = make(2);\nconsole.log(s.area(), twice(s, s));");
    expect(code).toContain("fn make(n: i32) -> impl Shape {");
    expect(code).toContain("let s = make(2);");
  });

  it.each([
    ["two classes", "return n > 1 ? new Square(n) : new Line(n);", "console.log(make(2).area());"],
    ["an array", "return new Square(n);", "let all: Shape[] = [];\nall.push(make(1));\nconsole.log(all[0].area());"],
    ["a field", "return new Square(n);", "interface Holder { shape: Shape; }\nconst h: Holder = { shape: make(1) };\nconsole.log(h.shape.area());"],
    ["a variable that changes class", "return new Square(n);", "let s = make(1);\ns = new Line(2);\nconsole.log(s.area());"],
    ["another function that returns it", "return new Square(n);", "function other(): Shape { return make(1); }\nconsole.log(other().area());"],
  ])("keeps a Box for %s", (_, body, use) => {
    expect(rust(SHAPES + `function make(n: int): Shape { ${body} }\n${use}`)).toContain("fn make(n: i32) -> Box<dyn Shape> {");
  });

  it("keeps a Box for an exported function, that another module may store", () => {
    expect(rust(SHAPES + "export function make(n: int): Shape { return new Square(n); }\nexport function main(): void { console.log(make(1).area(), twice(make(1), make(2))); }"))
      .toContain("pub fn make(n: i32) -> Box<dyn Shape> {");
  });

  native("compiles the boxed uses and the hidden ones", async () => {
    const r = compileAndRun(SHAPES + `
      function make(n: int): Shape { return n > 1 ? (n > 5 ? new Square(5) : new Square(n)) : new Square(0); }
      function stored(n: int): Shape { return new Square(n); }
      function mixed(n: int): Shape { return n > 1 ? new Square(n) : new Line(n); }
      const s: Shape = make(9);
      let all: Shape[] = [];
      all.push(stored(3));
      console.log(s.area(), make(2).area(), twice(s, make(1)), all[0].area(), mixed(1).area(), twice(mixed(2), s));
    `);
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "25 4 25 9 1 29\n" });
  });

  native("gives the output of Node.js", async () => {
    const file = "examples/returnedShapes.ts";
    const source = readFileSync(file, "utf8");
    expect(rust(source)).toContain("fn unit(large: bool) -> impl Shape {");
    const r = compileAndRun(source);
    const node = spawnSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", "examples/async/run.mjs", file], { encoding: "utf8" });
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "square 100 square 1 true\nsquare 4 rectangle 6\n" });
    expect(node.stdout).toBe(r.stdout);
  });
});
