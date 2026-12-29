// P8-3: the operator interfaces of the prelude. a.add(b) of a class that implements Add is
// &a + &b in Rust; t.get(i) and t.set(i, v) of an Index are t[i] and t[i] = v.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const example = readFileSync("examples/operators.ts", "utf8");

const scalar = `
class Scalar implements Add<Scalar, Scalar>, Sub<Scalar, Scalar>, Mul<int, Scalar>, Rem<int, int>, Neg<Scalar> {
  n: int;
  constructor(n: int) { this.n = n; }
  add(other: Scalar): Scalar { return new Scalar(this.n + other.n); }
  sub(other: Scalar): Scalar { return new Scalar(this.n - other.n); }
  mul(k: int): Scalar { return new Scalar(this.n * k); }
  rem(k: int): int { return this.n % k; }
  neg(): Scalar { return new Scalar(-this.n); }
}
`;

const names = `
class Names implements Index<int, string> {
  items: string[];
  constructor() { this.items = []; this.items.push("a"); this.items.push("b"); }
  get(i: int): string { return this.items[i]; }
  set(i: int, value: string): void { this.items[i] = value; }
}
`;

describe("operator interfaces: the generated code", () => {
  it("compiles the calls to borrowed operators and indexing", () => {
    const code = rust(example);
    for (const impl of ["Add<&Vec2> for &Vec2", "Sub<&Vec2> for &Vec2", "Mul<f64> for &Vec2", "Neg for &Vec2",
      "Index<i32> for Counters", "IndexMut<i32> for Counters"])
      expect(code).toContain("impl std::ops::" + impl);
    expect(code).toContain("(&a + &b).show(), (&a - &b).show(), (-&(&b * 2.0)).show()");
    expect(code).toContain("&(a + b) * 0.5");
    expect(code).toContain("counters[2] = counters[0] + 5;");
    expect(code).toContain("counters[i] *= 2;");
    expect(code).not.toContain(".clone()");
  });

  it("places parentheses by Rust precedence", () => {
    const code = rust(scalar + `
const a = new Scalar(7);
const b = new Scalar(2);
console.log(a.sub(b.add(a)).n, a.add(b).mul(3).n, a.mul(2).rem(4), a.neg().neg().n);
`);
    expect(code).toContain("(&a - &(&b + &a)).n, (&(&a + &b) * 3).n, &(&a * 2) % 4, (-&-&a).n");
  });

  it("keeps an ordinary method call without the interface", () => {
    const code = rust(`
class Total {
  n: int;
  constructor(n: int) { this.n = n; }
  add(other: Total): Total { return new Total(this.n + other.n); }
}
const a = new Total(1);
console.log(a.add(new Total(2)).n);
`);
    expect(code).toContain("a.add(&Total::new(2)).n");
  });

  it("keeps an interface of the program with the same name as a trait", () => {
    const code = rust(`
interface Add { add(n: int): int; }
class Offset implements Add {
  by: int;
  constructor(by: int) { this.by = by; }
  add(n: int): int { return n + this.by; }
}
const o = new Offset(2);
console.log(o.add(3));
`);
    expect(code).toContain("trait Add");
    expect(code).toContain("o.add(3)");
  });
});

describe("operator interfaces: diagnostics", () => {
  it("refuses an operator method that changes this", () => {
    const source = scalar.replace("add(other: Scalar): Scalar { return", "add(other: Scalar): Scalar { this.n = 0; return") +
      "let a = new Scalar(1);\nconsole.log(a.add(new Scalar(2)).n);\n";
    expect(compileError(source).message).toMatch(/add\(\) must only read this and its operand/);
  });

  it("checks the type arguments and the methods of an interface", () => {
    expect(compileError(scalar.replace("Neg<Scalar>", "Neg<Scalar, Scalar>")).message).toMatch(/Neg takes 1 type argument/);
    expect(compileError(scalar.replace("  neg(): Scalar { return new Scalar(-this.n); }\n", "")).message)
      .toMatch(/Neg needs a method neg\(\)/);
    expect(compileError(scalar.replace(", Neg<Scalar>", ", Neg<Scalar>, Neg<Scalar>")).message).toMatch(/duplicate implementation of Neg/);
  });

  it("asks get() and set() of an Index to read and write an element of an array field", () => {
    expect(compileError(names.replace("return this.items[i];", "return \"x\";")).message)
      .toMatch(/get\(\) of Index must return an element of an array field/);
    expect(compileError(names.replace("this.items[i] = value;", "this.items[0] = value;")).message)
      .toMatch(/set\(\) of Index must write its value at its index/);
    expect(compileError(names.replace("get(i: int)", "get(i: string)")).message).toMatch(/get\(\) of Index takes an integer/);
    expect(compileError(names.replace("get(i: int)", "get(i: long)")).message).toMatch(/set\(\) of Index takes an int index/);
  });
});

describe.skipIf(!hasRustc())("operator interfaces: Node and native", () => {
  it("prints what Node.js prints for examples/operators.ts, without warnings", () => {
    const node = execFileSync(process.execPath, ["--import", "tsx", "examples/operators.ts"], { encoding: "utf8" });
    expect(node).toBe("(4, 7.5) (-2, -3.5) (-6, -11)\n(2, 3.75) (1, 2) (3, 5.5)\n14 0 24\n");
    expect(compileAndRun(example)).toMatchObject({ code: 0, warnings: "", stdout: node });
  });

  it("runs arithmetic and indexing of values that are not copied", () => {
    const result = compileAndRun(scalar + names + `
const a = new Scalar(7);
const b = new Scalar(2);
console.log(a.sub(b.add(a)).n, a.add(b).mul(3).n, a.mul(2).rem(4), a.neg().neg().n, a.n, b.n);
let n = new Names();
const first = n.get(0);
n.set(1, first + "!");
n.set(0, "z");
console.log(n.get(0), n.get(1), first);
`);
    expect(result).toMatchObject({ code: 0, warnings: "", stdout: "-2 27 2 7 7 2\nz a! a\n" });
  });

  it("makes the local of a field that the constructor fills mutable", () => {
    const result = compileAndRun(`
class Grid {
  cells: int[];
  constructor(n: int) {
    this.cells = [];
    for (let i = 0; i < n; i++) this.cells.push(i);
    this.cells[0] = 9;
  }
}
console.log(new Grid(3).cells.join(","));
`);
    expect(result).toMatchObject({ code: 0, warnings: "", stdout: "9,1,2\n" });
  });
});
