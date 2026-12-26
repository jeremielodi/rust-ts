// new RegExp (src/codegen/regexNew.ts, src/codegen/constantText.ts): patterns folded at
// compile time, patterns translated at run time by the Rust translator, their errors, and
// programs compared with Node.js.
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile, compileProject } from "../src/compiler.js";
import { hasRustc } from "./helpers.js";
import { ASTRAL, PATTERNS, TEXTS } from "./regexCases.js";

const run = promisify(execFile);

describe("new RegExp: generated Rust", () => {
  it("compiles a pattern of known texts once, as a literal", () => {
    const rust = compile('const ID = "[0-9]+";\nconst ROUTE = new RegExp(`^/orders/(${ID})$`, "i");\nfunction f(path: string): boolean {\n  return ROUTE.test(path) && new RegExp("^" + ID).test(path);\n}\nexport function main(): void {\n  console.log(f("/orders/1"));\n}\n');
    expect(rust).toContain('static ROUTE_STATIC: LazyLock<crate::RustTsRegExp> = LazyLock::new(|| {\n    crate::RustTsRegExp::new(r"(?i)^/orders/([0-9]+)$", false)\n});');
    expect(rust).toContain("ROUTE.test(path) && REGEX_1.test(path)");
    expect(rust).toContain('#[allow(dead_code)]\nconst ID: &str = "[0-9]+";');
    expect(rust).not.toContain("RustTsRegExp::parse");
  });

  it("translates a pattern built from data when the program runs", () => {
    const p = compileProject("function f(term: string, flags: string): boolean {\n  return new RegExp(term, flags).test(\"x\");\n}\n");
    expect(p.rust).toContain("crate::RustTsRegExp::parse(term, flags).unwrap_or_else(|error| error.uncaught()).test(\"x\")");
    expect(p.runtime.map(f => f.name)).toEqual(expect.arrayContaining(["error", "regex"]));
    expect(p.runtime.find(f => f.name === "regex")!.code).toContain("struct RegexTranslator");
  });

  it("gives the SyntaxError to a try", () => {
    const rust = compile("function f(term: string): string {\n  try {\n    return `${new RegExp(term).test(\"a\")}`;\n  } catch (e) {\n    return `${e}`;\n  }\n}\n");
    expect(rust).toContain("match crate::RustTsRegExp::parse(term, \"\") {");
  });

  it("leaves out the translator when every pattern is known", () => {
    const p = compileProject('console.log(new RegExp("a+").test("aa"));\n');
    expect(p.runtime.find(f => f.name === "regex")!.code).not.toContain("RegexTranslator");
    expect(p.runtime.map(f => f.name)).not.toContain("error");
  });
});

describe("new RegExp: errors", () => {
  it.each([
    ['const re = new RegExp("a", "g");\nconsole.log(re.test("a"));\n', "test with the g flag depends on lastIndex"],
    ['console.log(new RegExp("a(?=b)").test("ab"));\n', "lookahead (?=...) is not supported"],
    ['console.log(new RegExp("a", "y").test("a"));\n', "the y (sticky) flag is not supported"],
    ['const P = "(";\nexport function main(): void {\n  console.log(new RegExp(P).test("a"));\n}\n', "Invalid regular expression: /(/: Unterminated group"],
    ['console.log(new RegExp(3).test("a"));\n', "the pattern of new RegExp must be a string"],
    ['console.log(new RegExp("a", 1).test("a"));\n', "the flags of new RegExp must be a string"],
    ['console.log(new RegExp(/a/).test("a"));\n', "new RegExp of a RegExp is not supported yet"],
    ['console.log(new RegExp("a", "g", "x"));\n', "new RegExp takes a pattern and flags"],
  ])("%s", (source, message) => {
    expect(() => compile(source)).toThrow(message);
  });
});

const split = (literal: string): [string, string] => {
  const end = literal.lastIndexOf("/");
  return [literal.slice(1, end), literal.slice(end + 1)];
};

// The patterns of regex.test.ts, built from data: the Rust translator must read them as
// rust-ts reads the literals, and as Node.js does.
function dynamicProgram(): string {
  const cases = PATTERNS.map(p => {
    const [source, flags] = split(p);
    // The callback receives group 1; an absent one is "" in Rust, undefined in JavaScript.
    const group = /\((?!\?:)/.test(source) && p !== "/(a)|(b)/g" && p !== "/(\\d)(\\d)?/g";
    return [source, flags, flags.replace("g", ""), group ? "1" : ""];
  });
  return `const CASES: string[][] = ${JSON.stringify(cases)};
const TEXTS: string[] = ${JSON.stringify(TEXTS)};
const ASTRAL: string[] = ${JSON.stringify(ASTRAL)};
const INVALID: string[][] = ${JSON.stringify([["(", ""], ["a)", ""], ["*a", ""], ["a**", ""], ["{1}", ""], ["[z-a]", ""], ["a{2,1}", ""], ["\\", ""],
    ["[", ""], ["(?<1>a)", ""], ["(?x)", ""], ["a", "gg"], ["a", "q"], ["a", "uv"], ["\\u{110000}", "u"], ["\\a", "u"], ["{", "u"], ["]", "u"], ["\\c", "u"]])};

export function main(): void {
  for (const c of CASES) {
    const re = new RegExp(c[0], c[1]);
    const once = new RegExp(c[0], c[2]);
    const texts = c[1].includes("u") ? TEXTS.concat(ASTRAL) : TEXTS;
    for (const s of texts) {
      console.log(c[0], c[1], encodeURIComponent((s.match(re) ?? []).join("|")), encodeURIComponent((s.match(once) ?? []).join("|")),
        encodeURIComponent(s.replace(re, "[$&]")), encodeURIComponent(s.replace(re, "<$1|$2|$\`|$'|$$|$<year>|$9>")),
        encodeURIComponent(s.split(once).join("|")), \`\${s.search(re)}\`, \`\${once.test(s)}\`);
      if (c[3] === "1") console.log(encodeURIComponent(s.replace(re, (m, a) => "{" + m + ":" + a + "}")));
    }
  }
  for (const c of INVALID) {
    try {
      console.log(new RegExp(c[0], c[1]).test(""));
    } catch (e) {
      console.log(\`\${e}\`);
    }
  }
}
`;
}

describe.skipIf(!hasRustc())("new RegExp: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-regexp-"));
  const exe = (name: string) => join(dir, process.platform === "win32" ? `${name}.exe` : name);

  beforeAll(async () => {
    writeFileSync(join(dir, "dynamic.ts"), dynamicProgram());
    const builds = await Promise.all([
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", "examples/patterns.ts", "--dev", "-o", exe("patterns")]),
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "dynamic.ts"), "--dev", "-o", exe("dynamic")]),
    ]);
    for (const build of builds) expect(build.stderr).not.toMatch(/warning/);
  }, 900000);

  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  it("prints what Node.js prints for the example", async () => {
    const node = await run(process.execPath, ["--import", "tsx", "examples/async/run.mjs", "examples/patterns.ts"]);
    const native = await run(exe("patterns"), []);
    expect(native.stdout).toBe(node.stdout);
    expect(native.stdout).toContain("/(/ → SyntaxError: Invalid regular expression: /(/: Unterminated group\n");
  });

  it("translates every pattern at run time as Node.js reads it, with the same syntax errors", async () => {
    const node = await run(process.execPath, ["--import", "tsx", "examples/async/run.mjs", join(dir, "dynamic.ts")], { maxBuffer: 64 << 20 });
    const native = await run(exe("dynamic"), [], { maxBuffer: 64 << 20 });
    const lines = node.stdout.split("\n");
    expect(lines.length).toBeGreaterThan(800);
    expect(native.stdout.split("\n")).toEqual(lines);
  });
});
