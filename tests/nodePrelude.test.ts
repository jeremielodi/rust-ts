// prelude/node.mjs: what rust-ts adds to JavaScript (Array.prototype.subarray), so that the
// examples that use it run under Node.js with the output of the native program.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { hasRustc, runRust } from "./helpers.js";

const node = (...args: string[]) =>
  execFileSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", ...args], { encoding: "utf8" });

describe("Node prelude: subarray", () => {
  it("gives a fixed-length view whose reads and writes go to the array", () => {
    const out = node("--input-type=module", "-e", `
      const values = [10, 20, 30, 40];
      const middle = values.subarray(1, -1);
      middle[0] = 99;
      const tail = values.subarray(-3);
      console.log(values.join(), middle.join(), middle.length, tail.join(), JSON.stringify(values.subarray(2)));
      values.subarray(0, 3).sort((a, b) => b - a);
      console.log(values.join(), middle.map(x => x + 1).join(), values.subarray(5).length, values.subarray(3, 1).length);
      try { middle.push(1); } catch (e) { console.log(e.message); }
    `);
    expect(out).toBe("10,99,30,40 99,30 2 99,30,40 [30,40]\n99,30,10,40 31,11 0 0\na subarray has a fixed length\n");
  });
});

describe.skipIf(!hasRustc())("Node prelude: the examples", () => {
  for (const [file, runner] of [["examples/views.ts", []], ["examples/borrowedReturns.ts", ["examples/async/run.mjs"]]] as const) {
    it(`prints what Node.js prints for ${file}`, () => {
      const native = runRust(compile(readFileSync(file, "utf8"), file));
      expect(native.warnings).toBe("");
      expect(native.stdout).toBe(node(...runner, file));
    });
  }
});
