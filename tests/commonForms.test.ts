// Array.from({ length: n }, f), structuredClone, decodeURIComponent, i++, j-- and new T(...); as a
// statement (src/arrayLengths.ts, src/expressionStatements.ts, src/codegen/structuredClones.ts,
// src/codegen/uriText.ts), compared with Node.js.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);

describe("common forms: the generated code", () => {
  it("makes an array from a range, without another array", () => {
    expect(rust("const n = 3;\nconst xs = Array.from({ length: n }, (_, i) => i * 2);\nconsole.log(xs.length);"))
      .toContain("(0..n).map(|i| i * 2).collect::<Vec<_>>()");
    expect(rust("const xs = [...Array(3).keys()];\nconsole.log(xs.length);")).toContain("(0..3).collect::<Vec<_>>()");
    expect(rust("for (const i of Array(3).keys()) console.log(i);")).toContain("for i in 0..3 {");
  });

  it("reads the collection of Array.from itself when the function has no effect", () => {
    const code = rust("const xs = [1, 2];\nconsole.log(Array.from(xs, x => x + 1).length, [...xs].map(x => x + 2).length);");
    expect(code).not.toContain("clone()");
    expect(rust("let xs = [1, 2];\nconst ys = [...xs].map(x => { xs.push(x); return x; });\nconsole.log(xs.length, ys.length);")).toContain("xs.clone()");
  });

  it("runs the updates of a for in order", () => {
    const code = rust("for (let i = 0, j = 5; i < j; i++, j--) console.log(i, j);");
    expect(code).toMatch(/i \+= 1;\n\s+j -= 1;/);
    expect(rust("for (let i = 0; i < 3; ++i) console.log(i);")).toContain("for i in 0..3 {");
  });

  it("clones a value", () => {
    const code = rust("interface P { tags: string[] }\nconst p: P = { tags: [] };\nlet q = structuredClone(p);\nq.tags.push(\"a\");\nconsole.log(p.tags.length, q.tags.length);");
    expect(code).toContain("let mut q = p.clone();");
  });

  it.each([
    ["const xs = Array.from({ length: 3 });", "the elements of the array need a value"],
    ["const xs = Array.from({ length: 3 }, (x, i) => x);", "`x` is always undefined here"],
    ["const xs = Array.from({ length: 1.5 }, (_, i) => i);", "the length of an array must be an integer"],
    ["class A { n = 1; }\nconst a = new A();\nconst b = structuredClone(a);", "an object of the class `A` would lose its methods"],
    ["class A { n = 1; }\ninterface B { list: A[] }\nconst b: B = { list: [] };\nconst c = structuredClone(b);", "an object of the class `A` would lose its methods"],
    ["const x = decodeURIComponent(3);", "decodeURIComponent expects one string"],
    ["let i = 0;\nconst j = ++i;", "prefix increment is not supported"],
    ["let i = 0;\nconst j = (i++, 3);", "SequenceExpression"],
  ])("refuses %s", (code, message) => {
    expect(() => compile(code)).toThrow(message);
  });
});

describe.skipIf(!hasRustc)("common forms: native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-forms-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  async function same(name: string, code: string): Promise<void> {
    const file = join(dir, name + ".ts");
    writeFileSync(file, code);
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file]);
    const native = compileAndRun(code);
    expect(native.warnings).toBe("");
    expect(native.stdout.replaceAll("\r\n", "\n")).toBe(node.stdout.replaceAll("\r\n", "\n"));
  }

  it("prints what Node.js prints for the example", async () => {
    await same("example", readFileSync("examples/commonForms.ts", "utf8"));
  }, 60_000);

  it("gives the arrays of Node.js", async () => {
    await same("arrays", `
function check(i: int): int { if (i === 2) throw new Error("no " + i); return i; }
const n = 3;
const grid: int[][] = Array.from({ length: 2 }, (_, r) => Array.from({ length: n }, (_, c) => r * n + c));
console.log(grid.map(row => row.join()).join(";"));
console.log(Array.from({ length: n - 5 }, (_, i) => i).length, Array.from({ length: 2 }, () => "x").join());
let calls = 0;
const seen = Array.from({ length: n }, (_, i) => { calls++; return i * calls; });
console.log(calls, seen.join());
try { console.log(Array.from({ length: 4 }, (_, i) => check(i)).join()); } catch (e) { console.log((e as Error).message); }
const m = new Map<string, int>([["b", 1], ["a", 2]]);
console.log(Array.from(m.values(), v => v * 10).join(), Array.from(m, ([k, v]) => k + v).join("&"), [...m.keys()].filter(k => k !== "b").join());
let xs = [1, 2];
console.log([...xs].map(x => { xs.push(x); return x * 2; }).join(), xs.length);
console.log(Array.from({ length: 9 }, (_, i) => i * i).filter(x => x % 2 === 0).reduce((a, b) => a + b, 0));
console.log([..."a😀b"].length);
outer: for (let i = 0, j = 10; i < j; i += 2, j--) { for (const x of [1, 2]) { if (x + i === 4) continue outer; console.log(i, j, x); } }`);
  }, 60_000);

  it("owns the fields of a record whose copy changes", async () => {
    await same("copies", `
interface Plan { room: string; seats: string[]; }
const seats = ["a"];
const plan: Plan = { room: "Blue", seats };
let d = structuredClone(plan);
d.room = "Green";
let e = { ...plan };
e.room = "Red";
let list = [plan];
list[0].seats.push("b");
console.log(plan.room, d.room, e.room, list[0].seats.length);`);
  }, 60_000);

  it("decodes as Node.js does, with the same errors", async () => {
    await same("uri", `
function read(s: string): string {
  try { return decodeURIComponent(s) + " " + decodeURI(s); } catch (e) { return (e as Error).name + " " + (e as Error).message; }
}
for (const s of ["a%20b", "%C3%A9%2F%23", "%", "%4", "%zz", "%E9", "%+1", "é+1", "%2f%41", ""]) console.log(read(s));
console.log(encodeURI("a b/é?x=[1]#z%"));`);
  }, 60_000);

  it("stops with the URIError outside a try", () => {
    const result = compileAndRun('const s = "%";\nconsole.log(decodeURIComponent(s));');
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain("URIError: URI malformed");
  }, 60_000);
});
