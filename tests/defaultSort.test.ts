// xs.sort() and xs.toSorted() without a function (src/codegen/defaultSort.ts), compared with Node.js.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);

describe("sort without a function: the generated code", () => {
  it.each([
    ['let xs: string[] = ["b", "a"];', "xs.sort();"],
    ["let xs: boolean[] = [true, false];", "xs.sort();"],
    ["let xs: int[] = [10, 9];", "xs.sort_by_cached_key(|n| n.to_string());"],
    ["let xs: bigint[] = [10n, 9n];", "xs.sort_by_cached_key(|n| n.to_string());"],
    ["let xs: double[] = [1.5, 1e21];", "xs.sort_by_cached_key(|x| crate::rust_ts_double_text(*x).to_string());"],
  ])("%s", (declaration, code) => {
    expect(rust(declaration + "\nxs.sort();\nconsole.log(xs.length);")).toContain(code);
  });

  it.each([
    ["let xs: (int | undefined)[] = [1]; xs.sort();", "sort needs a function here"],
    ["interface A { a: int }\nlet xs: A[] = [{ a: 1 }]; xs.sort();", "sort needs a function here"],
    ["const xs = [1]; xs.sort();", "cannot sort a constant"],
  ])("refuses %s", (source, message) => {
    expect(() => compile(source)).toThrow(message);
  });
});

const KINDS = `enum Level { Low, High, Mid }
enum Color { Red = "red", Blue = "blue" }
class Bag { items: string[] = ["b", "a"]; sizes: long[] = [10, 9]; tidy(): void { this.items.sort(); this.sizes.sort(); } both(): string[] { return this.items.sort(); } }
function arrange(list: string[]): string[] { return [...list].sort(); }
function change(list: int[]): void { list.sort(); }
let bag = new Bag(); bag.tidy(); console.log(bag.items.join(), bag.sizes.join(), bag.both().length);
console.log(arrange(["é", "z", "a", "Z"]).join(), ["b", "a"].map(x => x + "1").sort().join());
let ns: int[] = [3, 20, 100]; change(ns); console.log(ns.join());
let ds: double[] = [-0.0, 1e-7, NaN, Infinity, 5, 1.5, -2.25]; ds.sort(); console.log(ds.join());
let cs: Color[] = [Color.Red, Color.Blue]; cs.sort(); console.log(cs.join());
let ls: Level[] = [Level.Mid, Level.High, Level.Low]; ls.sort(); console.log(ls.join());
let ss: string[] = ["open", "paid", "closed"]; ss.sort(); console.log(ss.join());
const sorted = ns.sort(); console.log(sorted.length, [...new Set(["b", "a", "b"])].sort().join(), "c b a".split(" ").sort().reverse().join());
`;

describe.skipIf(!hasRustc())("sort without a function: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-sort-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  it.each([["example", ""], ["kinds", KINDS]])("%s", async (name, source) => {
    const file = name === "example" ? "examples/defaultSort.ts" : join(dir, name + ".ts");
    if (source) writeFileSync(file, source);
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file]);
    const native = compileAndRun(source || readFileSync(file, "utf8"));
    expect(native).toMatchObject({ code: 0, warnings: "" });
    expect(native.stdout.replace(/\r/g, "").split("\n")).toEqual(node.stdout.replace(/\r/g, "").split("\n"));
  }, 300_000);
});
