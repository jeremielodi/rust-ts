import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const native = it.skipIf(!hasRustc());
const example = readFileSync("examples/conversions.ts", "utf8");

native("distinguishes integer wrapping, float saturation and checked conversion", () => {
  const result = compileAndRun(`
    const low = -1;
    const high = 256;
    const fraction = 3.75;
    const large = 300.5;
    console.log(low as u8, high as u8, fraction as u8, large as u8);
    console.log(tryInto<u8>(low).isErr(), tryInto<u8>(high).isErr());
  `);
  expect(result.stdout).toBe("255 0 3 255\ntrue true\n");
});

native("casts, checks range, parses numbers and counts Unicode correctly", () => {
  expect(compileAndRun(example)).toMatchObject({
    code: 0, warnings: "", stdout: "44 300 true 9\ngreen 42 255\ntrue true\n4 3 🌍 é\n",
  });
});

native("preserves numeric precedence and validates radix and signs", () => {
  const result = compileAndRun(`
    const n: int = -1;
    console.log((n as u8) < 250, (1 + 2) as double / 2.0, tryInto<u32>(n).isErr());
    console.log(tryInto<u8>(255).unwrap(), parseInt("  -20  ").unwrap(), parseInt("f", 1).isErr());
    console.log(parseInt<u64>("18446744073709551615").unwrap(), parseInt("1", 37).isErr());
  `);
  expect(result.stdout).toBe("false 1.5 true\n255 -20 true\n18446744073709551615 true\n");
});

native("splits strings with limits and preserves empty fields and UTF-16 indices", () => {
  const result = compileAndRun(`
    function first(text: string, sep: string): string { return text.split(sep, 2).join("|"); }
    console.log(first("a,,b", ","), "x:y:".split(":").join("-"), "".split("").length);
    console.log("café".slice(-99, -1), "abc".slice(2, 0).length, "abc".charAt(-1).length);
    console.log("🌍".slice(0, 1), "🌍".chars().join(), "é🌍".split("").length);
  `);
  expect(result.stdout).toBe("a| x-y- 0\ncaf 0 0\n� 🌍 3\n");
});

it.each([
  ["'a' as int", /numeric/],
  ["1 as string", /numeric/],
  ["tryInto<u8>(1.5)", /integer/],
  ["tryInto(1)", /type argument/],
  ["parseInt<double>('2')", /integer/],
  ["parseInt(2)", /string/],
  ["'abc'.slice(true)", /indices/],
  ["'abc'.split(42)", /separator/],
])("diagnoses %s", (expr, error) => {
  expect(() => rust("const bad = " + expr + ";")).toThrow(error);
});
