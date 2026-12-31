// The total of reduce (src/codegen/accumulators.ts) and toString(radix) (src/codegen/radix.ts),
// compared with Node.js.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);
const HEAD = "interface Line { price: double; count: int }\nconst xs: double[] = [1.5];\nconst ns: int[] = [1];\nconst ls: long[] = [1];\nconst lines: Line[] = [{ price: 1.5, count: 2 }];\nconst n: int = 255;\nconst x: double = 1.5;\n";

describe("the total of reduce: the generated code", () => {
  it.each([
    ["xs.reduce((a, b) => a + b, 0)", "xs.iter().fold(0.0, "],
    ["xs.reduce((a, b) => a * b, 1)", "xs.iter().fold(1.0, "],
    ["lines.reduce((s, l) => s + l.price, 0)", "lines.iter().fold(0.0, "],
    ["lines.reduce((s: double, l) => s + l.price, 0)", "lines.iter().fold(0.0, "],
    ["lines.reduce((s, l) => Math.max(s, l.price), 0)", "lines.iter().fold(0.0_f64, "],
    ["lines.reduce((s, l) => s + l.count, 0)", "lines.iter().fold(0, "],
    ["ns.reduce((s, i) => s + i, 0)", "ns.iter().fold(0, "],
    ["ns.reduce((s, i) => s + `${i}`, \"\")", "ns.iter().fold(String::from(\"\"), "],
  ])("%s", (call, code) => {
    expect(rust(HEAD + `console.log(${call});`)).toContain(code);
  });

  it("gives a long to a list of longs", () => {
    expect(rust(HEAD + "const t: long = ls.reduce((a, b) => a + b, 0);\nconsole.log(t);")).toContain("ls.iter().fold(0, ");
  });

  it("still refuses a callback that returns another type", () => {
    expect(() => compile(HEAD + 'console.log(ns.reduce((s, i) => "a", 0));')).toThrow("reduce must return the accumulator type");
  });
});

describe("toString(radix): the generated code", () => {
  it("writes an int, a double and base 10", () => {
    const code = rust(HEAD + "console.log(n.toString(16), x.toString(2), n.toString(10), x.toString(10));");
    expect(code).toContain("crate::rust_ts_radix(i128::from(n), 16)");
    expect(code).toContain("crate::rust_ts_radix_double(x, 2)");
    expect(code).toContain("n.to_string()");
    expect(code).toContain("crate::rust_ts_double_text(x).to_string()");
  });

  it.each(["n.toString(37)", "n.toString(1)", "n.toString(x)"])("refuses %s", call => {
    expect(() => compile(HEAD + `console.log(${call});`)).toThrow("the radix is an integer from 2 to 36");
  });
});

const REDUCE = `interface Line { price: double; count: int; }
interface Order { id: int; lines: Line[]; paid?: double; }
const orders: Order[] = [{ id: 1, lines: [{ price: 1.5, count: 2 }, { price: 2.25, count: 1 }], paid: 1.0 }, { id: 2, lines: [{ price: 10.1, count: 3 }] }];
const xs: double[] = [1.25, 2.5, -3.0]; const ns: int[] = [3, 4, 5]; const empty: double[] = [];
const total = orders.reduce((sum, o) => sum + o.lines.reduce((s, l) => s + l.price * (l.count as double), 0), 0);
console.log(total, total.toFixed(2), total / 2, \`\${total}\`);
console.log(xs.reduce((a, b) => a + b, 0), xs.reduce((a, b) => a * b, 1), xs.reduce((a, b) => (b > a ? b : a), -100), empty.reduce((a, b) => a + b, 0), xs.reduceRight((a, b) => a - b, 0));
console.log(ns.reduce((a, b) => a + b, 0), ns.reduce((a, b) => a + b * 2, -1), ns.reduce((a, _b, i) => a + i, 0), orders.reduce((n, o) => n + o.lines.length, 0), ns.reduce((a, b) => Math.max(a, b), 0));
console.log(xs.reduce((a, b) => Math.max(a, b), 0), xs.reduce((a, b) => Math.min(a, b), 0), xs.reduce((a, b) => { const c = Math.abs(b); return a + c; }, 0));
console.log(orders.reduce((s, o) => s + (o.paid ?? 0), 0), orders.map(o => o.lines.length).reduce((a, b) => a + b, 0), orders.filter(o => o.id > 1).reduce((s, o) => s + o.lines[0].price, 0));
function add(a: double, b: double): double { return a + b; } console.log(xs.reduce(add, 0));
function plus(a: int, b: int): int { return a + b; } console.log(ns.reduce(plus, 0));
console.log(ns.reduce((s, n) => s + \`\${n}\`, ""), xs.reduce((s: double, x) => s + x, 0), ns.reduce((s: double, n) => s + (n as double) / 2, 0));
const m = new Map<string, double>([["a", 1.5], ["b", 2.25]]); console.log([...m.values()].reduce((a, b) => a + b, 0), Array.from(m.values()).reduce((a, b) => a + b, 0));
function checked(x: double): double { if (x < 0) throw new RangeError("negative"); return x; }
function sum(list: double[]): string { try { return "" + list.reduce((a, b) => a + checked(b), 0); } catch (e) { return (e as Error).message; } }
console.log(sum(xs), sum([1.5, 2.5]));
let t: double = 0; t += xs.reduce((a, b) => a + b, 0); const avg = xs.reduce((a, b) => a + b, 0) / (xs.length as double); console.log(t, avg);
function mean(list: double[]): double { return list.length > 0 ? list.reduce((a, b) => a + b, 0) / (list.length as double) : 0; } console.log(mean(xs), mean(empty));
const ls: long[] = [3000000000, 4000000000]; console.log(ls.reduce((a, b) => a + b, 0));
`;

const RADIX = `const ns: int[] = [0, 1, -1, 255, -255, 2147483647, -2147483648, 123456];
for (const n of ns) console.log(n.toString(2), n.toString(16), n.toString(36), n.toString(10), n.toString(16).padStart(8, "0"));
const xs: double[] = [0.5, -0.5, 0.1, 255.255, -1234.5678, 1e21, 1e-7, 3.141592653589793, 9007199254740993.0, 1e300, 5e-324, 1.7976931348623157e308, 0.999999999999, -0.0, 0.0, NaN, Infinity, -Infinity, 0.3, 2.0];
for (const x of xs) for (let r = 2; r <= 36; r += 1) console.log(r, x.toString(r));
for (const x of xs) console.log(x.toString(10), x.toString(16));
let seed: double = 7.0;
for (let i = 0; i < 1500; i += 1) { seed = (seed * 16807.0) % 2147483647.0; const x: double = seed / 1048573.0; console.log(x.toString(3), x.toString(16), (x * 1e12).toString(7), (x / 1e9).toString(36)); }
function show(n: int, r: int): string { try { return n.toString(r) + " " + (0.5).toString(r); } catch (e) { return \`\${(e as Error).name}: \${(e as Error).message}\`; } }
console.log(show(255, 16), show(255, 1), show(255, 37), show(255, 10));
const big: long = 9007199254740991 as long; console.log(big.toString(16), ns.map(n => n.toString(16)).join(","), (255).toString(16).toUpperCase());
class Color { constructor(r: int) { this.r = r; } r: int; toString(): string { return "#" + this.r.toString(16).padStart(2, "0"); } } console.log(\`\${new Color(10)}\`);
`;

const METHODS = `const xs: double[] = [1.5, -2.5]; const ns: int[] = [3, 9]; const ls: long[] = [5, 7];
const a = xs.reduce((m, x) => Math.max(m, x), 0); const b = ns.reduce((m, x) => Math.max(m, x), 0); const c = ls.reduce((m, x) => Math.max(m, x), 0);
const d = xs.values().reduce((m, x) => Math.max(m, x), 0); const e = xs.map(x => x * 2).reduce((m, x) => Math.min(m, x), -1);
const f = xs.reduce((m, x) => Math.abs(m) + x, 1); const g = ns.reduce((m, x, i) => Math.min(m, x) - i, 100);
console.log(a, b, c, d, e, f, g);
function check(x: double): double { if (x > 100) throw new Error("big"); return x; }
function top(v: double[]): string { try { const t = v.reduce((m, x) => Math.max(m, check(x)), 0); return t.toFixed(1); } catch (e) { return (e as Error).message; } }
console.log(top(xs), top([101.5]));
`;

describe.skipIf(!hasRustc())("totals and bases: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-totals-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  it.each([["example", ""], ["reduce", REDUCE], ["iterators", REDUCE.replace("Array.from(m.values())", "m.values()")], ["radix", RADIX], ["methods", METHODS]])("prints what Node.js prints: %s", async (name, source) => {
    const file = name === "example" ? "examples/totals.ts" : join(dir, name + ".ts");
    if (source) writeFileSync(file, source);
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file], { maxBuffer: 1 << 26 });
    const native = compileAndRun(source || readFileSync(file, "utf8"));
    expect(native.code).toBe(0);
    expect(native.stdout.replace(/\r/g, "").split("\n")).toEqual(node.stdout.replace(/\r/g, "").split("\n"));
  }, 300_000);
});
