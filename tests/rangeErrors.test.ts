// Errors of bigint and DataView that a try catches (src/codegen/rangeErrors.ts).
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);

describe("errors of bigint and DataView: the generated code", () => {
  it("changes only where a try can catch the error", () => {
    const code = rust(`function half(a: bigint, b: bigint): bigint { return a / b; }
console.log(half(4n, 2n), BigInt("5"));`);
    expect(code).toContain("fn half(a: &BigInt, b: &BigInt) -> BigInt {\n    a / b\n}");
    expect(code).not.toContain("rust_ts_try_");
  });

  it("gives the error of a function to its caller", () => {
    const code = rust("function half(a: bigint, b: bigint): bigint { return a / b; }\ntry { console.log(half(4n, 0n)); } catch { console.log(0); }");
    expect(code).toContain("-> Result<BigInt, crate::RustTsError>");
    expect(code).toContain("rust_ts_try_divide(a, b, false)?");
  });

  it("does not test a division by a number that is not zero", () => {
    expect(rust("let a = 7n;\ntry { a /= 2n; console.log(a % 3n, a ** 2n, a << 4n); } catch { console.log(0); }")).not.toContain("rust_ts_try_");
  });
});

describe("errors of bigint and DataView: refused programs", () => {
  it.each([
    ["class C { half(a: bigint, b: bigint): bigint { return a / b; } }\nconst c = new C();\ntry { console.log(c.half(1n, 0n)); } catch { console.log(0); }", "errors thrown by methods and constructors cannot be caught yet"],
    ["const ts: string[] = [\"1\"];\ntry { console.log(ts.map(t => BigInt(t)).length); } catch { console.log(0); }", "an error thrown in a callback cannot be caught yet"],
  ])("%s", (source, message) => {
    expect(() => rust(source)).toThrow(message);
  });
});

const BIGINTS = `function parse(text: string): bigint { return BigInt(text); }
function average(sum: bigint, count: bigint): bigint { const half = sum / count; return half * 2n + 1n; }
function whole(x: double): bigint { return BigInt(x); }
const zero = 0n, two = 2n;
try { console.log(1n / zero); } catch (e) { console.log("div", (e as Error).name, (e as Error).message, String(e)); }
try { console.log(7n % zero + 1n); } catch (e) { console.log("mod", (e as Error).name, (e as Error).message, String(e)); }
try { console.log(two ** (two ** 70n)); } catch (e) { console.log("huge", (e as Error).name, (e as Error).message, String(e)); }
try { console.log(1n << (two ** 70n)); } catch (e) { console.log("shl", (e as Error).name, (e as Error).message, String(e)); }
try { console.log(two << two, two >> two, two << -two, 1n ** (two ** 70n), (-1n) ** (two ** 70n + 1n), zero ** zero, two ** 10n, -two >> (two ** 70n), zero << (two ** 70n)); } catch (e) { console.log("no", (e as Error).name, (e as Error).message, String(e)); }
for (const text of ["12", "abc", "1.5", " 0xff ", "", "1 2", "-0x5", "1_0"]) { try { const n = parse(text); console.log(n, n * 2n); } catch (e) { console.log("parse", (e as Error).name, (e as Error).message, String(e)); } }
for (const x of [2.0, 1.5, 1e21, NaN, -Infinity, 1e-7]) { try { console.log(whole(x)); } catch (e) { console.log("whole", (e as Error).name, (e as Error).message, String(e)); } }
try { console.log(average(10n, 2n), (average(9n, 3n) - 1n).toString(2)); console.log(average(1n, 0n)); } catch (e) { console.log("fn", (e as Error).name, (e as Error).message, String(e)); } finally { console.log("finally"); }
let total = 100n;
try { total /= two; total %= 7n; total = total ** two; total <<= two; total /= total; console.log(total); total /= zero; } catch (e) { console.log("assign", (e as Error).name, (e as Error).message, String(e)); }
console.log(total);
let bad = 0; for (const t of ["1", "x", "3"]) { try { total += BigInt(t); } catch { bad++; continue; } } console.log(total, bad);
try { const e = "q"; console.log(BigInt("0b2"), e); } catch (e) { if (e instanceof SyntaxError) console.log("syntax"); else console.log("other"); }
function safe(t: string): bigint { try { return BigInt(t); } catch { return -1n; } }
console.log(safe("5"), safe("five"));
console.log(100n / two, BigInt("77"));
`;

const VIEWS = `const bytes = new Uint8Array([1, 2, 3, 4, 5, 6]);
let view = new DataView(bytes.buffer);
let at: int = 0;
try { for (;;) { console.log(view.getUint16(at)); at += 2; } } catch (e) { console.log("read", (e as Error).name, (e as Error).message, String(e)); }
try { console.log(view.getInt8(-1 * at)); } catch (e) { console.log("neg", (e as Error).name, (e as Error).message, String(e)); }
try { console.log(view.getBigInt64(0)); } catch (e) { console.log("big", (e as Error).name, (e as Error).message, String(e)); }
try { console.log(view.getFloat64(0, true)); } catch (e) { console.log("f64", (e as Error).name, (e as Error).message, String(e)); }
function readName(v: DataView, start: int): string { const n = v.getUint8(start) as int; let s = ""; for (let i: int = 0; i < n; i++) s += String(v.getUint8(start + 1 + i)); return s; }
try { console.log(readName(view, 1)); console.log(readName(view, 4)); } catch (e) { console.log("fn", (e as Error).name, (e as Error).message, String(e)); }
let out = new Uint8Array(4); let w = new DataView(out.buffer);
try { w.setInt16(0, 258); w.setInt32(at, 7); } catch (e) { console.log("write", (e as Error).name, (e as Error).message, String(e)); }
try { w.setInt8(3, 9); w.setBigInt64(0, 5n); } catch (e) { console.log("wbig", (e as Error).name, (e as Error).message, String(e)); }
console.log(out.join());
function part(b: Uint8Array, from: int, size: int): int { const v = new DataView(b.buffer, from, size); return v.byteLength + (v.getUint8(0) as int); }
const cases: [int, int][] = [[1, 2], [9, 1], [2, 9], [-1, 1], [0, -2]]; for (const [f, s] of cases) { try { console.log(part(bytes, f, s)); } catch (e) { console.log("ctor", (e as Error).name, (e as Error).message, String(e)); } }
try { const v = new DataView(bytes.buffer, at); console.log(v.byteLength, v.byteOffset); const u = new DataView(bytes.buffer, at + 1); console.log(u.byteLength); } catch (e) { console.log("from", (e as Error).name, (e as Error).message, String(e)); }
console.log(view.getUint8(0), view.getInt16(1, true));
`;

const ASYNC = `function safe(t: string): bigint { try { return BigInt(t); } catch { return 0n; } }
interface Price { amount: bigint; count: bigint; }
class Shop {
  prices: Price[] = [];
  add(text: string): boolean { try { this.prices.push({ amount: BigInt(text), count: BigInt(this.prices.length) }); return true; } catch { return false; } }
  unit(i: int): string { const p = this.prices[i]; try { return \`\${p.amount / p.count}\`; } catch (e) { return String(e); } finally { console.log("unit", i); } }
}
async function load(text: string): Promise<bigint> { return BigInt(text) / 2n; }
export async function main(): Promise<void> {
  let shop = new Shop();
  console.log(shop.add("10"), shop.add("ten"), shop.add("30"), shop.unit(0), shop.unit(1));
  try { console.log(await load("8")); console.log(await load("eight")); } catch (e) { console.log(String(e)); }
  const texts: string[] = ["1", "z", "3"];
  const read = texts.map(t => safe(t));
  console.log(read.join(" "));
  let big = 5n; const xs: bigint[] = [0n, 2n];
  for (const x of xs) { try { big = big / x + big % x; } catch (e) { console.log(big, String(e)); } }
  try { try { console.log(big / xs[0]); } finally { console.log("inner"); } } catch (e) { console.log("outer", String(e)); }
  try { if (big / xs[1] > 0n && big % xs[0] === 0n) console.log("yes"); } catch (e) { console.log("cond", String(e)); }
  try { let n = big; n /= n - n; console.log(n); } catch (e) { console.log("self", String(e)); }
  console.log(big, big / 3n);
}
`;

describe.skipIf(!hasRustc())("errors of bigint and DataView: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-range-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it.concurrent.each([["example", undefined], ["bigints", BIGINTS], ["views", VIEWS], ["async", ASYNC]])("prints what Node.js prints: %s", async (name, source) => {
    mkdirSync(join(dir, name));
    const file = source ? join(dir, name, "main.ts") : "examples/rangeErrors.ts", exe = join(dir, name, "main.exe");
    if (source) writeFileSync(file, source);
    const launcher = name === "async" ? ["examples/async/run.mjs"] : [];
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", ...launcher, file]);
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", file, "--dev", "-o", exe]);
    expect(build.stderr).not.toContain("warning:");
    const native = await run(exe);
    expect(native.stdout.replace(/\r/g, "")).toBe(node.stdout.replace(/\r/g, ""));
    expect(native.stdout.length).toBeGreaterThan(100);
  }, 240000);
});
