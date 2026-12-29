import { readFileSync } from "node:fs";
import { runMiri } from "./miri.js";
import { expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const source = readFileSync("examples/rawPointers.ts", "utf8");
const block = (body: string) => "// SAFETY: test compiler diagnostics only\nunsafe(() => { " + body + " });";

it("keeps the safety justification with the generated operations", () => {
  const code = rust(source);
  expect(code).toContain("// SAFETY:");
  expect(code).toContain("unsafe {");
  expect(code).toContain("std::mem::transmute::<u32, f32>");
});

it.skipIf(!hasRustc())("runs the pointer example without warnings", () => {
  expect(compileAndRun(source)).toMatchObject({ code: 0, stdout: "10 42\ntrue true\n1\n", warnings: "" });
});

it.runIf(process.env.RUST_TS_MIRI === "1")("checks generated code with Miri", () => {
  runMiri(rust(source) + "\n#[test] fn pointer_example() { main(); }\n");
}, 300_000);

it.each([
  ["unsafe(() => {});", /SAFETY/],
  ["// SAFETY: old comment\n\nunsafe(() => {});", /SAFETY/],
  ["function f(p: Ptr<int>): int { return p.read(); }", /unsafe/],
  [block("const a: int[] = [1]; const p = mutPtrOf(a);"), /mutable array/],
  [block("const a: int[] = [1]; const p = ptrOf(a); p.offset(1.5);"), /integer/],
  [block("unsafe(() => {});"), /callbacks/],
  ["// SAFETY:   \nunsafe(() => {});", /SAFETY/],
  ["const p = nullPtr<int>();", /unsafe/],
  ["const x = transmute<int, u32>(1);", /unsafe/],
  [block("const p = nullPtr<int>(); p.write(1);"), /MutPtr/],
  [block("const p = nullPtr<int>(); p.read(2);"), /argument count/],
  [block("const x = transmute<u8, u32>(1);"), /equal-width/],
  [block("const x = transmute<u8, boolean>(1);"), /equal-width/],
  [block("const p = nullPtr<string>(); p.read();"), /Copy/],
  [block("return;"), /control transfers/],
] as const)("rejects %s", (src, error) => expect(compileError(src).message).toMatch(error));
