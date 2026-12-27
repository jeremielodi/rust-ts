import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";
import { needsUnwind } from "../src/cargo.js";

const example = readFileSync("examples/dispose.ts", "utf8");
const guard = example.slice(0, example.indexOf("function visit"));
const native = it.skipIf(!hasRustc());

it("generates a Drop implementation and consumes early releases", () => {
  const code = rust(example);
  expect(code).toContain("impl std::ops::Drop for Guard");
  expect(code).toContain("fn drop(&mut self)");
  expect(code).toContain("std::mem::drop(inner);");
  expect(code).not.toContain(".clone()");
  expect(needsUnwind(code, [])).toBe(true);
  expect(needsUnwind(rust("console.log(1);"), [])).toBe(false);
});

native("releases once in reverse order even on return", () => {
  expect(compileAndRun(example)).toMatchObject({ code: 0, warnings: "",
    stdout: "close inner\nafter drop\ndone\nclose outer\nclose inner\nclose outer\n" });
});

native("runs guards on continue, break and caught exceptions", () => {
  const result = compileAndRun(guard + `
    function work() {
      using first = new Guard("one");
      using second = new Guard("two");
      throw new Error("failed");
    }
    function main() {
      for (let i = 0; i < 3; i++) {
        using local = new Guard("loop");
        if (i === 0) continue;
        break;
      }
      try { work(); } catch (e) { console.log("caught"); }
    }`);
  expect(result).toMatchObject({code: 0, warnings: "",
    stdout: "close loop\nclose loop\nclose two\nclose one\ncaught\n"});
});

native("permits mutable methods and reads owned fields without moving them out", () => {
  const result = compileAndRun(guard.replace("\n  [Symbol.dispose]", '\n  rename() { this.name += "!"; }\n  [Symbol.dispose]') + `
    function main() {
      using guard = new Guard("ok");
      guard.rename();
      const name = guard.name;
      console.log(name);
    }`);
  expect(result).toMatchObject({code: 0, warnings: "", stdout: "ok!\nclose ok!\n"});
});

native("unwinds the guard on an uncaught throw", () => {
  const result = compileAndRun(guard + 'function main() { using g = new Guard("error"); throw new Error("boom"); }');
  expect(result.code).not.toBe(0);
  expect(result.stdout).toBe("close error\n");
});

it.each([
  ["using x = 1;", /using requires/],
  ['using x = new Guard("a"); drop(x); drop(x);', /after drop/],
  ['using x = new Guard("a"); drop(x); console.log(x.name);', /after drop/],
  ['using x = new Guard("a"); const y = x;', /cannot leave/],
  ['const n = 1; drop(n);', /owned non-Copy/],
  ['drop(new Guard("temp"));', /one local/],
  ['class Bad { static [Symbol.dispose]() {} }', /instance method/],
  ['class Bad { [Symbol.dispose](x: int) {} }', /without parameters/],
  ['class Bad { [Symbol.dispose](): int { return 0; } }', /returning void/],
] as const)("rejects invalid disposal: %s", (body, message) => {
  expect(() => rust(guard + body)).toThrow(message);
});

it("respects a user-defined drop function", () => {
  expect(rust("function drop(n: int) { console.log(n); } drop(2);")).toContain("drop(2);");
});
native("disposes the try scope before catch and finally", () => {
  const result = compileAndRun(guard + `
    function main() {
      using parent = new Guard("parent");
      try {
        using child = new Guard("child");
        throw new Error("stop");
      } catch (e) {
        console.log("caught");
      } finally {
        console.log("finally");
      }
    }`);
  expect(result).toMatchObject({ code: 0, stdout: "close child\ncaught\nfinally\nclose parent\n" });
});

it("does not derive Clone for an exported resource", () => {
  const code = rust(guard.replace("class Guard", "export class Guard"));
  expect(code).not.toContain("Clone");
});
