import { describe, expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());

const SHAPES = `
  interface Shape { area(): double; grow(k: double): void; }
  class Sq implements Shape { w: double = 1.5; area(): double { return this.w; } grow(k: double): void { this.w *= k; } }
  class Tr implements Shape { h: double = 2.5; area(): double { return this.h; } grow(k: double): void { this.h += k; } }
`;

describe("the value of an interface given to S extends Shape", () => {
  it("adds ?Sized where it is received, and nowhere else", () => {
    const code = rust(SHAPES + `
      function area<S extends Shape>(s: S): double { return s.area(); }
      function twice<S extends Shape>(s: S): double { return area(s) * 2.0; }
      function other<S extends Shape>(s: S): double { return s.area(); }
      const s: Shape = new Sq();
      console.log(twice(s), other(new Tr()));
    `);
    expect(code).toContain("fn area<S: Shape + ?Sized>(s: &S) -> f64 {");
    expect(code).toContain("fn twice<S: Shape + ?Sized>(s: &S) -> f64 {");
    expect(code).toContain("fn other<S: Shape>(s: &S) -> f64 {");
  });

  native("runs from an array, a parameter and a variable", async () => {
    const r = compileAndRun(SHAPES + `
      function area<S extends Shape>(s: S): double { return s.area(); }
      function twice<S extends Shape>(s: S): double { return area(s) * 2.0; }
      function grow<S extends Shape>(s: S): void { s.grow(3.0); }
      function use(s: Shape): double { return twice(s); }
      class Calc { sum<A extends Shape, B extends Shape>(a: A, b: B): double { return a.area() + twice(b); } }
      let all: Shape[] = [new Sq(), new Tr()];
      for (let s of all) grow(s);
      for (const s of all) console.log(area(s), twice(s), use(s));
      const one: Shape = new Tr();
      console.log(area(one), twice(new Sq()), use(new Sq()), new Calc().sum(one, new Sq()), new Calc().sum(all[0], all[1]));
    `);
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "4.5 9 9\n5.5 11 11\n2.5 3 3 5.5 15.5\n" });
  });

  native("works with the type arguments of a generic interface", async () => {
    const r = compileAndRun(`
      interface Source<T> { at(i: int): T; }
      class Evens implements Source<int> { at(i: int): int { return i * 2; } }
      class Odds implements Source<int> { at(i: int): int { return i * 2 + 1; } }
      function third<T, S extends Source<T>>(s: S): T { return s.at(3); }
      const all: Source<int>[] = [new Evens(), new Odds()];
      for (const s of all) console.log(third(s));
    `);
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "6\n7\n" });
  });

  it.each([
    ["function same<S extends Shape>(s: S): S { return s; }\nconst one: Shape = new Tr();\nconsole.log(same(one).area());",
      "the interface value Shape cannot be given to S: it is moved, stored or returned there, and its size is unknown"],
    ["function use(s: Shape): double { return s.area(); }\nfunction area<S extends Shape>(s: S): double { return use(s); }\nconst one: Shape = new Tr();\nconsole.log(area(one));",
      "S receives values of type Shape: it cannot be converted to Shape again"],
  ])("%s", (source, message) => {
    expect(compileError(SHAPES + source).message).toBe(message);
  });
});

describe("printing the value of an interface", () => {
  it.each([
    "const s: Shape = new Sq();\nconsole.log(s);",
    "const s: Shape = new Sq();\nconsole.log(`${s}`);",
    "const all: Shape[] = [new Sq()];\nconsole.log(all);",
    "interface Box { shape: Shape; }\nconst b: Box = { shape: new Sq() };\nconsole.log(b);",
  ])("is refused: %s", source => {
    const e = compileError(SHAPES + source);
    expect(e.message).toBe("a value of the interface Shape cannot be printed: its class is only known at run time");
    expect(e.hint).toContain("value.area()");
  });
});
