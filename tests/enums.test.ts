// Step 13: enum → Rust enum, switch → match.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "../src/parser.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const native = it.skipIf(!hasRustc());

describe("enums: frontend", () => {
  it("lowers members with their values", () => {
    const [e] = parse('enum A { X, Y = 5, Z = -2 }\nenum B { S = "s" }').body;
    expect(e).toMatchObject({ kind: "EnumDecl", name: "A", members: [{ name: "X" }, { name: "Y", value: 5 }, { name: "Z", value: -2 }] });
  });

  it("groups consecutive case labels", () => {
    const [s] = parse("switch (x) { case 1: case 2: f(); break; default: g(); }").body;
    expect(s).toMatchObject({ kind: "SwitchStmt", cases: [{ tests: [{ value: 1 }, { value: 2 }], isDefault: false }, { tests: [], isDefault: true }] });
  });
});

describe("enums: generated Rust", () => {
  it("emits a Copy enum with explicit discriminants", () => {
    const out = rust("enum Level { Low = 1, Mid, High = 10 }\nconst l = Level.Mid;\nconst h = Level.High;\nconst o = Level.Low;");
    expect(out).toContain("#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]\nenum Level {\n    Low = 1,\n    Mid,\n    High = 10,\n}");
    expect(out).toContain("let l = Level::Mid;");
    expect(out).not.toContain("dead_code");
    expect(out).not.toContain("Display");
  });

  it("renames members to Rust variant names", () => {
    expect(rust("enum Mode { FAST_LANE, slow }\nconst a = Mode.FAST_LANE;\nconst b = Mode.slow;")).toContain("enum Mode {\n    FastLane,\n    Slow,\n}");
  });

  it("allows unused members (TS does not report them), except on exported enums", () => {
    expect(rust("enum E { A, B }\nconst a = E.A;")).toContain("#[allow(dead_code)]\n#[derive(");
    expect(rust("export enum E { A, B }\nconst a = E.A;")).not.toContain("dead_code");
  });

  it("prints like TypeScript: the value of a numeric enum, the text of a string enum", () => {
    const out = rust('enum N { A = 3 }\nenum S { B = "bee" }\nconsole.log(N.A, S.B);');
    expect(out).toContain('write!(f, "{}", *self as i32)');
    expect(out).toContain('f.write_str(match self {\n            S::B => "bee",\n        })');
    expect(out).toContain('println!("{} {}", N::A, S::B);');
  });

  it("keeps member comments", () => {
    expect(rust("enum E {\n  /** First. */\n  A, // a\n  B,\n}\nconst x = E.A;\nconst y = E.B;"))
      .toContain("enum E {\n    /** First. */\n    A, // a\n    B,\n}");
  });

  it("uses enums as Map keys and parameters (copied, never borrowed)", () => {
    const out = rust("enum E { A }\nfunction f(e: E): E { return e; }\nlet m = new Map<E, int>();\nm.set(f(E.A), 1);");
    expect(out).toContain("fn f(e: E) -> E {");
    expect(out).toContain("m.insert(f(E::A), 1);");
  });
});

describe("switch: generated Rust", () => {
  it("groups labels, puts default last and drops the final break", () => {
    const out = rust("function f(n: int): void {\n  switch (n) {\n    default: console.log(0); break;\n    case 1: case 2: console.log(1); break;\n  }\n}");
    expect(out).toContain('match n {\n        1 | 2 => println!("1"),\n        _ => println!("0"),\n    }');
  });

  it("adds `_ => {}` only when the labels do not cover every value", () => {
    expect(rust("function f(n: int): void { switch (n) { case 1: console.log(1); } }")).toContain("_ => {}");
    const enumSwitch = rust("enum E { A, B }\nfunction f(e: E): void { switch (e) { case E.A: console.log(1); break; case E.B: break; } }\nf(E.A); f(E.B);");
    expect(enumSwitch).toContain("E::B => {}\n    }");
    expect(enumSwitch).not.toContain("_ =>");
  });

  it("drops an unreachable default (no rustc warning)", () => {
    const out = rust("function f(b: bool): void { switch (b) { case true: console.log(1); break; case false: console.log(2); break; default: console.log(3); } }");
    expect(out).toContain('true => println!("1"),\n        false => println!("2"),\n    }');
    expect(rust("function f(b: bool): void { switch (b) { case true: console.log(1); break; case false: default: console.log(2); } }"))
      .toContain('true => println!("1"),\n        _ => println!("2"),');
  });

  it("matches strings with as_str, borrowed strings directly", () => {
    expect(rust('let s = "a";\nswitch (s) { case "a": console.log(1); }')).toContain("match s.as_str() {");
    expect(rust('function f(s: string): void { switch (s) { case "a": console.log(1); } }')).toContain("match s {");
  });

  it("turns a final switch whose cases all return into the function's value", () => {
    const out = rust("enum E { A, B }\nfunction f(e: E): int {\n  switch (e) {\n    case E.A: return 1;\n    case E.B: {\n      const x = 2;\n      return x * 2;\n    }\n  }\n}");
    expect(out).toContain("match e {\n        E::A => 1,\n        E::B => {\n            let x = 2;\n            x * 2\n        }\n    }\n}");
  });

  it("keeps return statements when a case returns early", () => {
    const out = rust("function f(n: int): int {\n  switch (n) {\n    case 1: if (n > 0) return 5; return 1;\n    default: return 0;\n  }\n}");
    expect(out).toContain("return 1;");
    expect(out).toContain("_ => {\n            return 0;\n        }");
  });

  it("keeps case comments", () => {
    const out = rust("function f(n: int): void {\n  switch (n) {\n    // one\n    case 1:\n      console.log(1); // print\n      break;\n  }\n}");
    expect(out).toContain('        // one\n        1 => {\n            println!("1"); // print\n        }');
  });
});

describe("enums and switch: diagnostics", () => {
  it.each([
    ["const enum E { A }", /const enum/],
    ['enum E { A = 1, B = "b" }', /mix numbers and strings/],
    ['enum E { A = "a", B }', /invalid TypeScript syntax/],
    ["enum E { A = 1.5 }", /integer/],
    ["enum E { A = 1, B = 1 }", /same value/],
    ["enum E { A }\nconsole.log(E.Z);", /has no member `Z`/],
    ["enum E { A }\nconst x = new E();", /is an enum/],
    ["enum E { A }\nconst n: int = E.A;", /neither a number nor a string|found enum `E`/],
    ["enum E { A }\nfunction f(e: E): void {}\nf(0);", /expected enum `E`/],
    ["enum E { A }\nconst a = E.A;\nconsole.log(a === 0);", /comparison between enum `E`/],
    ["enum E { A, B }\nconst a = E.A;\nconsole.log(a < E.B);", /does not apply to an enum/],
    ["function f(n: int): void { switch (n) { case 1: console.log(1); case 2: console.log(2); } }", /falls through/],
    ["function f(n: int): void { switch (n) { case 1: if (n > 0) break; console.log(1); break; } }", /`break` in the middle of a case/],
    ["function f(n: int, m: int): void { switch (n) { case m: break; } }", /constant value/],
    ["enum E { A }\nenum F { B }\nfunction f(e: E): void { switch (e) { case F.B: break; } }", /member of enum `E`/],
    ["function f(n: int): void { switch (n) { case 1: break; case 1: break; } }", /twice/],
    ["function f(x: double): void { switch (x) { case 1: break; } }", /floating-point/],
    ['function f(n: int): void { switch (n) { case "a": break; } }', /an integer/],
    ["function f(n: int): void { switch (n) { default: break; default: break; } }", /default/],
    ["enum E { A, B }\nfunction f(e: E): int { switch (e) { case E.A: return 1; } }", /every path/],
  ])("rejects %s", (source, error) => {
    expect(() => rust(source)).toThrow(error);
  });
});

describe("enums and switch: native", () => {
  native("runs examples/enums.ts like Node.js, without warnings", () => {
    const r = compileAndRun(readFileSync("examples/enums.ts", "utf8"));
    expect(r).toMatchObject({
      stdout: "light: 2\nlight: 1\nlight: 0\nlevel: 10 false true\nPOST write read\n11 21 -1 0\ngreens: 2\nstopping\n",
      code: 0,
      warnings: "",
    });
  });

  native("continue and nested-loop break inside a switch", () => {
    const r = compileAndRun(`
function main(): void {
  let total = 0;
  for (let i = 0; i < 6; i++) {
    switch (i % 3) {
      case 0:
        continue;
      case 1:
        for (let j = 0; j < 10; j++) {
          if (j == 2) break;
          total += 1;
        }
        break;
      default:
        total += 100;
    }
  }
  console.log(total);
}`);
    expect(r).toMatchObject({ stdout: "204\n", code: 0, warnings: "" });
  });
});
