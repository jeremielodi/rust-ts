import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const example = readFileSync("examples/templates.ts", "utf8");
const native = it.skipIf(!hasRustc());

it("uses format for stored strings and writes directly to println", () => {
  const out = rust('const userName = "Ada"; const line = `Hi ${userName}`; console.log(`{${line}}`);');
  expect(out).toContain('let line = format!("Hi {user_name}");');
  expect(out).toContain('println!("{{{line}}}");');
  expect(out).not.toContain(".clone()");
});

native("interpolates object fields, callback parameters and multiline text", () => {
  expect(compileAndRun(example)).toMatchObject({
    code: 0, warnings: "", stdout: "Inventory (2)\n1. Notebook: 4 units\n2. Pencil: 12 units\n",
  });
});

native("preserves escaping, braces, adjacent expressions and nested templates", () => {
  const run = compileAndRun([
    'const n = 3;',
    'const plain = `a\\nb`;',
    'console.log(`\\${n} {${n}}${n + 1} ${`n=${n}`} ${"{}"}`);',
    'console.log(plain);',
  ].join("\n"));
  expect(run).toMatchObject({ code: 0, warnings: "", stdout: "${n} {3}4 n=3 {}\na\nb\n" });
});

native("borrows interpolated strings with comments and evaluates calls once", () => {
  const run = compileAndRun([
    'function next(): int { console.log("called"); return 4; }',
    'const word = "ok";',
    'const text = `${/* original */ word}=${next()}`;',
    'console.log(text, word);',
  ].join("\n"));
  expect(run.rust).toContain("/* original */");
  expect(run).toMatchObject({ code: 0, warnings: "", stdout: "called\nok=4 ok\n" });
});

native("parses a typed object inside an interpolation", () => {
  const run = compileAndRun('interface P { x: int; } function get(p: P): int { return p.x; } console.log(`x=${get({ x: 7 })}`);');
  expect(run).toMatchObject({ code: 0, warnings: "", stdout: "x=7\n" });
});

it.each([
  ["const s = `${}`;", /interpolation/],
  ["const s = `${missing}`;", /unknown/],
  ["const s = `${1;", /interpolation/],
  ["const s = `${console.log(1)}`;", /without a value/],
])("rejects %s", (source, error) => {
  expect(() => rust(source)).toThrow(error);
});
