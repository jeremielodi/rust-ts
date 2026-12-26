// `a || b` as a value (src/codegen/valueOr.ts): the left value when JavaScript sees it as true.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc } from "./helpers.js";

describe("|| as a value: generated Rust", () => {
  it("gives a default to an optional string", () => {
    const rust = compile('function f(v: string | undefined): string {\n  return v || "default";\n}\n');
    expect(rust).toContain('match v { Some(value) if !value.is_empty() => value, _ => String::from("default") }');
  });

  it("keeps the option when the right side is optional", () => {
    const rust = compile('function f(a: string | undefined, b: string | undefined): string {\n  return a || b || "z";\n}\n');
    expect(rust).toContain('match match a { Some(value) if !value.is_empty() => Some(value), _ => b } { Some(value) if !value.is_empty() => value, _ => String::from("z") }');
  });

  it("treats 0 and NaN as false", () => {
    const rust = compile("function f(n: int, x: double): string {\n  return `${(n || 50) * 2} ${x || 1.5}`;\n}\n");
    expect(rust).toContain("(match n { value if value != 0 => value, _ => 50 }) * 2");
    expect(rust).toContain("match x { value if value != 0.0 && !value.is_nan() => value, _ => 1.5 }");
  });

  it("leaves || between booleans alone", () => {
    const rust = compile("function f(a: boolean, b: boolean): boolean {\n  return a || b;\n}\n");
    expect(rust).toContain("a || b");
  });
});

const PROGRAM = `interface Item { label: string; size?: int; ratio?: double; inner?: Item }

function f(v: string | undefined, w: string | undefined, n: int, x: double, b: Item): void {
  const a = v || "default";
  const e = v || w || "z";
  const o = v || w;
  const s = a || "empty";
  const m = n || 50;
  const r = x || 0;
  const size = b.size || 10;
  const ratio = b.ratio || 1.5;
  const len = (v || "abc").length;
  const label = (b.inner || b).label || "?";
  console.log(a, e, o ?? "none", s, m, r, size, ratio, len, b.label || "?", label);
}

export function main(): void {
  f(undefined, "w", 0, 0 / 0, { label: "", size: 0 });
  f("", "", 3, 2.5, { label: "L", size: 7, ratio: 0.5, inner: { label: "I" } });
  f("v", undefined, -1, 0, { label: "L", inner: { label: "" } });
  f(undefined, undefined, 1, -0.0, { label: "x", ratio: 0.0 / 0.0 });
}
`;

describe.skipIf(!hasRustc())("|| as a value: Node and native", () => {
  it("chooses the values that Node.js chooses", () => {
    const dir = mkdtempSync(join(tmpdir(), "rust-ts-or-"));
    try {
      const file = join(dir, "or.ts");
      writeFileSync(file, PROGRAM);
      const expected = execFileSync(process.execPath, ["--import", "tsx", "examples/async/run.mjs", file], { encoding: "utf8" });
      const result = compileAndRun(PROGRAM, "debug");
      expect(result.warnings).not.toMatch(/warning/);
      expect(result.stdout).toBe(expected);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
