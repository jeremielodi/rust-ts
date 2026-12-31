// Conditions on values that are not optional (src/codegen/plainTruth.ts, src/booleanCalls.ts), compared with Node.js.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);
const inside = (test: string) => `interface U { name: string }
enum Level { Low, High }
function f(s: string, n: int, x: double, b: bigint, xs: int[], u: U, m: Map<string, int>, l: Level, ok: boolean): int {
  if (${test}) return 1;
  return 0;
}
console.log(1);`;

describe("conditions on plain values: the generated code", () => {
  it.each([
    ["s", "if !s.is_empty() {"],
    ["!s", "if s.is_empty() {"],
    ["!!s", "if !s.is_empty() {"],
    ["Boolean(s)", "if !s.is_empty() {"],
    ["!s.trim()", "if s.trim().is_empty() {"],
    ["n", "if n != 0 {"],
    ["!n", "if n == 0 {"],
    ["x", "if x.abs() > 0.0 {"],
    ["!x", "if !(x.abs() > 0.0) {"],
    ["!b", "if b.sign() == num_bigint::Sign::NoSign {"],
    ["xs.length", "if !xs.is_empty() {"],
    ["!xs.length", "if xs.is_empty() {"],
    ["!u.name", "if u.name.is_empty() {"],
    ["s && !n", "if !s.is_empty() && n == 0 {"],
    ["!(s || ok)", "if !(!s.is_empty() || ok) {"],
    ["!n === ok", "if (n == 0) == ok {"],
    ["ok", "if ok {"],
  ])("%s", (test, code) => {
    expect(rust(inside(test))).toContain(code);
  });

  it("uses them in loops, ternaries, values and callbacks", () => {
    const code = rust('let n: int = 3;\nwhile (n) { n--; }\nconst s: string = "a";\nconst t = !!s;\nconsole.log(t, s ? 1 : 2, ["a", ""].filter(Boolean).length);');
    expect(code).toContain("while n != 0 {");
    expect(code).toContain("let t = !s.is_empty();");
    expect(code).toContain("if !s.is_empty() { 1 } else { 2 }");
  });

  it.each([
    ["xs", "an array is always true in a condition, also when it is empty"],
    ["!u", "this value is always true in a condition"],
    ["!m", "this value is always true in a condition"],
    ["l", "the condition must be a boolean, not `Level`"],
  ])("refuses %s", (test, message) => {
    expect(() => compile(inside(test))).toThrow(message);
  });

  // In JavaScript, `ok && name` as a value gives the name, not a boolean.
  it.each([
    ["ok && s", "`&&` applies to booleans"],
    ["o && s.length > o.length && s", "`&&` applies to booleans"],
    ['c.kind === "circle" && c.r', "`&&` applies to booleans"],
    ["ok || s", "`||` applies to booleans"],
  ])("refuses the value %s, and accepts it as a condition", (value, message) => {
    const source = (code: string) => `type C = { kind: "circle"; r: int } | { kind: "dot" };\nfunction f(ok: boolean, s: string, o: string | undefined, c: C): void {\n  ${code}\n}\nf(true, "a", "b", { kind: "dot" });`;
    expect(() => compile(source(`const t = ${value};\n  console.log(t);`))).toThrow(message);
    for (const code of [`if (${value}) console.log(1);`, `console.log(${value} ? 1 : 2);`, `console.log(!!(${value}));`]) compile(source(code));
  });

  it("keeps the function Boolean of a program", () => {
    expect(rust('function Boolean(s: string): int { return s.length; }\nconsole.log(Boolean("abc"));')).not.toContain("is_empty");
  });
});

const KINDS = `class Cart { items: string[] = []; note: string = ""; total: double = 0; count: int = 0;
  empty(): boolean { return !this.items.length; }
  label(): string { return this.note ? this.note : "none"; }
  add(x: string): void { if (!x) return; this.items.push(x); this.count += 1; if (this.note && !this.total) this.note += "!"; } }
function code(b: string): int { console.log("read", b); return b.length; }
function pick(a: string, b: string): string { return a ? a : b; }
function keep(a: string): string { if (a) { return a; } return "-"; }
function num(x: double): string { return \`\${!x} \${!!x} \${x ? "t" : "f"}\`; }
function test(o: string | undefined, s: string, n: int, ok: boolean): string {
  let r = "";
  if (o && s) r += "1"; if (!o || !s) r += "2"; if (n && ok) r += "3"; if (!(n || ok)) r += "4"; if (!n === ok) r += "5"; if (!s && n > 1 || ok) r += "6";
  if (s) { r += s; } else if (n) { r += "n"; } else { r += "z"; }
  return r; }
let cart = new Cart(); cart.add(""); cart.note = "hi"; cart.add("x"); console.log(cart.empty(), cart.label(), cart.count, cart.items.length);
console.log(pick("", "b"), pick("a", "b"), keep(""), keep("k"));
console.log(num(0), num(-0.0), num(NaN), num(1e-300), num(-2.5), num(Infinity));
const os: (string | undefined)[] = [undefined, "", "o"];
for (const o of os) for (const s of ["", "s"]) for (const n of [0, 2]) console.log(test(o, s, n, true), test(o, s, n, false));
if (code("") || code("abc")) console.log("one"); if (!code("x")) console.log("never");
const text = "é😀"; console.log(!text.length, text.length ? 1 : 2, !"abc".indexOf("a"), !text.trim().length);
const m = new Map<string, int>([["a", 0]]); if (!m.size) console.log("no"); if (!(m.get("a") ?? 5)) console.log("zero"); if (!m.get("a")) console.log("zero2");
const words = ["b", "", "a"]; console.log(words.filter(Boolean).length, words.some(w => !w), words.every(w => !!w), words.find(w => !w) === "", words.findIndex(Boolean));
let i: int = 3; while (i) { i--; } console.log(i); for (let k: int = 2; k; k--) console.log("k", k);
const big1: long = 5; const f: float = 0; console.log(!big1, !f, Boolean(big1), Boolean(cart.empty()), !(big1 - 5));
const both = !!text && !i; console.log(both ? "yes" : "no", !text || !i);
interface P { a: int; b?: int } function mk(n: int): P { return { a: 1, ...(n && { b: n }) }; } console.log(mk(0).b ?? -1, mk(4).b ?? -1);
const list = [1, ...(i ? [2] : []), 3]; console.log(list.length);
`;

describe.skipIf(!hasRustc())("conditions on plain values: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-truth-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  it.each([["example", ""], ["kinds", KINDS]])("%s", async (name, source) => {
    const file = name === "example" ? "examples/plainConditions.ts" : join(dir, name + ".ts");
    if (source) writeFileSync(file, source);
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file]);
    const native = compileAndRun(source || readFileSync(file, "utf8"));
    expect(native.code).toBe(0);
    expect(native.stdout.replace(/\r/g, "").split("\n")).toEqual(node.stdout.replace(/\r/g, "").split("\n"));
  }, 300_000);
});
