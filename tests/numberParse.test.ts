// Numbers read from text (src/codegen/numberParse.ts): Number, parseFloat, Number.parseFloat and
// Number.parseInt with the rules of JavaScript, compared with Node.js.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc } from "./helpers.js";

describe("Number and parseFloat: generated Rust", () => {
  it("reads a double from a text", () => {
    const rust = compile('function f(text: string, port: string | undefined): double {\n  return Number(text) + parseFloat(text) + Number.parseFloat(text) + Number.parseInt(text, 16) + Number.parseInt(text);\n}\nfunction g(port: string | undefined): double {\n  return Number(port) || 3000;\n}\n');
    expect(rust).toContain("crate::rust_ts_number(text) + crate::rust_ts_parse_float(text) + crate::rust_ts_parse_float(text) + crate::rust_ts_parse_int(text, 16) + crate::rust_ts_parse_int(text, 0)");
    expect(rust).toContain("match port.as_deref().map_or(f64::NAN, |text| crate::rust_ts_number(text)) { value if value != 0.0 && !value.is_nan() => value, _ => 3000.0 }");
    expect(rust).toContain("pub fn rust_ts_number(text: &str) -> f64");
  });

  it("converts the other values", () => {
    const rust = compile("function f(n: int, x: double, b: boolean, d: Date): double {\n  return Number(n) + Number(x) + Number(b) + Number(d) + Number();\n}\n");
    expect(rust).toContain("n as f64 + x + f64::from(u8::from(b)) + d.get_time() + 0.0");
    expect(rust).not.toContain("rust_ts_number");
  });

  it("keeps the Result of the global parseInt", () => {
    const rust = compile('console.log(parseInt("42").unwrap());\n');
    expect(rust).toContain('String::from("42").trim().parse::<i32>()');
  });
});

describe("Number and parseFloat: errors", () => {
  it.each([
    ['console.log(Number("1", "2"));\n', "Number takes one value"],
    ["function f(xs: int[]): double {\n  return Number(xs);\n}\n", "Number converts a string, a number, a boolean or a date, not `Vec<i32>`"],
    ["function f(x: double): double {\n  return parseFloat(x);\n}\n", "parseFloat expects a string, not `f64`"],
    ['console.log(Number.parseInt("1", 2.5));\n', "the radix must be an integer"],
    ['console.log(Number.parseFloat("1", 2));\n', "wrong number of arguments for Number.parseFloat"],
    ['function f(text: string): int {\n  return parseInt(text) || 50;\n}\n', "a Result is not a value that || can test"],
  ])("%s", (source, message) => {
    expect(() => compile(source)).toThrow(message);
  });
});

const TEXTS = ["", " ", "42", " 42 ", "-0", "+5", "1e3", "1E-7", "1e21", "0.1", ".5", "5.", ".", "-.5e-3", "12px", "0x1F", "0X1f",
  "0o17", "0O17", "0b101", "0B2", "-0x10", "+0x10", "0x", "0xz", "0x-1", "Infinity", "-Infinity", "+Infinity", "infinity", "Infinityx",
  "NaN", "1_000", "١٢", "\u00a0 7 \ufeff", "\n3\t", "\u2028 4 \u3000", "9007199254740993", "123456789012345678901234567890",
  "0x1fffffffffffff1", "0x20000000000001", "0x20000000000003", "0x" + "f".repeat(40), "0b" + "1".repeat(70), "1" + "0".repeat(330),
  "0".repeat(400) + "1", "1e", "1e+", "2e-", "1e-400", "1e400", "3.14abc", "--5", "+-5", "0.0000001", "1.7976931348623159e308",
  "5e-324", "2.4703282292062328e-324", "08", "0z", "z", "zz", "  -  1", "1 2", "١", "0.1e1.5", "00.5", "-00", "1.e3", ".e3", "e3",
  "+.5", "-.", "123456789", "4294967296", "18446744073709551616", "0xFFFFFFFFFFFFFFFF", "ZZZZZZZZZZZZZZZZ", "zzzzzzzzzzzzzzzzzzzzzz"];
const RADIXES = [0, 2, 3, 8, 10, 16, 32, 36, 1, 37, -1];

// The text of a double, the same in Rust and in JavaScript: rust-ts prints infinities,
// -0 and the exponent forms of doubles as Rust does.
const PROGRAM = `const TEXTS: string[] = ${JSON.stringify(TEXTS)};
const RADIXES: int[] = ${JSON.stringify(RADIXES)};

function show(x: double): string {
  if (Number.isNaN(x)) return "NaN";
  if (x > 1.7976931348623157e308) return "Infinity";
  if (x < -1.7976931348623157e308) return "-Infinity";
  if (x === 0) return 1 / x < 0 ? "-0" : "0";
  let y = x;
  let k = 0;
  while (Math.abs(y) >= 1e21) {
    y = y / 1e21;
    k++;
  }
  while (Math.abs(y) < 0.000001) {
    y = y * 1e21;
    k--;
  }
  return k === 0 ? \`\${y}\` : \`\${y}*1e21^\${k}\`;
}

export function main(): void {
  for (const t of TEXTS) {
    let parts: string[] = [show(Number(t)), show(parseFloat(t)), show(Number.parseFloat(t)), show(Number.parseInt(t))];
    for (const r of RADIXES) parts.push(show(Number.parseInt(t, r)));
    console.log(encodeURIComponent(t), parts.join(" "));
  }
  const missing: string | undefined = undefined;
  const present: string | undefined = " 8 ";
  console.log(show(Number(missing)), show(Number(present)), show(Number.parseInt(present)), show(parseFloat(present ?? "")));
  console.log(show(Number(true)), show(Number(false)), show(Number(7)), show(Number(2.5)), show(Number()));
  console.log(show(Number("abc") || 10), show(Number("0") || 11), show(Number(" 12 ") || 13), show(Number.parseInt("7px") || 50));
}
`;

describe.skipIf(!hasRustc())("Number and parseFloat: Node and native", () => {
  it("prints what Node.js prints for the example", () => {
    const expected = execFileSync(process.execPath, ["--import", "tsx", "examples/async/run.mjs", "examples/quantities.ts"], { encoding: "utf8" });
    const result = compileAndRun(readFileSync("examples/quantities.ts", "utf8"), "debug", "quantities.ts");
    expect(result.warnings).not.toMatch(/warning/);
    expect(result.stdout).toBe(expected);
    expect(result.stdout).toContain("page 1, limit 100\n");
  });

  it("reads the numbers that Node.js reads", () => {
    const dir = mkdtempSync(join(tmpdir(), "rust-ts-number-"));
    try {
      const file = join(dir, "numbers.ts");
      writeFileSync(file, PROGRAM);
      const expected = execFileSync(process.execPath, ["--import", "tsx", "examples/async/run.mjs", file], { encoding: "utf8" });
      const result = compileAndRun(PROGRAM, "debug");
      expect(result.warnings).not.toMatch(/warning/);
      expect(result.stdout.split("\n")).toEqual(expected.split("\n"));
      expect(expected.split("\n").length).toBeGreaterThan(80);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
