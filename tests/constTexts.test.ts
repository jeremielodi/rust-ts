// P8-6: texts in @const functions, and local constants computed by rustc.
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { hasRustc, runRust, rust } from "./helpers.js";

const C = "/** @const */\n";
const SQ = `${C}function sq(n: int): int { return n * n; }\n`;

describe("texts and local constants at compile time", () => {
  it("borrows the texts", () => {
    const code = rust(`${C}function size(n: int): string { return n > 9 ? "big" : "small"; }\n${C}function pick(a: string, b: string): string { return a === "" ? b : a; }\nconst L = size(3);\nfunction f(): string { return pick(L, size(10)); }\nconsole.log(f());`);
    expect(code).toContain("const fn size(n: i32) -> &'static str {");
    expect(code).toContain("const fn pick<'a>(a: &'a str, b: &'a str) -> &'a str {");
    expect(code).toContain("const L: &str = size(3);");
    expect(code).toContain('matches!(a.as_bytes(), b"")');
  });

  it("gives a local constant a Rust const", () => {
    const code = rust(`${SQ}function f(n: int): int {\n  ${C}  const sideLength = sq(3) + 1;\n  return n * sideLength;\n}\nconsole.log(f(2));`);
    expect(code).toContain("const SIDE_LENGTH: i32 = sq(3) + 1;");
    expect(code).toContain("n * SIDE_LENGTH");
  });

  it.each([
    ["a parameter", `${SQ}function f(n: int): int { ${C} const A = sq(n); return A; }`, "`n` is not known at compile time"],
    ["a plain function", `function g(): int { return 1; }\nfunction f(): int { ${C} const A = g(); return A; }`, "`g` cannot run at compile time"],
    ["a list", `function f(): int { ${C} const A = [1, 2]; return A[0]; }`, "cannot be computed at compile time"],
    ["let", `function f(): int { ${C} let a = 1; return a; }`, "@const requires a const"],
    ["a text built from others", `${C}function f(a: string): string { return a + "!"; }`, "building a text cannot run at compile time"],
    ["a switch on a text", `${C}function f(a: string): int { switch (a) { case "x": return 1; default: return 2; } }`, "a switch on a text"],
    ["two unknown texts", `${C}function f(a: string, b: string): boolean { return a === b; }`, "this comparison cannot run at compile time"],
  ])("refuses %s", (_, source, message) => {
    expect(() => rust(source)).toThrow(message);
  });

  it.skipIf(!hasRustc())("gives the output of Node.js", () => {
    const file = "examples/compileTimeTexts.ts";
    const r = runRust(compile(readFileSync(file, "utf8"), file));
    const node = spawnSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file], { encoding: "utf8" });
    expect(r).toMatchObject({ code: 0, warnings: "" });
    expect(node.stdout).toBe(r.stdout);
    expect(r.stdout).toBe("large\n120 large\n5\nmedium 6\n");
  });
});
