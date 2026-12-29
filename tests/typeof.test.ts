// typeof decided at compile time (src/codegen/typeofCheck.ts): generated code, errors, the
// example, and every typeof text of many values, compared with Node.js.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc } from "./helpers.js";

describe("typeof: generated Rust", () => {
  it("folds the test of a value of known type and keeps only the branch that runs", () => {
    const rust = compile('function f(n: double): string {\n  if (typeof n === "string") {\n    const s: string = n;\n    return s;\n  }\n  return `${n}`;\n}\n');
    expect(rust).toContain("fn f(n: f64) -> String {\n    crate::rust_ts_double_text(n).to_string()\n}");
    expect(rust).not.toContain("let s:");
  });

  it("keeps the else branch, and drops the code after a branch that leaves", () => {
    const rust = compile('function f(n: int): int {\n  if (typeof n !== "number") {\n    return 0;\n  } else {\n    return n + 1;\n  }\n}\nfunction g(n: int): int {\n  if (typeof n === "number") return n * 2;\n  return -1;\n}\n');
    expect(rust).toContain("fn f(n: i32) -> i32 {\n    n + 1\n}");
    expect(rust).toContain("fn g(n: i32) -> i32 {\n    n * 2\n}");
  });

  it("tests an optional value at run time, narrowed in its branch", () => {
    const rust = compile('function f(name: string | undefined): string {\n  if (typeof name === "string") {\n    return name.toUpperCase();\n  }\n  return "-";\n}\nfunction g(name: string | undefined): string {\n  if (typeof name === "undefined") return "none";\n  return name;\n}\n');
    expect(rust).toContain("if let Some(name) = name.as_deref() {\n        return name.to_uppercase();\n    }");
    expect(rust).toContain('let Some(name) = name else {\n        return String::from("none");\n    };');
  });

  it("gives the text of typeof as a value", () => {
    const rust = compile('function f(n: int, note: string | undefined, xs: int[]): void {\n  console.log(typeof n, typeof xs, `${typeof note}`);\n  const kind = typeof note;\n  console.log(kind, typeof note === "number");\n}\n');
    expect(rust).toContain('println!("number object {}", if note.is_some() { String::from("string") } else { String::from("undefined") });');
    expect(rust).toContain('let kind = if note.is_some() { String::from("string") } else { String::from("undefined") };');
    expect(rust).toContain('println!("{kind} false");');
  });

  it("simplifies && and || around a decided typeof", () => {
    const rust = compile('function f(n: int, s: string, flag: boolean): void {\n  if (typeof n === "number" && n > 2) console.log("a");\n  if (typeof s === "number" || flag) console.log("b");\n  if (!(typeof flag === "boolean")) console.log("c");\n  console.log(typeof n === "number" ? n : 0);\n}\n');
    expect(rust).toContain("if n > 2 {");
    expect(rust).toContain("if flag {");
    expect(rust).not.toContain('"c"');
    expect(rust).toContain('println!("{n}");');
  });

  it("names `_x` a variable that only typeof reads", () => {
    const rust = compile('function f(n: int, m: int): string {\n  const xs: int[] = [1];\n  return `${typeof n} ${typeof xs} ${m}`;\n}\n');
    expect(rust).toContain("fn f(_n: i32, m: i32) -> String {");
    expect(rust).toContain("let _xs: Vec<i32> = vec![1];");
    expect(rust).toContain('format!("number object {m}")');
  });

  it("knows the texts of enums, functions and objects", () => {
    const rust = compile('enum Level { Low, High }\nenum Color { Red = "red" }\ninterface P { x: int }\nfunction f(l: Level, c: Color, p: P, d: Date, cb: (x: int) => int): void {\n  console.log(typeof l, typeof c, typeof p, typeof d, typeof cb);\n}\n');
    expect(rust).toContain('println!("number string object object function");');
  });
});

describe("typeof: errors", () => {
  it.each([
    ['function g(): int { return 1; }\nfunction f(): boolean {\n  return typeof g() === "number";\n}\n', "typeof reads a variable or a field"],
    ['function f(a: int, b: string): boolean {\n  return typeof a === b;\n}\n', "typeof is compared with a string literal"],
    ['function f<T>(x: T): string {\n  return typeof x;\n}\n', "typeof needs a value whose type is known at compile time"],
    ['function f(a: int | undefined, b: string | undefined): boolean {\n  return typeof a === typeof b;\n}\n', "typeof of two optional values cannot be compared"],
  ])("%s", (source, message) => {
    expect(() => compile(source)).toThrow(message);
  });
});

/** A seeded generator, for a program that is the same on every run. */
function random(seed: number): () => number {
  return () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
}

const TEXTS = ["string", "number", "boolean", "undefined", "object", "function", "bigint", "symbol"];

/** Values of every kind, typeof of each one with every text and operator, in conditions and values. */
function differentialProgram(): string {
  const values: [string, string, string][] = [
    ["count", "int", "3"], ["ratio", "double", "0.25"], ["big", "long", "9"], ["word", "string", '"w"'], ["empty", "string", '""'],
    ["flag", "boolean", "false"], ["list", "int[]", "[1, 2]"], ["names", "Map<string, int>", "new Map<string, int>()"],
    ["seen", "Set<string>", "new Set<string>()"], ["dict", "Record<string, int>", "{}"], ["when", "Date", "new Date(0)"],
    ["point", "Point", "{ x: 1, y: 2 }"], ["level", "Level", "Level.High"], ["color", "Color", "Color.Red"],
    ["twice", "(n: int) => int", "(n: int): int => n * 2"],
    ["someText", "string | undefined", '"t"'], ["noText", "string | undefined", "undefined"],
    ["someCount", "int | undefined", "7"], ["noCount", "int | undefined", "undefined"],
    ["somePoint", "Point | undefined", "corner"], ["noPoint", "Point | undefined", "undefined"],
  ];
  const next = random(42);
  const pick = <T>(xs: T[]): T => xs[Math.floor(next() * xs.length)]!;
  const lines: string[] = [];
  const test = (name: string) => {
    const op = pick(["===", "!==", "==", "!="]);
    const text = JSON.stringify(pick(TEXTS));
    return next() < 0.5 ? `typeof ${name} ${op} ${text}` : `${text} ${op} typeof ${name}`;
  };
  for (const [name] of values) {
    lines.push(`  console.log("${name}", typeof ${name}, \`[\${typeof ${name}}]\`);`);
    lines.push(`  console.log(${TEXTS.map(t => `typeof ${name} === "${t}"`).join(", ")});`);
    lines.push(`  console.log(${TEXTS.map(t => `typeof ${name} !== "${t}"`).join(", ")});`);
  }
  for (let i = 0; i < 160; i++) {
    const [a] = pick(values), [b] = pick(values);
    const join = pick(["&&", "||"]);
    const condition = next() < 0.3 ? test(a) : next() < 0.5 ? `${test(a)} ${join} ${test(b)}` : `!(${test(a)}) ${join} flagOn`;
    if (next() < 0.6) {
      lines.push(`  if (${condition}) {\n    console.log("if ${i} then");\n  } else {\n    console.log("if ${i} else");\n  }`);
    } else lines.push(`  console.log("value ${i}", ${condition} ? "yes" : "no");`);
  }
  return `enum Level { Low, High }
enum Color { Red = "red", Blue = "blue" }
interface Point { x: int; y: int }

export function main(): void {
  const flagOn = ${"Math.random() < 2"};
  const corner: Point = { x: 3, y: 4 };
${values.map(([name, type, value]) => `  const ${name}: ${type} = ${value};`).join("\n")}
${lines.join("\n")}
  console.log(count, ratio, big, word, empty, flag, list.length, names.size, seen.size, Object.keys(dict).length, when.getTime());
  console.log(point.x, level === Level.High, color === Color.Red, twice(2), flagOn);
  console.log(someText ?? "-", noText ?? "-", someCount ?? 0, noCount ?? 0, somePoint?.x ?? 0, noPoint?.y ?? 0);
}
`;
}

describe.skipIf(!hasRustc())("typeof: Node and native", () => {
  it("prints what Node.js prints for the example", () => {
    const expected = execFileSync(process.execPath, ["--import", "tsx", "examples/async/run.mjs", "examples/typeof.ts"], { encoding: "utf8" });
    const result = compileAndRun(readFileSync("examples/typeof.ts", "utf8"), "debug", "typeof.ts");
    expect(result.warnings).not.toMatch(/warning/);
    expect(result.stdout).toBe(expected);
    expect(result.stdout).toContain("ink 4.25 note: BLUE noted\n");
  });

  it("decides else if, class fields, script statements and switch as Node.js does", () => {
    const program = [
      "class Counter {", "  value: int = 0;", "  label?: string;", "  kind(): string {",
      "    if (typeof this.value === \"string\") {", "      return \"text\";", "    } else if (typeof this.label === \"string\") {",
      "      return \"labelled\";", "    }", "    return typeof this.value;", "  }", "}",
      "function pick(flag: boolean, n: double): string {", "  if (flag) {", "    return \"flag\";",
      "  } else if (typeof n === \"string\") {", "    const s: string = n;", "    return s;", "  } else {", "    return \"number\";", "  }", "}",
      "const c = new Counter();", "let d = new Counter();", "d.label = \"x\";",
      "console.log(c.kind(), d.kind(), pick(false, 1.5), pick(true, 2.0));", "const total: double = 2.5;",
      "if (typeof total === \"number\") {", "  console.log(\"total\", total);", "} else {", "  console.log(\"never\");", "}",
      "switch (typeof total) {", "  case \"number\": console.log(\"switch number\"); break;", "  default: console.log(\"other\");", "}", "",
    ].join("\n");
    const dir = mkdtempSync(join(tmpdir(), "rust-ts-typeof-"));
    try {
      const file = join(dir, "script.ts");
      writeFileSync(file, program);
      const expected = execFileSync(process.execPath, ["--import", "tsx", file], { encoding: "utf8" });
      const result = compileAndRun(program, "debug");
      expect(result.warnings).not.toMatch(/warning/);
      expect(result.stdout).toBe(expected);
      expect(expected).toBe("number labelled number flag\ntotal 2.5\nswitch number\n");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("gives every text of typeof as Node.js does", () => {
    const program = differentialProgram();
    const dir = mkdtempSync(join(tmpdir(), "rust-ts-typeof-"));
    try {
      const file = join(dir, "kinds.ts");
      writeFileSync(file, program);
      const expected = execFileSync(process.execPath, ["--import", "tsx", "examples/async/run.mjs", file], { encoding: "utf8" });
      const result = compileAndRun(program, "debug");
      expect(result.warnings).not.toMatch(/warning/);
      expect(result.stdout).toBe(expected);
      expect(expected).toContain("noText undefined [undefined]");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
