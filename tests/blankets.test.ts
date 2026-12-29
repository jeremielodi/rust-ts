import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const native = it.skipIf(!hasRustc());
const example = readFileSync("examples/blankets.ts", "utf8");
const base = `
  interface Show { show(): int; }
  interface Print { print(): int; }
  class Item implements Show { show(): int { return 3; } }
`;
const helper = `
  /** @blanket Print */
  function print<T extends Show>(x: T): int { return x.show() * 2; }
`;

native("matches Node and emits a single implementation for two classes", () => {
  const stdout = execFileSync(process.execPath, ["--import", "tsx", "examples/blankets.ts"], { encoding: "utf8" });
  const run = compileAndRun(example);
  expect(run.rust.match(/impl<T: Show> Print for T/g)).toHaveLength(1);
  expect(run.rust).not.toMatch(/impl Print for (Label|Status)/);
  expect(run.rust).toContain("<Label as Print>::print");
  expect(run).toMatchObject({ code: 0, stdout, warnings: "" });
});

native("groups methods and forwards borrowed strings", () => {
  const run = compileAndRun(base.replace("print(): int;", "print(): int; label(prefix: string): string;") + helper + `
    /** @blanket Print */
    function label<U extends Show>(item: U, prefix: string): string {
      return prefix + item.show();
    }
    const item = new Item();
    console.log(print(item), label(item, "id="));
  `);
  expect(run.rust.match(/Print for T/g)).toHaveLength(1);
  expect(run).toMatchObject({ code: 0, stdout: "6 id=3\n", warnings: "" });
});

native("resolves transitive bounds independently of declaration order", () => {
  const run = compileAndRun(base + `
    interface Total { total(): int; }
    /** @blanket Total */
    function total<U extends Print>(x: U): int { return x.print() + 1; }
  ` + helper + `
    function read<T extends Total>(x: T): int { return x.total(); }
    function forward<T extends Show>(x: T): int { return read(x); }
    const item = new Item();
    console.log(read(item), forward(item), item.total());
  `);
  expect(run).toMatchObject({ code: 0, stdout: "7 7 7\n", warnings: "" });
});

native("passes arguments and dispatches through a trait object", () => {
  const run = compileAndRun(`
    interface Step { step(): int; }
    interface Count { count(n: int): int; }
    /** @blanket Count */
    function count<T extends Step>(x: T, n: int): int { return x.step() + n; }
    class Clock implements Step {
      ticks: int = 0;
      step(): int { this.ticks++; return this.ticks; }
    }
    function read(x: Count): int { return x.count(5); }
    let clock = new Clock();
    console.log(read(clock));
  `);
  expect(run.rust).toContain("fn count(&mut self");
  expect(run).toMatchObject({ code: 0, stdout: "6\n", warnings: "" });
});

it.each([
  [base + helper + "class Both implements Show, Print { show(): int {return 1;} print(): int {return 2;} }", /already implements/],
  [base + helper + "\n/** @blanket Show */ function show<T extends Print>(x:T):int{return x.print();}", /cyclic/],
  [base + helper.replace("x: T", "x: int"), /first @blanket argument/],
  [base + helper.replace("extends Show", ""), /one bounded type parameter/],
  [base + helper.replace("print<T", "wrong<T"), /no method/],
  [base + helper.replace("x: T", "x: T, y: int"), /signature incompatible/],
  [base.replace("print(): int;", "print(): int; more(): int;") + helper, /missing blanket method/],
  [base + helper + "class Other {} function f<T extends Print>(x:T):int{return x.print();} f(new Other());", /does not implement/],
])("rejects invalid blanket #%#", (source, error) => {
  expect(() => rust(source)).toThrow(error);
});
