import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const native = it.skipIf(!hasRustc());
const example = readFileSync("examples/memoryLayout.ts", "utf8");

it("emits exact native representations and queries", () => {
  const code = rust(example);
  for (const attr of ["C", "C, packed", "C, align(16)", "u8"]) expect(code).toContain("#[repr(" + attr + ")]");
  expect(code).toContain("std::mem::size_of::<Header>()");
  expect(code).toContain("std::mem::align_of::<WireHeader>()");
});

native("measures padding and copies unaligned fields for printing", () => {
  expect(compileAndRun(example)).toMatchObject({ code: 0, warnings: "", stdout: "2 1024\n8 4\n5 1\n16 16\n1 255\n" });
});

native("keeps signed and unsigned discriminants and generic layout queries", () => {
  const r = compileAndRun(`
    /** @repr("i8") */
    enum Signed { Low = -128, Next, Last = 127 }
    /** @repr("u32") */
    enum Unsigned { Max = 4294967295 }
    function bytes<T>(): usize { return sizeOf<T>(); }
    console.log(Signed.Next, Unsigned.Max, bytes<FixedArray<u16, 3>>());
  `);
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "-127 4294967295 6\n" });
});

native("measures uninitialized storage on the native target", () => {
  expect(compileAndRun("console.log(sizeOf<MaybeUninit<u32>>(), alignOf<MaybeUninit<u32>>());"))
    .toMatchObject({ code: 0, stdout: "4 4\n", warnings: "" });
});

native("moves a string out of a checked local without unsafe", () => {
  const source = 'function f(): string { const s = new MaybeUninit<string>(); s.write("ok"); return s.assumeInit(); } console.log(f());';
  expect(rust(source)).not.toContain("unsafe");
  expect(compileAndRun(source)).toMatchObject({ code: 0, stdout: "ok\n", warnings: "" });
});

it.each([
  "const x = s.assumeInit();",
  "s.write(1); s.write(2); const x = s.assumeInit();",
  "s.write(1); const x = s.assumeInit(); const y = s.assumeInit();",
  "const alias = s;",
  "if (true) { s.write(1); } const x = s.assumeInit();",
])("rejects invalid slot use %s", tail => {
  expect(compileError("const s = new MaybeUninit<int>(); " + tail).message).toMatch(/MaybeUninit/);
});

it.each([
  ['/** @repr("u8") */ enum E { X = 255, Y }', /outside the range/],
  ['/** @repr("u8") */ enum E { X = -1 }', /outside the range/],
  ['/** @repr("u8") */ enum E { X = "x" }', /numeric enum/],
  ['/** @repr("u8") */ interface T { n: int }', /integer @repr/],
  ['/** @repr("X") */ interface T { n: int }', /expected @repr/],
  ["/** @packed @align(8) */ interface T { n: int }", /cannot be combined/],
  ["/** @packed */ interface T { name: string }", /Copy fields/],
  ["/** @align(3) */ interface T { n: int }", /power of two/],
  ["/** @align(0) */ interface T { n: int }", /power of two/],
  ["/** @align(8) @align(8) */ interface T { n: int }", /duplicate/],
  ["console.log(sizeOf());", /expected sizeOf/],
  ["console.log(alignOf<int>(1));", /expected alignOf/],
] as const)("rejects %s", (source, message) => {
  expect(compileError(source).message).toMatch(message);
});
