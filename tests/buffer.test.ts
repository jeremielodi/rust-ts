import { expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

it.skipIf(!hasRustc())("copies byte arrays, truncates integers and keeps embedded zeros", () => {
  const result = compileAndRun(`
    import { Buffer } from "node:buffer";
    function hex(b: Buffer): string { return b.toString("hex"); }
    let bytes = Buffer.from([0, -1, 256, 65]);
    const copy = Buffer.from(bytes);
    bytes[0] = 42;
    console.log(hex(bytes), copy.toString("hex"), copy.length);
    console.log(Buffer.from("01abFFxx02", "hex").toString("hex"), Buffer.from("123", "hex").length);
    console.log(Buffer.from([]).length, Buffer.from([255]).toString());
  `, "debug");
  expect(result).toMatchObject({ code: 0, stdout: "2aff0041 00ff0041 4\n01abff 1\n0 �\n" });
});

it.skipIf(!hasRustc())("measures UTF-8 bytes separately from UTF-16 units", () => {
  const result = compileAndRun(`
    const text = "é🌍";
    const b: Buffer = Buffer.from(text);
    console.log(text.length, Buffer.byteLength(text), b.length, b.toString("hex"), b.toString());
  `, "debug");
  expect(result.stdout).toBe("3 6 6 c3a9f09f8c8d é🌍\n");
});

it.each([
  ['Buffer.from("x", "base64");', /encoding/],
  ['Buffer.from(123);', /integer array/],
  ['Buffer.from([1]).toString("utf16le");', /encoding/],
  ['import type {Buffer} from "node:buffer"; Buffer.from("a");', /type only/],
])("diagnoses %s", (source, message) => expect(() => rust(source)).toThrow(message));
