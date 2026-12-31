// Numbers written as text (src/codegen/numberLocales.ts): toFixed, toLocaleString and
// Intl.NumberFormat, compared with Node.js.
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile, compileProject } from "../src/compiler.js";
import { numberPattern } from "../src/codegen/numberLocales.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);
const LANGUAGES = ["fr-FR", "fr-CA", "en-US", "en-GB", "en-CA", "sv-SE"];
const HEAD = 'const x: double = 1234.5;\nconst n: int = 3;\nconst c: string = "USD";\n';

describe("numbers as text: the generated code", () => {
  it("reads the pattern of a language from Intl", () => {
    expect(numberPattern("en-US", {})).toBe("#,##0.###");
    expect(numberPattern("fr-FR", { style: "currency", currency: "EUR" })).toBe("#,##0.00\u00a0€");
    expect(numberPattern("en-US", { style: "currency", currency: "JPY" })).toBe("¥#,##0");
    expect(numberPattern("en-US", { style: "currency", currency: "USD" }, "¤")).toBe("¤#,##0.*");
    expect(numberPattern("en-US", { useGrouping: false, minimumFractionDigits: 2 })).toBe("0.00#");
    expect(numberPattern("en-GB", { style: "percent", signDisplay: "exceptZero" })).toBe("±#,##0%");
  });

  it("writes toFixed", () => {
    const code = rust(HEAD + "console.log(x.toFixed(2), n.toFixed(2), n.toFixed(0));");
    expect(code).toContain("crate::rust_ts_fixed(x, 2)");
    expect(code).toContain('format!("{}.00", n)');
    expect(code).toContain("n.to_string()");
  });

  it("writes toLocaleString and Intl.NumberFormat", () => {
    const code = rust(HEAD + 'const f = new Intl.NumberFormat("en-US");\nconsole.log(x.toLocaleString("fr-FR"), f.format(x), new Intl.NumberFormat("en").format(n));');
    expect(code).toContain('crate::rust_ts_number_text(x, crate::RustTsLocale::FrFr, "#,##0.###")');
    expect(code).toContain('let f = crate::RustTsNumberFormat::new(crate::RustTsLocale::EnUs, "#,##0.###");');
    expect(code).toContain("f.format(x)");
    expect(code).toContain('crate::rust_ts_number_text(n, crate::RustTsLocale::EnUs, "#,##0.###")');
  });

  it("holds the table of the currencies only for a currency known at run time", () => {
    const numbers = (currency: string) => compileProject(HEAD + `console.log(x.toLocaleString("fr-FR", { style: "currency", currency: ${currency} }));`, "input.ts").runtime.find(f => f.name === "numbers")!.code;
    expect(numbers('"USD"')).not.toContain("currency_symbols");
    expect(numbers("c")).toContain("fn currency_symbols");
    expect(numbers("c")).not.toContain("fn narrow_symbols");
  });

  it("leaves the methods of a class alone", () => {
    expect(rust("class Tag { toFixed(n: int): string { return `own${n}`; } }\nconst t = new Tag();\nconsole.log(t.toFixed(1));")).toContain("t.to_fixed(1)");
  });
});

describe("numbers as text: errors", () => {
  it.each([
    ["x.toLocaleString()", "toLocaleString needs a language"],
    ['x.toLocaleString("de-DE")', 'the language "de-DE" is not supported yet'],
    ['x.toLocaleString("fr-FR", { style: "currency" })', "a currency style needs a currency"],
    ['x.toLocaleString("fr-FR", { currency: "USD" })', "a currency needs its style"],
    ['x.toLocaleString("fr-FR", { notation: "compact" })', "the option `notation` of toLocaleString is not supported yet"],
    ['x.toLocaleString("fr-FR", { minimumFractionDigits: 4, maximumFractionDigits: 2 })', "maximumFractionDigits value is out of range"],
    ['x.toLocaleString("fr-FR", { maximumFractionDigits: n })', "maximumFractionDigits is a number written in the call"],
    ['x.toLocaleString("fr-FR", { style: "currency", currency: "EURO" })', "Invalid currency code : EURO"],
    ['x.toLocaleString("fr-FR", { style: "currency", currency: c, maximumFractionDigits: 0 })', "write both minimumFractionDigits and maximumFractionDigits"],
    ["x.toFixed(101)", "toFixed() digits argument must be between 0 and 100"],
    ["x.toFixed(-1)", "toFixed() digits argument must be between 0 and 100"],
    ["x.toFixed(x)", "the number of decimals is an int"],
    ["x.toPrecision(3)", "toPrecision is not supported yet"],
    ['new Intl.NumberFormat("fr-FR").formatToParts(x)', "formatToParts of Intl.NumberFormat is not supported yet"],
    ['new Intl.NumberFormat("fr-FR").format("a")', "a number is expected"],
  ])("%s", (call, message) => {
    expect(() => compile(HEAD + `console.log(${call});`)).toThrow(message);
  });
});

/** Every option, for a number, a percentage and seven currencies, in the six languages. */
function everyOption(): string {
  const money = ["USD", "EUR", "CDF", "JPY", "KWD", "XAF"].flatMap(currency => ["symbol", "narrowSymbol", "code"].map(currencyDisplay => ({ style: "currency", currency, currencyDisplay })));
  const all = [{}, { style: "percent" }, ...money, { style: "currency", currency: "CAD" }].flatMap(base => [
    {}, { maximumFractionDigits: 0 }, { minimumFractionDigits: 2, maximumFractionDigits: 2 }, { minimumFractionDigits: 1, maximumFractionDigits: 6 }, { useGrouping: false },
    { signDisplay: "always" }, { signDisplay: "exceptZero", maximumFractionDigits: 0 }, { signDisplay: "never" }, { minimumIntegerDigits: 5 }, { maximumFractionDigits: 20 },
  ].map(options => JSON.stringify({ ...base, ...options })));
  return `${all.map((o, i) => `function f${i}(l: string, xs: double[]): void { for (const x of xs) console.log(${i}, l, x.toLocaleString(l, ${o})); }`).join("\n")}
const xs: double[] = [0.0, -0.0, 1.0, -1.0, 0.5, -0.4, 1.005, 2.5, 12.345, 999.9995, 1234.5, -9999.999, 123456.789, 1234567.891, 0.1, 1e-7, 1e21, 1.7976931348623157e308,
  9007199254740993.0, 5e15, 4503599627370497.5, 0.30000000000000004, NaN, Infinity, -Infinity];
for (const l of ${JSON.stringify(LANGUAGES)}) {
${all.map((_, i) => `  f${i}(l, xs);`).join("\n")}
}
`;
}

/** Every currency, known only at run time. */
const CURRENCIES = `function show(l: string, c: string): void {
  const f = new Intl.NumberFormat(l, { style: "currency", currency: c, currencyDisplay: "narrowSymbol" });
  const g: Intl.NumberFormat = new Intl.NumberFormat(l, { style: "currency", currency: c, signDisplay: "exceptZero" });
  console.log(l, c, f.format(-1234.567), g.format(1234.567), g.format(NaN), g.format(-Infinity), f.format(3), new Intl.NumberFormat(l, { style: "currency", currency: c, minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(1234.5), (12.5).toLocaleString(l, { style: "currency", currency: c, currencyDisplay: "code" }));
}
const codes = ${JSON.stringify([...Intl.supportedValuesOf("currency"), "ZZZ", "usd"])};
for (const l of ${JSON.stringify(LANGUAGES)}) { for (const c of codes) show(l, c); }
`;

function fixed(): string {
  const xs = [0, 0.5, 1.5, 2.5, -2.5, 1.005, 1.45, 8.345, 0.125, 0.375, 1e21, 1.5e22, 123456789.125, -0.001, 0.000001, 1e-10, 999.995, 1e20, 5e-324];
  let seed = 7;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let i = 0; i < 600; i++) xs.push(Math.round(random() * 1e6) / [8, 16, 100, 1000, 1024][i % 5]! * (i % 3 ? 1 : -1));
  for (let i = 0; i < 300; i++) xs.push(random() * 10 ** (i % 25 - 5));
  return `const xs: double[] = [${xs.map(x => Number.isInteger(x) && Math.abs(x) < 1e21 ? x + ".0" : String(x)).join(", ")}, NaN, Infinity, -Infinity, -0.0];
for (const x of xs) console.log(x.toFixed(), x.toFixed(1), x.toFixed(2), x.toFixed(3), x.toFixed(7), x.toFixed(20));
for (const x of [9.5, 99.95, -9.995, 0.5, -0.5, 999.96875]) console.log(x.toFixed(0), x.toFixed(1), x.toFixed(2), x.toFixed(4));
for (let d = 0; d <= 100; d += 1) console.log((0.1).toFixed(d), (2.5).toFixed(d));
`;
}

const PLACES = `interface Invoice { id: int; total: double; code?: string; }
const invoices: Invoice[] = [{ id: 1, total: 1500.5, code: "CDF" }, { id: 2, total: 99.999 }];
const TWO = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
class Printer {
  private f: Intl.NumberFormat;
  constructor(lang: string) { this.f = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 }); }
  show(x: double): string { return \`<\${this.f.format(x)}>\`; }
}
function money(i: Invoice, lang: string): string { return new Intl.NumberFormat(lang, { style: "currency", currency: i.code ?? "USD" }).format(i.total); }
for (const i of invoices) console.log(money(i, "fr"), money(i, "en-GB"), TWO.format(i.total), i.total.toFixed(1), i.id.toFixed(2), i.id.toFixed(0));
const p = new Printer("sv"); console.log(p.show(1234.56), p.show(0.04));
const n: int = 1234567; const small: int = -5; const big: long = 9007199254740991 as long;
console.log(big.toLocaleString("fr-FR"), n.toLocaleString("en-US"), small.toLocaleString("fr-FR", { minimumFractionDigits: 1 }), (1234).toLocaleString("en-US"), (-1234.5).toLocaleString("en-US"));
console.log((n * 2).toLocaleString("fr-CA"), (invoices[0].total * 2).toFixed(2), Math.round(3.7).toFixed(1), invoices.map(i => i.total.toFixed(1)).join(";"), invoices.length.toLocaleString("fr-FR"));
function tries(l: string, c: string, d: int): string {
  try { return new Intl.NumberFormat(l, { style: "currency", currency: c }).format(1) + (1.25).toFixed(d); } catch (e) { return \`\${(e as Error).name}: \${(e as Error).message}\`; }
}
console.log(tries("en-US", "EUR", 1), tries("en-US", "EURO", 1), tries("en-US", "EUR", 101), tries("en-US", "EUR", -1));
function build(c: string): string { try { const f = new Intl.NumberFormat("fr-FR", { style: "currency", currency: c }); return f.format(5); } catch { return "bad " + c; } }
console.log(build("GBP"), build("x"));
const fixed = 3; console.log((1).toFixed(2), (2.5 / 3).toFixed(fixed), \`\${(0.5).toFixed()}\`, 1.5.toFixed(1));
const f32: float = 1.5; console.log(f32.toFixed(2), f32.toLocaleString("fr-FR"));
class Tag { toFixed(n: int): string { return "own" + n; } format(s: string): string { return s; } } const t = new Tag(); console.log(t.toFixed(1), t.format("z"));
`;

const USES = `const xs: double[] = [1.255, 2.5, 1000.125];
console.log(xs.map(x => x.toFixed(1)).join(" "), xs.map(x => x.toLocaleString("fr-FR")).join(" "), Number(xs[0].toFixed(2)) + 1.5, parseFloat(xs[1].toFixed(0)));
const f = new Intl.NumberFormat("en-US"); console.log(xs.map(x => f.format(x)).join(" "));
function opt(x?: double): string { return (x ?? 0).toFixed(2) + (x !== undefined ? x.toFixed(1) : "none") + (x?.toFixed(3) ?? "-"); }
console.log(opt(), opt(3.14159));
let m = new Map<string, double>(); m.set("a", 2.345); for (const [k, v] of m) console.log(k, v.toFixed(2), v.toLocaleString("sv-SE", { style: "percent" }));
const total = xs.reduce((a, b) => a + b, 0.0); console.log(\`\${total.toFixed(2)} \${total.toFixed(2).padStart(12, " ")} \${xs.length.toFixed(1)}\`);
function digits(x: double, n: int): string { return x.toFixed(n); } console.log(digits(1.005, 2), digits(10, 0));
`;

const BIG = `const b: bigint = 123456789012345678901234567890n;
console.log(b.toLocaleString("fr-FR"), b.toLocaleString("en-US", { style: "currency", currency: "USD" }), new Intl.NumberFormat("sv-SE").format(-b), b);
`;

const ASYNC = `const PRICE = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
async function show(x: double, code: string): Promise<string> {
  await new Promise(r => setTimeout(r, 1));
  return PRICE.format(x) + " " + x.toLocaleString("fr-FR", { style: "currency", currency: code });
}
export async function main(): Promise<void> {
  const all = await Promise.all([1.5, 2.25].map(x => show(x, "CDF")));
  console.log(all.join(" / "));
  try { console.log(await show(1.5, "bad!")); } catch (e) { console.log((e as Error).message); }
}
`;

describe.skipIf(!hasRustc())("numbers as text: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-number-texts-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const lines = (text: string): string[] => text.replace(/\r/g, "").split("\n");

  it.each([["options", everyOption()], ["currencies", CURRENCIES], ["fixed", fixed()], ["places", PLACES], ["uses", USES]])("prints what Node.js prints: %s", async (name, source) => {
    const file = join(dir, name + ".ts");
    writeFileSync(file, source);
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file], { maxBuffer: 1 << 26 });
    const native = compileAndRun(source);
    expect(native.code).toBe(0);
    expect(lines(native.stdout)).toEqual(lines(node.stdout));
  }, 300_000);

  it.each([["example", ""], ["bigint", BIG], ["async", ASYNC]])("builds and prints what Node.js prints: %s", async (name, source) => {
    const file = name === "example" ? "examples/numberTexts.ts" : join(dir, name + ".ts"), exe = join(dir, name + ".exe");
    if (source) writeFileSync(file, source);
    const node = await run(process.execPath, name === "async" ? ["--import", "tsx", "examples/async/run.mjs", file] : ["--import", "tsx", "--import", "./prelude/node.mjs", file]);
    const { stderr } = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", file, "--dev", "-o", exe]);
    expect(stderr).not.toContain("warning:");
    const native = await run(exe);
    expect(lines(native.stdout)).toEqual(lines(node.stdout));
  }, 600_000);

  it("shares a format between the routes of a server", () => {
    const code = rust(`import express from "express";
const app = express();
const AMOUNT = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 });
app.get("/:id", (req, res) => { res.json({ total: AMOUNT.format(Number(req.params.id)) }); });
app.listen(3000);
`);
    expect(code).toMatch(/static AMOUNT\w*: LazyLock<crate::RustTsNumberFormat>/);
  });
});
