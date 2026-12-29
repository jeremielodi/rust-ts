import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const native = it.skipIf(!hasRustc());
const file = "examples/binaryData.ts";
const example = readFileSync(file, "utf8");

it("borrows buffers for both reading and writing", () => {
  const code = rust(example);
  expect(code).toContain("&mut [u8]");
  expect(code).toContain("&[u8]");
  expect(code).not.toMatch(/\.clone\(|\.to_vec\(/);
});

native("matches Node on a packet with unaligned fields", () => {
  const stdout = execFileSync(process.execPath, ["--import", "tsx", file], { encoding: "utf8" });
  expect(compileAndRun(example)).toMatchObject({ code: 0, stdout, warnings: "" });
});

native("handles every width and byte order", () => {
  const r = compileAndRun(`
    const bytes = new Uint8Array(24);
    const v: DataView = new DataView(bytes.buffer);
    v.setInt8(0, -5);
    v.setUint8(1, 255);
    v.setInt16(2, -300, true);
    v.setInt32(4, -123456);
    v.setUint32(8, 0x12345678, true);
    v.setFloat64(12, 3.125, false);
    console.log(v.getInt8(0), v.getUint8(1), v.getInt16(2, true), v.getInt32(4));
    console.log(v.getUint32(8), v.getUint32(8, true), v.getFloat64(12));
    console.log(bytes[0], bytes[1], bytes.length);
  `);
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "-5 255 -300 -123456\n2018915346 305419896 3.125\n251 255 24\n" });
});

native("copies typed arrays but shares the bytes of a DataView", () => {
  const r = compileAndRun(`
    let a = new Uint8Array([0, -1, 256, 258, -1.75]);
    const b = new Uint8Array(a);
    a[0] = 257;
    const v = new DataView(a.buffer, a.byteOffset, a.byteLength);
    v.setUint32(1, 0xdeadbeef);
    console.log(v.getUint32(1), a.toString(), b.toString());
  `);
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "3735928559 1,222,173,190,239 0,255,0,2,255\n" });
});

native("evaluates offsets, values and byte order once in source order", () => {
  const r = compileAndRun(`
    function n(x: int): int { console.log(x); return x; }
    function le(): boolean { console.log("le"); return true; }
    const a = new Uint8Array(8);
    const v = new DataView(a.buffer, n(1), n(5));
    v.setUint16(n(2), n(513), le());
    console.log(v.getUint16(n(2), le()));
  `);
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "1\n5\n2\n513\nle\n2\nle\n513\n" });
});

native.each([
  "new DataView(a.buffer, 5)",
  "new DataView(a.buffer, 1, 4)",
  "new DataView(a.buffer, 1, 2)",
])("checks the view bounds of %s", init => {
  const r = compileAndRun("const a = new Uint8Array(4); const v = " + init + "; console.log(v.getUint32(0));");
  expect(r.code).not.toBe(0);
  expect(r.stderr).toMatch(/out of range|out of bounds/);
});

it.each([
  ["a.push(1)", /fixed length/],
  ["a.length = 0", /fixed length/],
  ["v.setUint32(0)", /invalid arguments/],
  ["console.log(v.getUint16(0, 1))", /littleEndian/],
  ["console.log(v.getInt32(-1))", /negative byte offset/],
  ["console.log(v.getFloat64(1.5))", /integer byte offset/],
  ["console.log(v.getUint128(0))", /unsupported DataView/],
] as const)("rejects %s", (expr, message) => {
  expect(compileError("let a = new Uint8Array(8); const v = new DataView(a.buffer); " + expr + ";").message).toMatch(message);
});

it("keeps borrowed views local", () => {
  expect(compileError("class A { v: DataView; constructor(v: DataView) { this.v = v; } }").message).toMatch(/local borrow/);
  expect(compileError("function f(v: DataView): int { return v.byteOffset; }").message).toMatch(/position of this view/);
  expect(compileError("const b = new ArrayBuffer(4); const a = new Uint8Array(b); console.log(a[0], b.byteLength);").message).toMatch(/share their bytes/);
  expect(compileError("const a = new Uint8Array(4); const v = new DataView(a.buffer); const alias = v;").message).toMatch(/local borrow/);
});

it("requires the original buffer rather than silently discarding a slice offset", () => {
  const code = "const a = new Uint8Array(8); const part = a.subarray(2, 4); const v = new DataView(part.buffer);";
  expect(compileError(code).message).toMatch(/before subarray/);
});

it.skipIf(!hasRustc())("passes views to functions, over an ArrayBuffer or a subarray", () => {
  expect(compileAndRun(`
function read(v: DataView, at: int): int { return v.getInt32(at, true) + v.byteLength; }
function write(v: DataView, at: int, n: int): void { v.setInt32(at, n, true); }
let buf = new ArrayBuffer(16);
const view = new DataView(buf);
write(view, 4, 77);
console.log(read(view, 4), buf.byteLength);
let bytes = new Uint8Array(buf);
console.log(bytes[4], bytes.length);
let all = new Uint8Array([1, 0, 0, 0, 2, 0, 0, 0]);
const part = all.subarray(4);
const v2 = new DataView(part.buffer, part.byteOffset, part.byteLength);
console.log(v2.getInt32(0, true), v2.byteLength);
`)).toMatchObject({ code: 0, warnings: "", stdout: "93 16\n77 16\n2 4\n" });
});

native("prints what Node.js prints for examples/byteViews.ts", () => {
  const views = "examples/byteViews.ts";
  const stdout = execFileSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", views], { encoding: "utf8" });
  expect(compileAndRun(readFileSync(views, "utf8"))).toMatchObject({ code: 0, stdout, warnings: "" });
});
