// for...in, { [key]: value } and [a, b] = [b, a] (src/objectForms.ts), compared with Node.js.
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);
const using = (code: string) => `interface P { n: int; s: string }\nfunction f(p: P, xs: int[], k: string, a: int, b: int): void {\n  ${code}\n}\nconsole.log(1);\n`;

describe("object forms: the generated code", () => {
  it("holds the values under names that the program does not use", () => {
    const code = rust("let held1 = 1, b = 2; [held1, b] = [b, held1]; console.log(held1, b);");
    expect(code).toContain("let held2 = b;");
    expect(code).toContain("held1 = held2;");
  });

  it.each([
    ["for (const i in xs) console.log(i);", "Object.keys reads a Record or an interface"],
    ['let k2 = ""; for (k2 in p) console.log(k2);', "use for (const key in record)"],
    ["const q: P = { ...p, [k]: 1 }; console.log(q.n);", "needs fields of one type"],
    ['const q = { [k]: 1, z: "a" }; console.log(k);', "expected i32, found String"],
    ["[a, , b] = [1, 2, 3];", "assigns variables, fields and indexes"],
    ["[a, ...xs] = [1, 2];", "assigns variables, fields and indexes"],
    ["[a, b] = [1];", "2 values are expected"],
    ["const c = 1; let d = 2; [c, d] = [d, c]; console.log(c);", "cannot modify `c`"],
  ])("refuses %s", (code, message) => {
    expect(() => compile(using(code))).toThrow(message);
  });
});

const ALL = String.raw`

let r: Record<string, int> = { b: 1, a: 2, "10": 3 };
for (const k in r) { if (r[k] === 1) delete r[k]; else if (k === "zz") continue; }
for (const k in r) console.log(k, r[k] ?? 0);

const k = "z", n = 3;
const o = { [k]: 1, a: 2, ["p" + n]: n + 1 };
for (const key in o) console.log(key, o[key] ?? 0);
const e: Record<string, int> = { ...r, [k]: 5, a: 7 }; console.log(Object.keys(e).join(), e["a"] ?? 0);
const d: Record<string, double> = { [k]: 1 }; console.log(d["z"] ?? 0.5);
function tag(key: string, value: string): Record<string, string> { return { [key]: value }; }
console.log(tag("a", "b")["a"] ?? "-", tag("q", "w")["q"] ?? "-");
const lists: Record<string, int[]> = { [k]: [1, 2], y: [] }; console.log(lists["z"]?.length ?? 0, lists["y"]?.length ?? 9);
let a = 1, b = 2; [a, b] = [b, a]; console.log(a, b);
let xs = [1, 2, 3]; let i = 0; [xs[i], xs[2]] = [xs[2], xs[i]]; console.log(xs.join());
let s = "p", t = "q", w = "r"; [s, t, w] = [t, w, s + t]; console.log(s, t, w);
function pair(): [int, string] { return [9, "nine"]; } let p = 1; let q = "one"; console.log(p, q); [p, q] = pair(); console.log(p, q);
let f0 = 0, f1 = 1; for (let j = 0; j < 10; j++) [f0, f1] = [f1, f0 + f1]; console.log(f0);
class Two { x: string = "l"; y: string = "r"; flip(): void { [this.x, this.y] = [this.y, this.x]; } } let two = new Two(); two.flip(); console.log(two.x, two.y);
function shuffle(items: string[]): string[] { let out = [...items]; for (let j = out.length - 1; j > 0; j--) { const m = (j * 7) % (j + 1); [out[j], out[m]] = [out[m], out[j]]; } return out; }
console.log(shuffle(["a", "b", "c", "d"]).join(""));
`;

describe.skipIf(!hasRustc())("object forms: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-object-forms-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  it("all", async () => {
    const file = join(dir, "all.ts");
    writeFileSync(file, ALL);
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file]);
    const native = compileAndRun(ALL);
    expect(native).toMatchObject({ code: 0, warnings: "" });
    expect(native.stdout.replace(/\r/g, "").split("\n")).toEqual(node.stdout.replace(/\r/g, "").split("\n"));
  }, 300_000);

  it("the example, built with Cargo for its JSON", async () => {
    const file = "examples/objectForms.ts";
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file]);
    const native = await run(process.execPath, ["--import", "tsx", "src/index.ts", "run", file]);
    expect(native.stdout.replace(/\r/g, "")).toBe(node.stdout.replace(/\r/g, ""));
    expect(native.stderr).not.toContain("warning");
  }, 300_000);
});
