// a.localeCompare(b) (src/codegen/textOrder.ts and collationTable.ts), compared with Node.js.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { charTable } from "../src/codegen/collationTable.js";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);
const HEAD = 'const a: string = "a";\nconst b: string = "b";\nconst tag: string = "fr";\n';

describe("localeCompare: the generated code", () => {
  it.each([
    ["a.localeCompare(b)", "crate::rust_ts_locale_compare(&a, &b)"],
    ['a.localeCompare("b", "fr-FR")', 'crate::rust_ts_locale_compare(&a, "b")'],
    ["a.trim().localeCompare(b, undefined)", "crate::rust_ts_locale_compare(a.trim(), &b)"],
    ['a.localeCompare(b, "sv")', "crate::rust_ts_compare_with(&a, &b, crate::RustTsOrder { locale: crate::RustTsLocale::SvSe, levels: 3, numeric: false })"],
    ['a.localeCompare(b, undefined, { sensitivity: "base", numeric: true })', "levels: 1, numeric: true"],
    ["a.localeCompare(b, tag)", "crate::RustTsLocale::of(&tag)"],
  ])("%s", (call, code) => {
    expect(rust(HEAD + `console.log(${call});`)).toContain(code);
  });

  it("writes the table of Swedish only when it is used", () => {
    expect(rust(HEAD + "console.log(a.localeCompare(b));")).not.toContain("SWEDISH");
    expect(rust(HEAD + 'console.log(a.localeCompare(b, "sv"));')).toContain("static SWEDISH");
  });

  it("knows a try that catches the error of an unknown language", () => {
    expect(rust(HEAD + "try { console.log(a.localeCompare(b, tag)); } catch (e) { console.log(1); }")).toContain("crate::RustTsLocale::try_of(&tag)");
  });

  it.each([
    ["a.localeCompare()", "localeCompare takes a text, a language and options"],
    ["a.localeCompare(3)", "a compared text is a string"],
    ['a.localeCompare(b, "de")', 'the language "de" is not supported yet'],
    ['a.localeCompare(b, "fr", { sensitivity: "case" })', 'sensitivity is one of "base", "accent", "variant" here'],
    ['a.localeCompare(b, "fr", { caseFirst: "upper" })', "the option `caseFirst` of localeCompare is not supported yet"],
    ['a.localeCompare(b, "fr", { numeric: a === b })', "numeric is true or false here"],
  ])("refuses %s", (call, message) => {
    expect(() => compile(HEAD + `console.log(${call});`)).toThrow(message);
  });

  it("refuses a text that can be undefined", () => {
    expect(() => compile('function f(x: string | undefined): int { return "a".localeCompare(x); }\nconsole.log(f("b"));')).toThrow("a compared text can be undefined");
  });
});

/** One line for each text: a number made of its comparisons with all the others. */
const hashes = (args: string[]) => args.map(arg => `for (const a of words) {
  let hash = 7;
  let at = 0;
  for (const b of words) {
    hash = (hash * 31 + a.localeCompare(b${arg}) + 2 + at) % 1000003;
    at = at + 1;
  }
  console.log(a, hash);
}
`).join("");

/** Texts close to one another, always the same ones. */
function texts(count: number): string[] {
  const near = [..."aAeEoOsStThHdDyYuUzZ 019-'_.,ßæœŒÆÅåÄäÖöØøéÉèêïîôüÜçñđþÞęő½²™日😀\u0301\u0308\u030a"];
  let seed = 11;
  const next = (n: number) => (seed = seed * 7919 % 1000003) % n;
  const found = new Set([""]);
  while (found.size < count) {
    const text = Array.from({ length: 1 + next(5) }, () => near[next(near.length)]).join("");
    for (const x of [text, text.toUpperCase(), text.normalize("NFD"), text.normalize("NFD").replace(/\p{M}/gu, ""), text + "01"]) if (next(2)) found.add(x);
  }
  return [...found].slice(0, count);
}

const words = (list: string[]) => `const words: string[] = ${JSON.stringify(list)};\n`;
const PROGRAMS: Record<string, string> = {
  example: "",
  characters: words([...charTable().weights.keys()].filter(c => c >= " " && !/\p{Cc}|\p{Cf}|\p{Zl}|\p{Zp}/u.test(c))) + hashes([""]),
  languages: words(texts(300)) + hashes(["", ', "sv"', ', "fr-CA"', ', "en-GB"']),
  options: words(texts(300)) + hashes([', undefined, { sensitivity: "base" }', ', "fr", { sensitivity: "accent" }', ', "en", { numeric: true }', ', "sv", { numeric: true, sensitivity: "base" }']),
  uses: `class Person {
  name: string; city: string;
  constructor(name: string, city: string) { this.name = name; this.city = city; }
  compareWith(other: Person): int { return this.name.localeCompare(other.name) || -this.city.localeCompare(other.city); }
}
function check(a: string, b: string, locale: string): string {
  try { const r = a.localeCompare(b, locale); return \`ok \${r}\`; } catch (e) { return "caught"; }
}
function ordered(list: string[], locale: string): string { return list.toSorted((x, y) => x.localeCompare(y, locale)).join(" "); }
let people: Person[] = [new Person("Åsa", "Paris"), new Person("Zoé", "Goma"), new Person("asa", "Goma"), new Person("Zoé", "Lyon")];
people.sort((a, b) => a.compareWith(b));
console.log(people.map(p => p.name + p.city).join(" "));
const list: string[] = ["öl", "zon", "ål", "ost"];
console.log(ordered(list, "sv"), ordered(list, "en"), check("a", "b", "fr-CA"));
let pairs: [string, int][] = [["b", 1], ["À", 2]];
pairs.sort(([a], [b]) => a.localeCompare(b));
console.log(pairs.map(p => p[0]).join(","), list.reduce((m, k) => (k.localeCompare(m) > 0 ? k : m), ""));
console.log("a\\u0001".localeCompare("a"), "и\\u0306".localeCompare("й"), "007".localeCompare("7", "en", { numeric: true }));
`,
};

describe.skipIf(!hasRustc())("localeCompare: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-order-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  it.each(Object.keys(PROGRAMS))("%s", async name => {
    const file = name === "example" ? "examples/dictionary.ts" : join(dir, name + ".ts");
    if (name !== "example") writeFileSync(file, PROGRAMS[name]!);
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file], { maxBuffer: 1 << 26 });
    const native = compileAndRun(readFileSync(file, "utf8"));
    expect(native).toMatchObject({ code: 0, warnings: "" });
    expect(native.stdout.replace(/\r/g, "").split("\n")).toEqual(node.stdout.replace(/\r/g, "").split("\n"));
  }, 300_000);
});
