// bigint on the num-bigint crate (src/codegen/bigInts.ts).
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileProject } from "../src/compiler.js";
import { hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);

describe("bigint: the generated code", () => {
  it("borrows the operands and keeps small literals as numbers", () => {
    const code = rust("function f(a: bigint, b: bigint): bigint { return a * b + 1n; }\nfunction g(x: bigint): boolean { return x > 10n; }\nconsole.log(f(2n, 3n), g(4n));");
    expect(code).toContain("use num_bigint::BigInt;");
    expect(code).toContain("fn f(a: &BigInt, b: &BigInt) -> BigInt {\n    a * b + 1i32\n}");
    expect(code).toContain("*x > BigInt::from(10)");
    expect(code).toContain('println!("{}n {}"');
  });

  it("writes literals of any size", () => {
    const code = rust("console.log(5n, -5n, 0xffn, 1_000n, 9007199254740993n, 2n ** 64n);\nconst big = 340282366920938463463374607431768211456n;\nconsole.log(big);");
    for (const text of ['"5n {}n 255n 1000n 9007199254740993n {}n"', "from(-5)", "from(2).pow(64)", '"340282366920938463463374607431768211456".parse::<BigInt>()'])
      expect(code).toContain(text);
  });

  it("adds the crate and only the conversions that the program uses", () => {
    const p = compileProject('console.log(BigInt("5"));');
    expect([...p.features]).toContain("bigint");
    const code = p.runtime.find(f => f.name === "bigints")!.code;
    expect(code).toContain("fn rust_ts_bigint(");
    expect(code).not.toContain("rust_ts_bigint_wrap");
    expect([...compileProject("console.log(5);").features]).not.toContain("bigint");
  });
});

describe("bigint: refused programs", () => {
  it.each([
    ["const a = 5n; const n = 2; console.log(a * n);", "operator * does not mix a bigint and another type"],
    ["const a = 5n; const n = 2; console.log(a === n);", "operator === does not mix a bigint and another type"],
    ["let a = 5n; a += 1; console.log(a);", "operator += does not mix a bigint and another type"],
    ["const a = 2; console.log(a ** 3);", "`**` applies to two bigint values"],
    ["const a = 5n; console.log(+a);", "+ does not convert a bigint"],
    ["const a = 5n; console.log(a.toString(40));", "the radix is an integer from 2 to 36"],
  ])("%s", (source, message) => {
    expect(() => rust(source)).toThrow(message);
  });
});

const PROGRAM = `const LIMIT = 10n ** 30n;
interface Entry { key: string; amount?: bigint; }
function gcd(a: bigint, b: bigint): bigint { return b === 0n ? a : gcd(b, a % b); }
function show(x: bigint | undefined): string { return x === undefined ? "none" : \`\${x}\`; }
const a = -17n, b = 5n;
console.log(a / b, a % b, a - b, -a, ~a, a * b + 1n, 1n + a, 5n - a, 100n / b, 7n % b, a ** 3n, (a + b) * (a - b));
console.log(a & b, a | b, a ^ b, a << 70n, a >> 2n, a >> 100n, b << a, b << b, 1n << 100n);
console.log(a < b, a > -20n, a === -17n, a !== b, b >= 5n, a < 3, LIMIT > a, \`\${a} and \${b}\`, "x" + b);
console.log(BigInt("0xff"), BigInt("  -42 "), BigInt(""), BigInt(true), BigInt(1e21), BigInt(2.0), Number(2n ** 80n), Number(b) / 2, Number(10n ** 400n));
console.log(LIMIT.toString(16), a.toString(36), BigInt.asIntN(8, 200n), BigInt.asUintN(8, -1n), BigInt.asIntN(64, 2n ** 63n), typeof a, gcd(LIMIT, 12n));
const xs: bigint[] = [5n, 1n, 10n ** 20n, -3n];
console.log(xs.filter(x => x > 1n).length, xs.includes(1n), xs.indexOf(10n ** 20n), [...xs].sort((p, q) => (p < q ? -1 : p > q ? 1 : 0)).join(" "));
let counts = new Map<bigint, int>(); for (const x of [1n, 2n, 1n]) counts.set(x, (counts.get(x) ?? 0) + 1);
const es: Entry[] = [{ key: "a", amount: 3n }, { key: "b" }]; let sum = 0n; for (const e of es) sum += e.amount ?? 7n;
console.log(counts.get(1n) ?? 0, counts.has(3n), sum, show(4n), show(undefined), es.map(e => e.key).join());
let m = 6n; m *= m; m /= 5n; m %= 4n; m <<= 65n; m |= 1n; m ^= 3n; m &= ~2n; let i = 3n; while (i > 0n) i--; m++;
const c = a * 2n, d = b << 3n, f = (a + 1n) * (b - 2n), g = 1n - a;
console.log(c.toString(2), d.toString(2), f.toString(16), g.toString(8), (a - 1n).toString(16), (1n << 70n).toString(16), -(a + 1n), ~(b << 1n), ((a + 1n) ** 2n % 7n + 1n) * 3n, (b + 1n > 5n), xs.map(x => (x * 3n - 1n).toString(16)).join());
const wide = [1_000n, 0xffn, 9007199254740993n, -9223372036854775809n]; console.log(wide.join(" "));
const named = new Map<string, bigint>([["a", 1n]]); console.log(named.get("a"), named.get("z"), es[0].amount, \`\${named.get("a")}\`);
console.log("x" + 5n, \`\${5n} \${-5n}\`, 5n, -5n, 0xffn);
console.log(m, i, String(m), m === 0n ? "zero" : "other");
`;

describe.skipIf(!hasRustc())("bigint: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-bigint-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it.concurrent.each([["example", "examples/bigInts.ts"], ["program", undefined]])("prints what Node.js prints: %s", async (name, path) => {
    const file = path ?? join(dir, `${name}.ts`), exe = join(dir, name + ".exe");
    if (!path) writeFileSync(file, PROGRAM);
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file]);
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", file, "--dev", "-o", exe]);
    expect(build.stderr).not.toContain("warning:");
    const native = await run(exe);
    expect(native.stdout.replace(/\r/g, "")).toBe(node.stdout.replace(/\r/g, ""));
    expect(native.stdout.length).toBeGreaterThan(100);
  }, 240000);
});
