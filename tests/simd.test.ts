import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { writeCargoProject } from "../src/cargo.js";
import { compileProject } from "../src/compiler.js";
import { compileAndRun, hasRustc } from "./helpers.js";

const example = readFileSync("examples/simd.ts", "utf8");
const block = (body: string) => "// SAFETY: fixed inputs and register operations only\nunsafe(() => { " + body + " });";
const native = it.skipIf(!hasRustc() || process.arch !== "x64");

it("keeps portable operations independent of x86 imports", () => {
  const p = compileProject(block("const x = f32x4.splat(1.5); console.log(x.lane(2));"));
  expect(p.features.has("wide")).toBe(true);
  expect(p.rust).not.toContain("x86_64");
});

native("executes the register operations with wrapping arithmetic", () => {
  const src = block('const lhs: u32 = 42; console.log(asmU32("xor", lhs, 3), asmU32("sub", 0, 1), asmU32("add", 4294967295, 1));');
  expect(compileAndRun(src)).toMatchObject({ code: 0, stdout: "41 4294967295 0\n", warnings: "" });
});

native("compares portable and SSE lanes", () => {
  const cwd = mkdtempSync(join(tmpdir(), "rust-ts-simd-"));
  try {
    const p = compileProject(example);
    writeCargoProject(cwd, p.rust, p.features, p.runtime);
    const out = execFileSync("cargo", ["run", "--quiet"], { cwd, encoding: "utf8", timeout: 100000,
      env: { ...process.env, RUSTFLAGS: "-Dwarnings" } });
    const expected = ["4 6 8 10", "4 6 8 10", "-0.5"];
    expect(out.trim().split(/\r?\n/)).toEqual([...expected, "0"]);
    if (process.env.RUST_TS_MIRI_ASM === "1")
      execFileSync("cargo", ["+nightly", "miri", "run"], { cwd, timeout: 60000 });
    if (process.env.RUST_TS_MIRI === "1") {
      const simd = compileProject(example.replace(/  console.log\(asmU32.*\n/, ""));
      writeCargoProject(cwd, simd.rust, simd.features, simd.runtime);
      const result = execFileSync("cargo", ["+nightly", "miri", "run"], { cwd, encoding: "utf8", timeout: 60000 });
      expect(result.trim().split(/\r?\n/)).toEqual(expected);
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 170000);

it.each([
  ["const a = f32x4.splat(1);", /unsafe/],
  ["function first(a: f32x4): f32 { return a.lane(0); }", /unsafe/],
  ['import { X86_64 } from "rust:std/arch/x86_64"; function sum(a: f32x4): f32x4 { return X86_64.addPs(a, a); }', /unsafe/],
  ['const n = asmU32("xor", 1, 2);', /unsafe/],
  [block('asmU32("mov", 1, 2);'), /asmU32/],
  [block('asmU32("add", -1, 1);'), /u32/],
  [block('asmU32("sub", 1, 4294967296);'), /u32/],
  [block("const a = f32x4.of(1, 2);"), /4 arguments/],
  [block('const a = f32x4.splat("x");'), /numeric/],
  [block("const a = f32x4.splat(1); a.lane(4);"), /lane index/],
  [block("const a = f32x4.splat(1); a.add(2);"), /operand/],
  [example.replace("SSE.addPs", "SSE.invalid"), /unsupported x86/],
  [example.replace("import {", "import type {"), /as a value/],
] as const)("rejects %s", (src, error) => expect(() => compileProject(src)).toThrow(error));
