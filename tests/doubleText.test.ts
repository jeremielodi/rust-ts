import { describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const VALUES = [0, 1, -2.5, 0.1, 0.30000000000000004, 100, 1e15, 1e16, 9007199254740993, 1e20, 123456789012345680000, 1e21, 1.5e300, Number.MAX_VALUE,
  0.001, 0.00001234, 0.000001, 1e-7, -1.25e-7, 5e-324, 212738658851383.125, 580421687500317.25, -1609496031.59765625];

describe("the text of a double", () => {
  it("is the one of JavaScript", () => {
    const code = rust("const x: double = 1e21;\nconsole.log(x, `<${x}>`);\nconst s = String(x);\nconst t = x.toString();\nconsole.log(s, t);");
    expect(code).toContain('println!("{} <{}>", crate::rust_ts_double(x), crate::rust_ts_double_text(x));');
    expect(code).toContain("let s = crate::rust_ts_double_text(x).to_string();");
    expect(code).toContain("let t = crate::rust_ts_double_text(x).to_string();");
  });

  it("needs no support code for an int, even converted", () => {
    const code = rust("const n = 3;\nconsole.log(n, n as double, 2.5);");
    expect(code).not.toContain("rust_ts_double");
  });

  it("stays the one of Rust without the standard library", () => {
    const source = `/** @noStd */
/** @globalAllocator("bump", 1024) */
function area(x: double): string { return \`\${x}\`; }
/** @entry */
function start(): void { area(1.5); }`;
    expect(compile(source)).not.toContain("rust_ts_double");
  });
});

describe.skipIf(!hasRustc())("native", () => {
  it("prints as Node.js in every form", () => {
    const list = VALUES.map(v => Number.isInteger(v) && Math.abs(v) < 1e21 ? `${BigInt(v)}.0` : String(v)).join(", ");
    const run = compileAndRun(`const xs: double[] = [${list}];
for (const x of xs) console.log(x);
console.log(xs.map(x => \`\${x}\`).join(" "));
console.log(xs.join(" "));
function show(v?: double): void { console.log(v, \`\${v}\`); }
show(1e21); show(); show(-0.0);
type Id = string | double;
function id(v: Id): string { return \`\${v}\`; }
console.log(id(1e-9), id("a"));
let zero = 0.0; let one = 1.0;
console.log(one / zero, -one / zero, zero / zero, -zero, \`\${-zero}\`);
let text = ""; text += 1e21; text += one / 4; text += " " + 1e-7; console.log(text);`);
    const texts = VALUES.map(String);
    expect(run.stdout).toBe([...texts, texts.join(" "), texts.join(" "), "1e+21 1e+21", "undefined undefined", "-0 0", "1e-9 a",
      "Infinity -Infinity NaN -0 0", "1e+210.25 1e-7", ""].join("\n"));
    expect(run.warnings).toBe("");
  }, 60_000);
});
