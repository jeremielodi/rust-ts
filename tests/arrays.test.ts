import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const example = readFileSync("examples/arrays.ts", "utf8");
const native = it.skipIf(!hasRustc());

it("borrows inputs and only copies matching numbers", () => {
  const out = rust(example);
  expect(out).toContain(".filter(|&&n| n % 2 == 0).copied()");
  expect(out).toContain(".copied().map(|n| n * factor)");
  expect(out).toContain("values.contains(&3)");
  expect(out).toContain('names.join(",")');
  expect(out).not.toContain(".clone()");
});

native("chains methods, captures locals and keeps source arrays usable", () => {
  expect(compileAndRun(example)).toMatchObject({
    code: 0, warnings: "",
    stdout: "6, 12, 18\ntrue false\n#1 ADA | #2 GRACE | #3 LINUS\nAda,Grace,Linus\n",
  });
});

native("handles typed predicates, unused parameters and empty arrays", () => {
  const run = compileAndRun(`
    function contains(xs: string[], key: string): boolean {
      return xs.includes(key);
    }
    const xs = ["a", "bb", "c"];
    const kept = xs.filter((s: string, i: int): boolean => s.length === 1 && i > 0);
    console.log(kept.join(), xs.includes("a"), contains(xs, "d"));
    console.log(xs.map((_, i) => i).join("-"), xs.map(() => true).join());
    const empty: int[] = [];
    console.log(empty.map(n => n + 1).join(), empty.includes(1));
  `);
  expect(run).toMatchObject({ code: 0, warnings: "", stdout: "c true false\n0-1-2 true,true,true\n false\n" });
});

native("preserves comments, shadowing and captured owned strings", () => {
  const run = compileAndRun(`
    const prefix = "id";
    const n = 5;
    const labels = [1, 2].map(n => {
      // local label
      const label = prefix + n;
      return label;
    });
    console.log(labels.join(":"), n, prefix);
  `);
  expect(run.rust).toContain("// local label");
  expect(run).toMatchObject({ code: 0, warnings: "", stdout: "id1:id2 5 id\n" });
});

native("handles starting offsets and user-defined methods with the same names", () => {
  const run = compileAndRun(`
    class Scale { map(n: int): int { return n * 2; } }
    const scale = new Scale();
    const nums = [2, 4, 6];
    console.log(scale.map(3), nums.includes(2, 1), nums.includes(4, -2));
    const names = ["Ada", "Linus"];
    console.log(names.includes("Ada", -8), names.includes("Ada", 9));
    const long = names.filter((s, i) => i > 0 && s.length > 3);
    console.log(long.join());
  `);
  expect(run.rust).toContain("names.into_iter()");
  expect(run).toMatchObject({ code: 0, warnings: "", stdout: "6 false true\ntrue false\nLinus\n" });
});

native("captures owned values on repeated callbacks and supports nested maps", () => {
  const run = compileAndRun(`
    const tag = "x";
    const values = [1, 2];
    const tags = values.map(() => tag);
    const rows = values.map(x => values.map(y => x * y).join("+"));
    console.log(tags.join(""), rows.join(";"), tag);
  `);
  expect(run).toMatchObject({ code: 0, warnings: "", stdout: "xx 1+2;2+4 x\n" });
});

native("handles float membership and preserves trailing callback comments", () => {
  const run = compileAndRun(`
    const values = [1.5, 2.5];
    const doubled = values.map(x => x * 2.0 // scale
    );
    console.log(values.includes(1.5), doubled.includes(5.0));
  `);
  expect(run.rust).toContain("// scale");
  expect(run).toMatchObject({ code: 0, warnings: "", stdout: "true true\n" });
});

it.each([
  ["[1].includes(1, true)", /integer/],
  ["[1].filter(n => [n])", /always true/],
  ["[1].map((s: string) => s)", /mismatched/],
  ["[1].map(n => { console.log(n); })", /return/],
  ["[1].map()", /arguments/],
  ["[1].join(1)", /string/],
  ["[1].includes('one')", /incompatible/],
  ["[1].filter((x, i, a) => true)", /index/],
])("rejects %s", (expr, error) => {
  expect(() => rust("const bad = " + expr + ";")).toThrow(error);
});
