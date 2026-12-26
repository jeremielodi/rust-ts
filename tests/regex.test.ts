// Regular expressions (src/codegen/regex.ts, src/codegen/regexSyntax.ts): the translation
// of the patterns, the generated Rust, the errors, and programs compared with Node.js.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile, compileProject } from "../src/compiler.js";
import { translateRegex } from "../src/codegen/regexSyntax.js";
import { hasRustc } from "./helpers.js";

const run = promisify(execFile);
const SPACE = "[\\s\\x{FEFF}--\\x{85}]";

describe("regex: translation to the regex crate", () => {
  it.each([
    ["^\\d{4}-\\d{2}$", "", "^[0-9]{4}-[0-9]{2}$"],
    ["\\w+\\W", "", "[0-9A-Za-z_]+[^0-9A-Za-z_]"],
    ["\\s+|\\S", "", `${SPACE}+|[^\\s\\x{FEFF}--\\x{85}]`],
    ["[\\s,;]", "", `[${SPACE},;]`],
    ["[\\d-z]", "", "[0-9\\-z]"],
    ["[a-z\\-]", "", "[a-z\\-]"],
    ["[\\]^&~[]", "", "[\\]\\^\\&\\~\\[]"],
    ["\\bfoo\\B", "", "(?-u:\\b)foo(?-u:\\B)"],
    ["[\\b]", "", "[\\x{8}]"],
    ["a.b", "", "a[^\\n\\r\\x{2028}\\x{2029}]b"],
    ["a.b", "s", "a(?s:.)b"],
    ["^a$", "im", "(?imR)^a$"],
    ["a{,2}x{}", "", "a\\{,2\\}x\\{\\}"],
    ["a{2,}?", "g", "a{2,}?"],
    ["[]|[^]", "", "[^\\x{0}-\\x{10FFFF}]|(?s:.)"],
    ["\\x41\\u0042\\cJ\\0\\t", "", "AB\\x{A}\\x{0}\\t"],
    ["\\u{1F600}\\uD83D\\uDE00", "u", "😀😀"],
    ["\\p{Lu}\\P{L}", "u", "\\p{Lu}\\P{L}"],
    ["\\/\\.\\a\\z\\-", "", "/\\.az-"],
    ["(?<year>\\d{4})(?:x)(y)", "", "(?P<year>[0-9]{4})(?:x)(y)"],
    ["#&-~ é", "", "#&-~ é"],
  ])("/%s/%s", (pattern, flags, rust) => {
    expect(translateRegex(pattern, flags).rust).toBe(rust);
  });

  it("counts the groups and keeps the g flag", () => {
    expect(translateRegex("(a)(?:b)(?<c>c)\\(", "g")).toEqual({ rust: "(a)(?:b)(?P<c>c)\\(", global: true, groups: 2 });
  });
});

describe("regex: generated Rust", () => {
  it("compiles each literal once, in a static named after its source", () => {
    const rust = compile('function f(s: string): boolean {\n  return /^\\d+$/.test(s) && /^\\d+$/.test(s.trim());\n}\n');
    expect(rust).toContain("// /^\\d+$/\nstatic REGEX_1: LazyLock<crate::RustTsRegExp> = LazyLock::new(|| crate::RustTsRegExp::new(r\"^[0-9]+$\", false));");
    expect(rust).not.toContain("REGEX_2");
    expect(rust).toContain("REGEX_1.test(s) && REGEX_1.test(&s.trim())");
  });

  it("replaces, matches, splits and searches", () => {
    const rust = compile('function f(s: string): void {\n  console.log(s.replace(/\\s+/g, " "), s.replaceAll(/a/g, "b"), s.match(/(\\d+)/), s.split(/,/), s.search(/x/));\n}\n');
    expect(rust).toContain('REGEX_1.replace(s, " ")');
    expect(rust).toContain('REGEX_2.replace_all(s, "b")');
    expect(rust).toContain("REGEX_3.matches(s)");
    expect(rust).toContain("REGEX_4.split(s)");
    expect(rust).toContain("REGEX_5.search(s)");
  });

  it("gives the match and the groups to the callback of replace", () => {
    const rust = compile('function f(s: string): string {\n  return s.replace(/(\\w+) (\\w+)/, (whole, first, last) => last + " " + first).replace(/_/g, () => "-");\n}\n');
    expect(rust).toContain("REGEX_1.replace_with(s, |groups| {\n        let first = groups.get(1);\n        let last = groups.get(2);\n        format!(\"{last} {first}\")\n    })");
    expect(rust).toContain('REGEX_2.replace_with(&REGEX_1.replace_with(s,');
    expect(rust).toContain('}), |_| String::from("-"))');
  });

  it("keeps a RegExp in a module constant, a variable, a parameter and a field", () => {
    const rust = compile('interface Rule {\n  pattern: RegExp;\n}\nconst SLUG = /[^a-z]+/g;\nfunction count(re: RegExp, s: string): number {\n  return (s.match(re) ?? []).length;\n}\nexport function main(): void {\n  const vowels = /[aeiou]/g;\n  const rules: Rule[] = [{ pattern: /x/ }];\n  console.log(count(/a/g, "aa"), count(vowels, "io"), "A b".replace(SLUG, "-"), rules[0].pattern.test("x"));\n}\n');
    expect(rust).toContain('static SLUG_STATIC: LazyLock<crate::RustTsRegExp> = LazyLock::new(|| crate::RustTsRegExp::new(r"[^a-z]+", true));');
    expect(rust).toContain("fn count(re: &crate::RustTsRegExp, s: &str) -> i32");
    expect(rust).toContain("let vowels = REGEX_");
    expect(rust).toContain("count(&REGEX_");
    expect(rust).toContain("pattern: crate::RustTsRegExp,");
  });

  it("shares a constant with the route handlers", () => {
    const p = compileProject('import express from "express";\nconst ID = /^\\d+$/;\nconst app = express();\napp.get("/:id", (req, res) => {\n  res.send(ID.test(req.params.id) ? "ok" : "no");\n});\napp.listen(3000);\n');
    expect(p.rust).toContain('static ID_STATIC: LazyLock<crate::RustTsRegExp> = LazyLock::new(|| crate::RustTsRegExp::new(r"^[0-9]+$", false));');
    expect(p.features.has("regex")).toBe(true);
  });

  it("adds the regex crate and the runtime module only when a pattern is used", () => {
    expect(compileProject("console.log(1);\n").features.has("regex")).toBe(false);
    const p = compileProject('console.log(/a/.test("a"));\n');
    expect(p.features.has("regex")).toBe(true);
    expect(p.runtime.map(f => f.name)).toContain("regex");
    expect(p.rust).toContain("use rust_ts::regex::RustTsRegExp;");
  });
});

describe("regex: errors", () => {
  it.each([
    ['console.log(/a(?=b)/.test("ab"));\n', "lookahead (?=...) is not supported: the Rust regex crate has no lookaround"],
    ['console.log(/(?<!x)a/.test("ab"));\n', "lookbehind (?<!...) is not supported"],
    ['console.log(/(a)\\1/.test("aa"));\n', "backreferences (\\1) are not supported"],
    ['console.log(/(?<n>a)\\k<n>/.test("aa"));\n', "backreferences (\\k<name>) are not supported"],
    ['console.log(/a/y.test("a"));\n', "the y (sticky) flag is not supported: it depends on lastIndex"],
    ['console.log(/a/g.test("a"));\n', "test with the g flag depends on lastIndex"],
    ['const re = /a/g;\nconsole.log(re.exec("a"));\n', "exec with the g flag depends on lastIndex"],
    ['console.log("a".replaceAll(/a/, "b"));\n', "replaceAll needs a regular expression with the g flag"],
    ['console.log("ab".replace(/(a)/, (m, x, y) => m));\n', "the callback receives the match and 1 group(s)"],
    ['console.log("ab".split(/b/, 1));\n', "the limit of split is not supported with a regular expression yet"],
    ['console.log("ab".matchAll(/a/g));\n', "matchAll is not supported yet"],
    ['console.log("ab".replace(/a/, 3));\n', "the replacement must be a string or an arrow function"],
    ['console.log("ab".replace(/a/, m => 1));\n', "the callback of replace must return a string"],
    ['console.log(/(?i:a)/.test("A"));\n', "pattern modifiers (?i:...) are not supported yet"],
    ['console.log(/\\uD800/.test("a"));\n', "a lone surrogate cannot be matched"],
    ['console.log(/\\07/.test("a"));\n', "octal escapes are not supported"],
    ['console.log(/a{2,1}/.test("a"));\n', "Invalid regular expression: /a{2,1}/: numbers out of order in {} quantifier"],
  ])("%s", (source, message) => {
    expect(() => compile(source)).toThrow(message);
  });
});

// Patterns × texts × operations: Node.js and the native program print the same results.
const PATTERNS = String.raw`/\d+/g /\w+/g /\s+/g /[\s,]+/g /[^\s]+/g /\S+/g /\bfoo\b/g /\Bo/g /.+/g /.+/gs /^a.*$/gm /^\w+$/gm /[a-z]+/gi /colou?r/gi /a{2}/g /a{,2}/g /x{/g /}/g /]/g /[\]\-^]/g /[a\-z]/g /[\d-z]/g /\x41\u0042\u{43}/gu /\cJ/g /\//g /[^]/g /[]/g /\p{Lu}+/gu /(?<year>\d{4})-(?<month>\d\d)/g /é+/gi /\./g /a|b|c/g /(a)|(b)/g /\0/g /\t/g /[\b]/g /\$\d/g /#/g /&&/g /-/g /~/g /[~&]+/g /x*/g /(\d)(\d)?/g /\W+/g /[\W\d]+/g /[^\S\n]+/g /(?:ab)+/g /a+?/g /\u00e9|\u0065\u0301/g /\uD83D\uDE00/g /[😀-😂]/gu /./gu /[\D]+/g /[\w-]+/g /\r\n|\n/g /\S+/gu /[^a]/gu`.split(" ");
const TEXTS = ["", "foo bar  baz", "a1b22c333", "Colour color COLOR", "x\r\ny\nz\r", "tab\there\u00a0nbsp\ufeffbom\u0085nel", "été Été ÉTÉ é",
  "aa aaa a{,2} x{ } ] -^", "2026-12-26 and 1999-01-02", "a/b.c$1 #&&~-", "ab", "foo_bar foo-bar", "\b\u0000\n", "Straße KELVIN", "e\u0301 \u00e9"];
const ASTRAL = ["😀 😁 😂 ok", "a😀b"];
const unglobal = (re: string) => re.replace(/g(?=[a-z]*$)/, "");
const OPS: [string, (re: string) => string][] = [
  ["matchg", re => `(s.match(${re}) ?? []).join("|")`],
  ["match1", re => `(s.match(${unglobal(re)}) ?? []).join("|")`],
  ["repl", re => `s.replace(${re}, "[$&]")`],
  ["repl1", re => `s.replace(${re}, "<$1|$2|$\`|$'|$$|$<year>|$9>")`],
  ["fn", re => `s.replace(${re}, (m, a) => "{" + m + ":" + a + "}")`],
  ["split", re => `s.split(${unglobal(re)}).join("|")`],
  ["search", re => "`${s.search(" + re + ")}`"],
  ["test", re => "`${" + unglobal(re) + ".test(s)}`"],
];

function differentialProgram(): string {
  let body = `const TEXTS: string[] = ${JSON.stringify(TEXTS)};\nconst ASTRAL: string[] = ${JSON.stringify(ASTRAL)};\n\nexport function main(): void {\n`;
  for (const list of ["TEXTS", "ASTRAL"]) {
    body += `  for (const s of ${list}) {\n`;
    for (const p of PATTERNS) {
      // Without the u flag, JavaScript can match half of a character beyond U+FFFF.
      if (list === "ASTRAL" && !/\/[a-z]*u[a-z]*$/.test(p)) continue;
      for (const [name, op] of OPS) {
        // The callback receives a group; an absent one is "" in Rust, undefined in JavaScript.
        if (name === "fn" && (!/\((?!\?:)/.test(p) || p === "/(a)|(b)/g" || p === "/(\\d)(\\d)?/g")) continue;
        body += `    console.log(${JSON.stringify(p + " " + name)}, encodeURIComponent(${op(p)}));\n`;
      }
    }
    body += "  }\n";
  }
  return body + "}\n";
}

describe.skipIf(!hasRustc())("regex: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-regex-"));
  const exe = (name: string) => join(dir, process.platform === "win32" ? `${name}.exe` : name);
  const servers: ChildProcess[] = [];
  const ports = { node: 0, native: 0 };

  const freePort = () => new Promise<number>(resolve => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

  function start(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<void> {
    const child = spawn(command, args, { env: { ...process.env, ...env } });
    servers.push(child);
    let log = "";
    return new Promise((resolve, reject) => {
      child.stdout!.on("data", chunk => {
        log += chunk;
        if (log.includes("Server on")) resolve();
      });
      child.on("exit", code => reject(new Error(`server exited with ${code}: ${log}`)));
    });
  }

  beforeAll(async () => {
    ports.native = await freePort();
    ports.node = await freePort();
    writeFileSync(join(dir, "patterns.ts"), differentialProgram());
    const source = readFileSync("examples/http/articles.ts", "utf8");
    writeFileSync(join(dir, "articles-native.ts"), source.replace("app.listen(3000", `app.listen(${ports.native}`));
    writeFileSync(join(dir, "articles-node.ts"), source.replace("app.listen(3000", `app.listen(${ports.node}`));
    const builds = await Promise.all([
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", "examples/regex.ts", "--dev", "-o", exe("regex")]),
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "patterns.ts"), "--dev", "-o", exe("patterns")]),
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "articles-native.ts"), "--dev", "-o", exe("articles")]),
    ]);
    for (const build of builds) expect(build.stderr).not.toMatch(/warning/);
    await Promise.all([
      start(exe("articles"), [], {}),
      start(process.execPath, ["--import", "tsx", join(dir, "articles-node.ts")],
        { NODE_ENV: "production", NODE_PATH: join(process.cwd(), "node_modules") }),
    ]);
  }, 900000);

  afterAll(async () => {
    await Promise.all(servers.map(child => new Promise(resolve => {
      if (child.exitCode !== null) return resolve(null);
      child.once("exit", resolve);
      child.kill();
    })));
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it("prints what Node.js prints for the example", async () => {
    const node = await run(process.execPath, ["--import", "tsx", "examples/async/run.mjs", "examples/regex.ts"]);
    const native = await run(exe("regex"), []);
    expect(native.stdout).toBe(node.stdout);
    expect(native.stdout).toContain("26.12.2026\n");
    expect(native.stdout).toContain("x|1|y|22|z\n");
  });

  it("matches, replaces and splits every text as Node.js does", async () => {
    const node = await run(process.execPath, ["--import", "tsx", "examples/async/run.mjs", join(dir, "patterns.ts")], { maxBuffer: 64 << 20 });
    const native = await run(exe("patterns"), [], { maxBuffer: 64 << 20 });
    const lines = node.stdout.split("\n");
    expect(lines.length).toBeGreaterThan(6000);
    expect(native.stdout.split("\n")).toEqual(lines);
  });

  it("answers like Express", async () => {
    for (const path of ["/articles/6f1c2b9e-0d4a-4c3e-9b1f-2a7d5e8c4b10", "/articles/A3E85C71-77B2-4F0D-8E5A-91C4D2F6B3A8",
      "/articles/nope", "/articles/00000000-0000-0000-0000-000000000000", "/search?q=rust,%20regular;once", "/search?q=", "/search",
      "/search?q=%20%20Hello%20World!%20"]) {
      const [a, b] = await Promise.all([ports.native, ports.node].map(async port => {
        const r = await fetch(`http://127.0.0.1:${port}${path}`);
        return { status: r.status, type: r.headers.get("content-type"), body: await r.text() };
      }));
      expect(a, path).toEqual(b);
    }
  });
});
