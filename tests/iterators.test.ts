import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const native = it.skipIf(!hasRustc());
const example = readFileSync("examples/iterators.ts", "utf8");

native("sorts across integer limits without subtracting comparator operands", () => {
  const result = compileAndRun(`
    let xs: int[] = [2147483647, -2147483647 - 1, 0, 0];
    xs.sort((a, b) => a - b);
    console.log(xs.join());
    xs.sort((a, b) => { return b - a; });
    console.log(xs.join());
  `, "debug");
  expect(result.stdout).toBe("-2147483648,0,0,2147483647\n2147483647,0,0,-2147483648\n");
  expect(result.rust).toContain("a.cmp(&b)");
  expect(result.rust).toContain("b.cmp(&a)");
  expect(result.rust).not.toContain("partial_cmp");
});

it("retains unordered float handling and arbitrary comparator arithmetic", () => {
  expect(rust("let xs = [1.5, 2.5]; xs.sort((a,b) => a - b);"))
    .toContain("partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal)");
  expect(rust("let xs = [1, 2]; xs.sort((a,b) => (a - b) * 2);")).toContain("(a - b) * 2");
});

native("uses a captured closure, a function parameter and a named predicate", () => {
  const result = compileAndRun(example);
  expect(result.rust).toContain("impl Fn(i32) -> i32");
  expect(result.rust).not.toContain(".to_vec()");
  expect(result).toMatchObject({ code: 0, warnings: "", stdout: "12\n4,6,8\n15\n4 3\nfalse true\n40\n" });
});

native("short circuits and handles empty inputs", () => {
  const result = compileAndRun(`
    const empty: int[] = [];
    console.log(empty.some(x => true), empty.every(x => false), empty.findIndex(x => true));
    console.log(empty.find(x => true) ?? 9, empty.reduce((acc, x) => acc + x, 7));
    let calls = 0;
    const found = [3, 5, 7].find((x, i) => { calls += 1; return i === 1; });
    console.log(found ?? 0, calls);
    console.log([1, 2, 3].reduce((a, b, i) => a + b * i));
  `);
  expect(result.stdout).toBe("false true -1\n9 7\n5 2\n9\n");
});

native("clamps slice bounds, keeps snapshots and handles strings", () => {
  const result = compileAndRun(`
    let names = ["ab", "c", "def"];
    const snapshot = names.slice(-99, 50);
    names.sort((a, b) => a.length - b.length);
    console.log(snapshot.join(), names.join(), names.slice(2, 1).length);
    console.log(names.find(s => s.length === 2) ?? "missing", names.findIndex((s,i) => i > 1));
    console.log(names.slice(-2).filter(s => s.length > 0).join());
    console.log(names.reduce((acc, s) => acc + s, ""));
  `);
  expect(result.stdout).toBe("ab,c,def c,ab,def 0\nab 2\nab,def\ncabdef\n");
  expect(result.rust).toContain("i32::cmp(");
});

native("fuses pure stages and keeps effectful callbacks eager", () => {
  const result = compileAndRun(`
    const xs = [1,2,3,4];
    console.log(xs.map(x => x * 2).filter(x => x > 2).map((x, i) => x + i).join());
    const ys = xs.map(x => { console.log(x); return x; }).map(x => { console.log(x + 10); return x; });
    console.log(ys.length);
  `);
  expect(result.rust.match(/collect::<Vec<_>>/g)).toHaveLength(3);
  expect(result.stdout).toBe("4,7,10\n1\n2\n3\n4\n11\n12\n13\n14\n4\n");
});

native("returns a closure and passes named, local and inline functions", () => {
  const result = compileAndRun(`
    function offset(by: int): (x: int) => int { return x => x + by; }
    function apply(f: (x: int) => int, n: int): int { return f(n); }
    function double(x: int): int { return x * 2; }
    const inc = offset(1);
    const plus: (x: int, y: int) => int = (x, y) => x + y;
    const twice = double;
    const xs = [1,2,3];
    console.log(xs.map(inc).join(), xs.reduce(plus, 0), twice(4));
    console.log(apply(double, 5), apply(x => x - 1, 6), inc(9));
  `);
  expect(result).toMatchObject({ code: 0, warnings: "", stdout: "2,3,4 6 8\n10 5 10\n" });
});

native("supports mutable captures and void callbacks", () => {
  const result = compileAndRun(`
    let sum = 0;
    const add = (x: int) => { sum += x; };
    [1, 2, 3].forEach(add);
    console.log(sum);
  `);
  expect(result.stdout).toBe("6\n");
});

it.each([
  ["[1].sort((a, b) => a - b, 1)", /arguments/],
  ["[[1]].every(x => x)", /always true/],
  ["[1].sort((a,b) => a > b)", /numeric/],
  ["[1].slice(true)", /integer/],
  ["[1].reduce((a,x) => true, 1)", /accumulator/],
  ["[1].find()", /arguments/],
])("rejects %s", (expr, error) => {
  expect(() => rust("const bad = " + expr + ";")).toThrow(error);
});
