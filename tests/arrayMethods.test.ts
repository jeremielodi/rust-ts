import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());
const node = (...args: string[]) =>
  spawnSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", ...args], { encoding: "utf8" });

describe("array and string methods", () => {
  it("become the methods of slices and Vec", () => {
    const code = rust(`
      let xs: int[] = [1, 2, 3];
      const word = "abc";
      console.log(xs.indexOf(2), xs.at(0), xs.at(-1), xs.at(1), xs.at(-2), word.indexOf("b"));
      xs.unshift(4);
      xs.shift();
      xs.reverse();
      xs.length = 0;
    `);
    for (const part of [
      "xs.iter().position(|value| *value == 2).map_or(-1, |i| i as i32)", "xs.first().copied()", "xs.last().copied()",
      "xs.get(1).copied()", "xs.iter().nth_back(1).copied()", 'text.find("b").map_or(-1, ',
      "xs.insert(0, 4);", "if !xs.is_empty() { xs.remove(0); }", "xs.reverse();", "xs.clear();",
    ]) expect(code).toContain(part);
  });

  it("fill a new array", () => {
    const code = rust(`
      const n = 4;
      const zeros = new Array<int>(8).fill(0);
      const bytes = new Array<byte>(n).fill(1);
      const halves: double[] = new Array(2).fill(0);
      console.log(zeros.length, bytes.length, halves.length);
    `);
    expect(code).toContain("let zeros = vec![0; 8];");
    expect(code).toContain("vec![1u8; <usize as std::convert::TryFrom<_>>::try_from(n)");
    expect(code).toContain("let halves: Vec<f64> = vec![0.0; 2];");
  });

  it.each([
    ["a constant", "const xs = [1];\nxs.shift();", "cannot modify a constant: xs"],
    ["the length of a constant", "const xs = [1];\nxs.length = 0;", "it is a constant"],
    ["the length of a FixedArray", "let xs: FixedArray<int, 2> = [1, 2];\nxs.length = 1;", "the length of a FixedArray cannot be changed"],
    ["the length of a view", "let xs = [1, 2];\nlet v = xs.subarray(0, 1);\nv[0] = 2;\nv.length = 0;", "a subarray has a fixed length"],
    ["the length of a string", 'let s = "a";\ns.length = 0;', "the length of a string cannot be changed"],
    ["a longer array", "let xs = [1];\nxs.length += 1;", "an array can only become shorter"],
    ["a value of another type", 'const xs = [1];\nconsole.log(xs.indexOf("a"));', "value incompatible with the array elements"],
    ["objects without equality", "interface P { x: int }\nconst xs: P[] = [{ x: 1 }];\nconsole.log(xs.indexOf(xs[0]));", "use findIndex"],
    ["the result of reverse on a variable", "let xs = [1];\nconst ys = xs.reverse();\nconsole.log(ys.length);", "its result is the same array"],
    ["the result of unshift", "let xs = [1];\nconsole.log(xs.unshift(1));", "the length that unshift returns"],
    ["an unknown array method", "const xs = [1];\nconsole.log(xs.copyWithin(0, 1).length);", "the array method copyWithin is not supported yet"],
    ["an unknown string method", 'console.log("a".normalize());', "the string method normalize is not supported yet"],
  ])("refuse %s", (_, source, message) => {
    const error = compileError(source);
    expect(error.message + " " + error.hint).toContain(message);
  });

  native("stop the program when length grows an array", async () => {
    const r = compileAndRun("let xs = [1];\nconst n = 5;\nxs.length = n;\nconsole.log(xs.length);");
    expect(r.code).not.toBe(0);
    expect(r.stdout).toBe("");
  });

  native("give the results of Node.js", async () => {
    const source = `
      class Tag { name: string; constructor(name: string) { this.name = name; } equals(o: Tag): boolean { return this.name === o.name; } }
      interface Row { id: int; tags: string[] }
      function drain(xs: int[]): int { let t = 0; let x = xs.shift(); while (x !== undefined) { t = t * 10 + x; x = xs.shift(); } return t; }
      function find(xs: string[], s: string): int { return xs.indexOf(s) + xs.lastIndexOf(s) * 10; }
      function has(xs: string[], s: string): boolean { return xs.indexOf(s.trim()) !== -1; }
      let xs: int[] = [1, 2, 3, 2, 1];
      console.log(xs.indexOf(2), xs.lastIndexOf(2), xs.indexOf(9), xs.indexOf(2, 2), xs.indexOf(1, -1), xs.indexOf(1, 99), xs.indexOf(xs[2]));
      console.log(xs.at(0), xs.at(-1), xs.at(7), xs.at(-2), xs.at(-9));
      for (const i of [0, 4, 5, -1, -5, -6]) console.log(xs.at(i));
      let cut = xs.splice(1, 2);
      console.log(cut.join(","), xs.join(","));
      xs.splice(1, 0, 7, 8); console.log(xs.join(","));
      xs.splice(-1); console.log(xs.join(","));
      cut = xs.splice(-2, 1, 5); console.log(cut.join(","), xs.join(","));
      xs.splice(50, 3, 6); console.log(xs.join(","));
      xs.splice(1, -4); console.log(xs.join(","));
      xs.unshift(0); xs.unshift(-2, -1); console.log(xs.join(","));
      xs.reverse(); console.log(xs.join(","), [...xs].reverse().join(","), xs.slice(1).reverse().join(","), xs.filter(x => x > 0).reverse().join(","));
      xs.length = 3; console.log(xs.join(","), xs.length); xs.length--; console.log(xs.length); xs.length -= 1; console.log(xs.length); xs.length = 0; console.log(xs.length);
      xs.push(4, 5, 6); console.log(drain(xs), xs.length, xs.shift(), xs.pop());
      let words = ["a", "b", "a"]; const w = "a";
      console.log(find(words, w), find(words, "z"), has(words, " b "), words.indexOf(w), words.at(-1) ?? "-", words.indexOf(w + ""));
      words.unshift(w); words.splice(1, 1, w, "q"); console.log(words.join(""), w);
      words.fill("k"); console.log(words.join(""));
      const fs: double[] = [1.5, 0, Math.sqrt(-1), 2]; console.log(fs.indexOf(0), fs.indexOf(Math.sqrt(-1)), fs.indexOf(2), fs.lastIndexOf(1.5));
      const tags = [new Tag("x"), new Tag("y")]; console.log(tags.indexOf(tags[1]));
      const n = 3;
      let zeros = new Array<int>(n).fill(0); let names = new Array<string>(2).fill("ab"); let wide: long[] = new Array<long>(2).fill(3); let halves: double[] = new Array(n).fill(0.5);
      zeros[1] += 4; names[0] += "c"; console.log(zeros.join(","), names.join(","), wide.length, halves.join(","));
      let grid = new Array<int[]>(2).fill([0, 0]); console.log(grid.length, grid[1].length);
      let row: Row = { id: 1, tags: ["m", "n"] }; row.tags.shift(); row.tags.unshift("z"); row.tags.length = 1; console.log(row.id, row.tags.join(","), row.tags.indexOf("z"));
      let rows = [[1, 2], [3]]; rows[0].shift(); rows[0].splice(0, 0, 9); console.log(rows[0].join(","), rows[0].shift() ?? 0);
      const s = "héé😀llo"; console.log(s.indexOf("l"), s.lastIndexOf("l"), s.indexOf("zz"), s.indexOf(""), s.lastIndexOf(""), s.at(0), s.at(-1), s.at(99), s.indexOf(w + "x"), s.toUpperCase().indexOf("O"));
      let fixed: FixedArray<int, 3> = [1, 2, 3]; fixed.reverse(); console.log(fixed.join(","), fixed.indexOf(1), fixed.at(-1)); fixed.fill(7); console.log(fixed.join(","));
      const last = names.pop(); if (last !== undefined) console.log(last.length);
      if (words.indexOf("k") >= 0 && words.indexOf("nope") < 0) console.log("ok");
      let view = zeros.subarray(0, 2); view.fill(1); console.log(zeros.join(","));
    `;
    const dir = mkdtempSync(join(tmpdir(), "rust-ts-array-"));
    try {
      const file = join(dir, "arrays.ts");
      writeFileSync(file, source);
      const r = compileAndRun(source);
      const expected = node(file);
      expect(expected.status).toBe(0);
      expect(r).toMatchObject({ code: 0, warnings: "", stdout: expected.stdout });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  native("run the example as Node.js does", async () => {
    const file = "examples/arrayMethods.ts";
    const r = compileAndRun(readFileSync(file, "utf8"));
    const expected = node("examples/async/run.mjs", file);
    expect(expected.status).toBe(0);
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: expected.stdout });
  });
});
