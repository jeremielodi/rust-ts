import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const native = it.skipIf(!hasRustc());
const example = readFileSync("examples/arithmetic.ts", "utf8");

it("unwraps an optional field before calculating the net amount", () => {
  const out = rust(example);
  expect(out).toContain("let gross = line.price * line.quantity;");
  expect(out).toContain("let rate = line.discount.unwrap_or(0.0);");
  expect(out).toContain("gross * (1.0 - rate)");
});

native("calculates totals with absent and fractional discounts", () => {
  expect(compileAndRun(example)).toMatchObject({ stdout: "200 170 370\n", warnings: "", code: 0 });
});

native("respects arithmetic precedence, grouping and integer defaults", () => {
  const run = compileAndRun(`
    interface Line { price: number; quantity: number; discount?: number; }
    function total(line: Line): number {
      const gross = line.price * line.quantity;
      const rate = line.discount ?? 0;
      return gross * (1 - rate);
    }
    const line: Line = { price: 12, quantity: 3 };
    console.log(total(line), total({ price: 12, quantity: 3, discount: 1 }));
    console.log(2 + 3 * 4 - 5, (2 + 3) * (4 - 1), 8 - (3 - 2));
    console.log(line.discount ?? 2 + 3 * 4, (line.discount ?? 2) * 3 + 4);
  `);
  expect(run).toMatchObject({ stdout: "36 0\n9 15 7\n14 10\n", warnings: "", code: 0 });
});

native("keeps zero, false and empty strings and evaluates defaults lazily", () => {
  const run = compileAndRun(`
    interface Settings { count?: int; enabled?: boolean; title?: string; }
    function fallback(): int { console.log("called"); return 8; }
    function show(s: Settings) {
      const title = s.title ?? "untitled";
      console.log(s.count ?? fallback(), s.enabled ?? true, title.length);
    }
    show({ count: 0, enabled: false, title: "" });
    show({});
  `);
  expect(run).toMatchObject({ stdout: "0 false 0\ncalled\n8 true 8\n", warnings: "", code: 0 });
});

native("chains optional values and supports grouped logical expressions", () => {
  const run = compileAndRun(`
    interface Config { a?: int; b?: int; ok?: boolean; }
    function show(c: Config) {
      console.log(c.a ?? c.b ?? 3, (c.ok ?? true) && true);
    }
    show({ a: 0, b: 2, ok: false });
    show({ b: 2 });
    show({});
  `);
  expect(run).toMatchObject({ stdout: "0 false\n2 true\n3 true\n", warnings: "", code: 0 });
});

it.each([
  ["x.n ?? false", /mismatched/],
  ["x.n ?? 2.5", /mismatched/],
  ["x.n * 3", /optional/],
  ["x.n ?? 1 || 2", /parentheses/],
  ["true && false ?? true", /parentheses/],
  ['"text" - 1', /numbers/],
])("rejects %s", (expr, error) => {
  expect(() => rust("interface X { n?: int; } const x: X = {}; const y = " + expr + ";")).toThrow(error);
});
