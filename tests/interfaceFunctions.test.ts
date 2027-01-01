// Interface methods that return a function (src/codegen/interfaceFunctions.ts) and variables whose
// first value is never read (src/codegen/unreadFirstValues.ts).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());

describe("an interface method that returns a function", () => {
  it("returns a box, and a class without the interface does not", () => {
    const code = rust(`interface Made { build(k: int): (n: int) => int }
class A implements Made { build(k: int): (n: int) => int { return n => n + k; } }
class B { build(k: int): (n: int) => int { return n => n + k; } }
const f = new A().build(1), g = new B().build(1);
console.log(f(1), g(1));`);
    expect(code.match(/fn build\(&self, k: i32\) -> Box<dyn Fn\(i32\) -> i32>/g)).toHaveLength(2);
    expect(code.match(/fn build\(&self, k: i32\) -> impl Fn\(i32\) -> i32/g)).toHaveLength(1);
  });

  native("works in a list of objects, with errors, state and functions of the program", async () => {
    const r = await compileAndRun(`interface Made { build(k: int): (n: int) => int; label(): (s: string) => string }
class A implements Made { base: int = 1;
  build(k: int): (n: int) => int { const b = this.base; return n => n + k + b; }
  label(): (s: string) => string { const t = "<A>"; return s => t + s; } }
class B implements Made {
  build(k: int): (n: int) => int { if (k > 5) return n => n; return n => { if (n > 50) throw new Error("too big"); return n * k; }; }
  label(): (s: string) => string { return s => s.toUpperCase(); } }
function use(m: Made): int { const f = m.build(2); return f(10); }
const ms: Made[] = [new A(), new B()];
for (const m of ms) { const f = m.build(3); const g = m.label(); console.log(f(4), g("x")); }
console.log(use(new A()), use(new B()));
try { const f = ms[1].build(2); f(60); } catch (e) { console.log((e as Error).message); }
interface Mid { wrap(next: (n: int) => int): (n: int) => int }
function double(n: int): int { return n * 2; }
class Add implements Mid { k: int; constructor(k: int) { this.k = k; } wrap(next: (n: int) => int): (n: int) => int { const k = this.k; return n => next(n + k); } }
class Same implements Mid { wrap(next: (n: int) => int): (n: int) => int { return next; } }
class Count implements Mid { wrap(next: (n: int) => int): (n: int) => int { let c = 0; return n => { c++; return next(n) + c; }; } }
class Double implements Mid { wrap(next: (n: int) => int): (n: int) => int { console.log(next(0)); return double; } }
const mids: Mid[] = [new Add(2), new Same(), new Count(), new Double()];
for (const m of mids) { const f = m.wrap(n => n * 10); console.log(f(1), f(1)); }`);
    expect(r.stderr).toBe("");
    expect(r.stdout).toBe("8 <A>x\n12 X\n13 20\ntoo big\n30 30\n10 10\n11 12\n0\n2 2\n");
    expect(r.warnings).toBe("");
  });
});

describe("a first value that nothing reads", () => {
  it.each([
    ["an assignment", "let a = 0; a = n; return a;", "let a: i32;"],
    ["both branches", "let a = 0; if (n > 1) { a = 1; } else { a = 2; } return a;", "let a: i32;"],
    ["a branch that returns", "let a = 0; if (n > 1) { a = 1; return a; } a = 2; return a;", "let a: i32;"],
    ["a later change", "let a = 0; a = n; a += 1; return a;", "let mut a: i32;"],
    ["a switch", "let a = 0; switch (n) { case 1: a = 5; break; default: a = 6; } return a;", "let a: i32;"],
    ["a call", "let a = f2(n); a = n; return a;", "#[allow(unused_assignments)]\n    let mut a = f2(n);"],
    ["a try block", "let a = 0; try { a = f2(n); } catch (e) { a = 2; } return a;", "#[allow(unused_assignments)]\n    let mut a = 0;"],
  ])("is dropped or silenced: %s", (_, body, line) => {
    const code = rust(`function f2(n: int): int { if (n > 9) throw new Error("x"); return n; }\nfunction f(n: int): int { ${body} }\nconsole.log(f(1));`);
    expect(code).toContain(line);
  });

  it.each([
    ["one branch", "let a = 0; if (n > 1) a = 1; return a;"],
    ["a loop", "let a = 5; for (let i = 0; i < n; i++) { a = i; } return a;"],
    ["its own value", "let a = 1; a = a + n; return a;"],
    ["an earlier read", "let a = 1; console.log(a); a = n; return a;"],
    ["a catch block", "let a = 1; try { a = f2(n); } catch (e) { console.log(a); } return a;"],
  ])("stays when it can be read: %s", (_, body) => {
    const code = rust(`function f2(n: int): int { if (n > 9) throw new Error("x"); return n; }\nfunction f(n: int): int { ${body} }\nconsole.log(f(1));`);
    expect(code).toMatch(/let mut a = [015];/);
    expect(code).not.toContain("unused_assignments");
  });

  native("gives no warning", async () => {
    const r = await compileAndRun(`function a(n: int): int { let t = 0; if (n > 9) { t = 1; return t; } t = n; return t; }
function b(n: int): int { let t = 0; if (n > 9) { return 7; } else { t = 1; } return t; }
function c(n: int): int { let t = 0; for (let i = 0; i < n; i++) { t = i; console.log(t); } return n; }
function d(xs: int[]): int { let t = -1; for (const x of xs) { let u = 0; if (x > 1) continue; u = x; console.log(u); } t = xs.length; return t; }
function e(): int { let xs: int[] = []; xs = [1, 2]; xs.push(3); return xs.length; }
function g(n: int): string { let s = "a"; s = \`v\${n}\`; const k = () => s; return k(); }
function h(n: int): string { let w = "x"; if (n > 1) { w = "a"; } else if (n > 0) { w = "b"; } else { w = "c"; } w += "!"; return w; }
function q(n: int): int { let t = 0; try { if (n > 1) throw new Error("x"); t = 5; } catch (e) { console.log("c"); } return t; }
function r(n: int): string { let m = "none"; try { if (n > 1) throw new Error("x"); m = "ok"; } catch (e) { m = "err"; } return m; }
function z(n: int): double { let myVal = 0.5; myVal = (n as double) * 1.5; return myVal; }
console.log(a(3), a(10), b(1), b(10), c(2), d([1, 2]), e(), g(4), h(2), h(1), h(0), q(1), q(2), r(1), r(2), z(3));`);
    expect(r.stderr).toBe("");
    expect(r.stdout).toBe("0\n1\n1\nc\n3 1 1 7 2 2 3 v4 a! b! c! 5 0 ok err 4.5\n");
    expect(r.warnings).toBe("");
  });
});

native("runs the example", async () => {
  const r = await compileAndRun(readFileSync("examples/interfaceFunctions.ts", "utf8"));
  expect(r.stderr).toBe("");
  expect(r.stdout).toBe("discount 48 medium\nshipping 68 medium\n");
  expect(r.warnings).toBe("");
});
