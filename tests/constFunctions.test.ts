import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());
const KB = `/** @const */
function kb(n: int): int { if (n < 0) throw new Error("negative size"); return n * 1024; }
`;

describe("@const functions", () => {
  it("become const fn, and the constants that call them Rust constants", () => {
    const code = rust(KB + "const unit = 2;\nconst LIMIT = kb(4) + unit;\nconsole.log(LIMIT);");
    expect(code).toContain("const fn kb(n: i32) -> i32 {");
    expect(code).toContain("const LIMIT: i32 = kb(4) + UNIT;");
    expect(code).not.toContain("LazyLock");
  });

  it("fill a static array, with while loops", () => {
    const code = rust(`/** @const */
      function squares(): FixedArray<int, 4> {
        let t = new Array<int>(4).fill(0) as FixedArray<int, 4>;
        for (let i = 0; i < 4; i++) t[i] = i * i;
        return t;
      }
      const SQUARES = squares();
      function at(i: int): int { return SQUARES[i]; }
      console.log(at(2));`);
    expect(code).toContain("static SQUARES_STATIC: [i32; 4] = squares();");
    expect(code).toContain("let SQUARES = &SQUARES_STATIC;");
    expect(code).toContain("while i < 4 {");
  });

  it("leave the other constants to the start of the program", () => {
    const code = rust('function size(): int { return 3; }\nconst A = size();\nconst NAMES = ["a"];\nfunction f(): int { return A + NAMES.length; }\nconsole.log(f());');
    expect(code).toContain("static A_STATIC: LazyLock<i32>");
    // The @const tag of JSDoc on a variable changes nothing.
    expect(rust("/** @const */\nconst A = 1;\nconsole.log(A);")).toContain("let A = 1;");
  });

  it.each([
    ["a list of texts", "function f(s: string[]): int { return 1; }", "the parameter `s` cannot be computed at compile time"],
    ["a growable array", "function f(): int { let xs: int[] = []; return 1; }", "`xs` cannot be computed at compile time"],
    ["console.log", "function f(): int { console.log(1); return 1; }", "`log` cannot run at compile time"],
    ["for...of", "function f(xs: FixedArray<int, 2>): int { let t = 0; for (const x of xs) t += x; return t; }", "for...of cannot run at compile time"],
    ["a function without the tag", "function f(): int { return g(); }\nfunction g(): int { return 1; }", "`g` cannot run at compile time"],
    ["a constant of the start", "function f(): int { return A; }\nfunction g(): int { return 1; }\nconst A = g();", "`A` cannot run at compile time"],
    ["a computed message", "function f(n: int): int { throw new Error(`${n}`); }", "has a literal message"],
    ["an async function", "async function f(): Promise<int> { return 1; }", "`f` cannot be a @const function"],
    ["a class", "class A { n: int = 1; }", "@const requires a function"],
  ])("refuse %s", (_, source, message) => {
    expect(compileError("/** @const */\n" + source).message).toContain(message);
  });

  native("give the output of Node.js, without warnings", () => {
    const file = "examples/compileTime.ts";
    const run = compileAndRun(readFileSync(file, "utf8"));
    const node = spawnSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file], { encoding: "utf8" });
    expect(node.status, node.stderr).toBe(0);
    expect(run.stdout).toBe(node.stdout);
    expect(run.warnings).toBe("");
  }, 60_000);

  native("stop the build when they throw", () => {
    expect(() => compileAndRun(KB + "const LIMIT = kb(-1);\nconsole.log(LIMIT);")).toThrow("evaluation panicked: negative size");
  }, 60_000);

  native("are shared between modules", () => {
    const dir = mkdtempSync(join(tmpdir(), "rust-ts-const-"));
    try {
      writeFileSync(join(dir, "sizes.ts"), `/** @const */
export function twice(n: int): int { return n * 2; }
/** @const */
function pair(): FixedArray<int, 2> { return [3, 4]; }
export const PAIR = pair();
export const WIDTH = twice(21);
`);
      writeFileSync(join(dir, "main.ts"), `import { twice, PAIR, WIDTH } from "./sizes";
const depth = twice(WIDTH) + 1;
export function main(): void { console.log(depth, PAIR[1], WIDTH); }
`);
      const run = spawnSync(process.execPath, ["--import", "tsx", "src/index.ts", "run", join(dir, "main.ts")], { encoding: "utf8" });
      expect(run.stderr).toBe("");
      expect(run.stdout.trim()).toBe("85 4 42");
      expect(readFileSync(join(dir, "main.rs"), "utf8")).toContain("const DEPTH: i32 = twice(crate::sizes::WIDTH) + 1;");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

it.skipIf(!hasRustc())("computes objects and sizes at compile time", () => {
  const source = `
interface Range { from: int; to: int; }
/** @const */
function range(a: int, b: int): Range { return { from: a < b ? a : b, to: a < b ? b : a }; }
/** @const */
function width(r: Range): int { return r.to - r.from; }
/** @const */
function fill<N extends number>(like: FixedArray<int, N>): int { let t = 0; for (let i = 0; i < like.length; i++) t += like[i]; return t; }
const W = width(range(9, 4)) * 2;
const ZERO = range(3, 1);
const row: FixedArray<int, 3> = [1, 2, 3];
console.log(W, ZERO.from, ZERO.to, fill(row));
`;
  expect(rust(source)).toContain("const W: i32 = width(&range(9, 4)) * 2;");
  expect(rust(source)).toContain("const fn fill<const N: usize>(like: &[i32; N]) -> i32 {");
  expect(compileAndRun(source)).toMatchObject({ code: 0, warnings: "", stdout: "10 1 3 6\n" });
});
