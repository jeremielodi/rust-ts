// P7-7a: lazy iterators (iterator helpers, and array chains fused into one iterator).

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const native = it.skipIf(!hasRustc());
const USER = "interface User { name: string; age: int; tags: string[] }\n";

it("emits the iterator helpers as one Rust chain", () => {
  const out = rust(`function f(xs: int[]): int[] { return xs.values().filter(x => x > 1).map(x => x * 2).drop(1).take(3).toArray(); }
    function g(xs: int[], n: int): int[] { return xs.values().take(n).toArray(); }
    function h(us: User[]): string[] { return us.values().flatMap(u => u.tags).toArray(); }
    function k(xs: int[]): int[] { return Array.from(xs.values().map(x => x * 3)); }` + "\n" + USER);
  expect(out).toContain("xs.iter().copied().filter(|&x| x > 1).map(|x| x * 2).skip(1).take(3).collect::<Vec<_>>()");
  expect(out).toContain('xs.iter().copied().take(<usize as std::convert::TryFrom<i32>>::try_from(n).expect("the count of take must not be negative")).collect::<Vec<_>>()');
  expect(out).toContain("us.iter().flat_map(|u| u.tags.clone()).collect::<Vec<_>>()");
  expect(out).toContain("xs.iter().copied().map(|x| x * 3).collect::<Vec<_>>()");
});

it("fuses array chains that end in reduce, find, some, every, forEach, length or for...of", () => {
  const out = rust(USER + `
    function f(xs: int[]): int {
      const r = xs.filter(x => x % 2 === 0).map(x => x * 10).reduce((a, b) => a + b, 0);
      const big = xs.map(x => x * x).find(x => x > 10) ?? -1;
      for (const v of xs.map(x => x + 1)) console.log(v);
      return r + big;
    }
    function g(us: User[]): int { return us.filter(u => u.age > 18).length; }
    function h(us: User[]): string[] { return us.filter(u => u.age > 18).map(u => u.name.toUpperCase()); }
    function k(xs: int[]) { let total = 0; xs.filter(x => x > 1).forEach(x => { total += x; }); console.log(total, xs.map(x => x * 2).some(t => t > 5)); }`);
  expect(out).toContain("let r = xs.iter().copied().filter(|&x| x % 2 == 0).map(|x| x * 10).fold(0, |a, b| a + b);");
  expect(out).toContain("xs.iter().copied().map(|x| x * x).find(|&x| x > 10)");
  expect(out).toContain("for v in xs.iter().copied().map(|x| x + 1) {");
  expect(out).toContain("us.iter().filter(|&u| u.age > 18).count() as i32");
  // The users are not copied before the map: the closures borrow them.
  expect(out).toContain("us.iter().filter(|&u| u.age > 18).map(|u| u.name.to_uppercase()).collect::<Vec<_>>()");
  expect(out).toContain("xs.iter().copied().filter(|&x| x > 1).for_each(|x| {\n        total += x;\n    });");
  expect(out).toContain("xs.iter().copied().map(|x| x * 2).any(|t| t > 5)");
});

it("keeps JavaScript's order when a stage has an effect, or when the loop writes to the array", () => {
  const out = rust(`function g(x: int): int { console.log(x); return x; }
    function f(xs: int[]): int { return xs.map(x => g(x)).find(x => x > 1) ?? 0; }
    function h(xs: int[]): int { return xs.map(x => 10 / x).some(x => x > 1) ? 1 : 0; }
    function k() { let ys = [1, 2]; for (const y of ys.map(y => y * 2)) ys.push(y); }`);
  expect(out).toContain("xs.iter().map(|&x| g(x)).collect::<Vec<_>>().iter().find(");
  // An integer division by an element may stop the program: the stages stay apart.
  expect(out).toContain(".collect::<Vec<_>>().iter().any(");
  expect(out).toContain(".collect::<Vec<_>>().iter().copied() {\n        ys.push(y);");
});

it("counts the indices of the elements that reach each stage", () => {
  const out = rust(`function f(xs: int[]): int[] { return xs.values().filter((x, i) => i % 2 === 0).toArray(); }
    function g(xs: int[]): string[] { return xs.values().filter(x => x > 1).map((x, rank) => rank + ": " + x).toArray(); }
    function h(xs: int[]): int { return xs.values().map(x => x + 1).reduce((a, b, i) => a + b * i); }
    function k(xs: int[]): int { return xs.map(x => x * 2).findIndex((x, i) => x > i); }`);
  expect(out).toContain("xs.iter().copied().enumerate().filter(|&(i, _)| {\n        let i = i as i32;\n        i % 2 == 0\n    }).map(|(_, value)| value)");
  expect(out).toContain("xs.iter().copied().filter(|&x| x > 1).enumerate().map(|(rank, x)| {");
  // Without an initial value, the first element is the accumulator and the indices start at 1.
  expect(out).toContain([
    "        let mut __iter = xs.iter().copied().map(|x| x + 1);",
    '        let first = __iter.next().expect("reduce of empty array with no initial value");',
    "        __iter.enumerate().map(|(i, value)| (i + 1, value)).fold(first, |a, (i, b)| {",
  ].join("\n"));
  expect(out).toContain(".enumerate().position(|(i, x)| {");
});

it("iterates Map keys and values and Set values in insertion order", () => {
  const out = rust(`function f(m: Map<string, int>, s: Set<string>): boolean {
      const big = m.values().filter(v => v > 1).toArray();
      const long = m.keys().filter(k => k.length > 1).toArray();
      return big.length + long.length > 0 && s.values().some(v => v === "x");
    }`);
  expect(out).toContain("fn f(m: &OrderedMap<String, i32>, s: &OrderedSet<String>) -> bool {");
  expect(out).toContain("m.values().copied().filter(|&v| v > 1).collect::<Vec<_>>()");
  expect(out).toContain("m.keys().filter(|&k| {\n        let k = k.as_str();");
  expect(out).toContain("}).cloned().collect::<Vec<_>>()");
  expect(out).toContain("s.iter().any(|v| {");
});

it("loops over a chain, with a changed copy of each number", () => {
  const out = rust(USER + `function f(xs: int[], us: User[]) {
      for (let x of xs.values().take(2)) { x += 1; console.log(x); }
      for (const n of us.values().map(u => u.name)) console.log(n);
      for (const u of us.values().filter(u => u.age > 1)) console.log(u.name);
    }`);
  expect(out).toContain("for mut x in xs.iter().copied().take(2) {");
  expect(out).toContain("for n in us.iter().map(|u| u.name.clone()) {");
  expect(out).toContain("for u in us.iter().filter(|&u| u.age > 1) {");
});

it("refuses what Rust cannot do with an iterator", () => {
  const msg = (src: string) => compileError(src).message;
  expect(msg("function f(xs: int[]): int[] { const it = xs.values().map(x => x * 2); return it.toArray(); }"))
    .toBe("an iterator cannot be stored or passed around yet");
  expect(msg("function f() { let ys = [1]; for (const y of ys.values()) { ys.push(y); } }")).toBe("`ys` is modified while it is iterated");
  expect(msg("function f(xs: int[]): int[] { return xs.values().take(-1).toArray(); }")).toBe("the count of take must not be negative");
  expect(msg("function f(xs: int[]): int[] { return xs.values().flatMap(x => x * 2).toArray(); }")).toBe("the callback of flatMap must give an array");
  expect(msg(USER + "function f(us: User[]) { for (const u of us.values().filter(u => u.age > 1)) { u.age = 0; } }"))
    .toBe("the elements of an iterator chain cannot be modified");
});

native("prints what Node.js prints for the example, without warnings", () => {
  const file = "examples/lazyIterators.ts";
  const node = execFileSync(process.execPath, ["--import", "tsx", file], { encoding: "utf8" });
  const r = compileAndRun(readFileSync(file, "utf8"));
  expect(r.rust).toContain("orders.iter().filter(|&o| o.total >= 75).map(|o| o.customer.to_uppercase()).take(2).collect::<Vec<_>>()");
  expect(r).toMatchObject({ warnings: "", code: 0, stdout: node });
});

native("stops the program as JavaScript throws: a negative count, a reduce of nothing", () => {
  const take = compileAndRun(`function main(): void { const n = -1 + 0; console.log([1, 2].values().take(n).toArray().length); }`);
  expect(take.code).not.toBe(0);
  expect(take.stderr).toContain("the count of take must not be negative");
  const reduce = compileAndRun(`function main(): void { const xs: int[] = []; console.log(xs.values().reduce((a, b) => a + b)); }`);
  expect(reduce.code).not.toBe(0);
  expect(reduce.stderr).toContain("reduce of empty array with no initial value");
});
