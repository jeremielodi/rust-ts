// CSV texts (src/codegen/csv.ts, csvRuntime.ts), compared with papaparse.
import { execFile, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileError, hasRustc, rust } from "./helpers.js";

const root = join(import.meta.dirname, ".."), run = promisify(execFile);
const START = `import Papa from "papaparse";
interface Line { name: string; price: double }
interface Note { name: string; note?: string }
interface Day { at: Date }
const text = "a", lines: Line[] = [], notes: Note[] = [], days: Day[] = [];
`;

describe("csv", () => {
  it("calls the runtime with the options that are given", () => {
    const code = rust(START + `console.log(Papa.unparse(lines, { delimiter: ";" }), Papa.unparse(lines));
console.log(Papa.parse<Line>(text, { header: true, dynamicTyping: { price: true } }).data.length);`);
    expect(code).toContain('crate::rust_ts_csv_unparse(&lines, &crate::RustTsCsvWriter { delimiter: ";", ..Default::default() })');
    expect(code).toContain("crate::rust_ts_csv_unparse(&lines, &crate::RustTsCsvWriter::default())");
    expect(code).toMatch(/crate::rust_ts_csv_parse::<Line>\(&?text, &crate::RustTsCsvReader \{ header: true, typing: crate::RustTsCsvTyping::Columns\(&\["price"\]\), \.\.Default::default\(\) \}\)/);
  });

  it("writes only the part that the program uses", () => {
    const code = rust(START + "console.log(Papa.unparse(lines));");
    expect(code).toContain("fn rust_ts_csv_unparse");
    expect(code).not.toContain("fn rust_ts_csv_parse");
    expect(rust('console.log("a,b");')).not.toContain("rust_ts_csv");
  });

  const absent = "papaparse takes the columns from the first row, where an optional field can be absent";
  it.each([
    ["an optional column without names", "Papa.unparse(notes);", absent],
    ["an optional column of a mapped row", "Papa.unparse(notes.map(n => ({ a: n.name, b: n.note })));", absent],
    ["a row that is a number", "Papa.unparse([1, 2]);", "a row of Papa.unparse is an object or an array"],
    ["a date with quotes", "Papa.unparse(days, { quotes: true });", "papaparse writes no quotes around a date"],
    ["no column", "Papa.unparse(lines, { columns: [] });", "the option columns is empty"],
    ["a number without dynamicTyping", "Papa.parse<Line>(text, { header: true });", "the column price is a text without the option dynamicTyping"],
    ["a text with dynamicTyping", "Papa.parse<Line>(text, { header: true, dynamicTyping: true });", "dynamicTyping would turn the column name into a number when it looks like one"],
    ["an object without header", "Papa.parse<Line>(text);", "a row without the option header is an array"],
    ["an array with header", "Papa.parse<string[]>(text, { header: true });", "a row with the option header is an object"],
    ["rows without a type", "Papa.parse(text);", "write the type of the rows"],
    ["a date to read", "Papa.parse<Day>(text, { header: true });", "Papa.parse gives the text of a date, not a Date"],
    ["another option", "Papa.parse<string[]>(text, { worker: true });", "the option worker of Papa.parse is not supported"],
    ["a transform that gives a number", "Papa.parse<string[]>(text, { transform: v => 3 });", "the function of transform gives a text, not `i32`"],
    ["another member", "Papa.DefaultDelimiter;", "Papa.DefaultDelimiter is not supported yet"],
  ])("refuses %s", (_, source, message) => {
    expect(compileError(START + source).message).toBe(message);
  });
});

/** Texts made of the characters that matter, always the same. */
function texts(count: number): string {
  let seed = 7;
  const next = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
  const pieces = ['"', '"', '""', ",", ",", ";", "\t", "|", "\n", "\n", "\r\n", "\r", " ", "a", "bc", "1", "2.5", "#", "é", "\ufeff", "'", "\\", "\x1e", "=1", "😀", '","', '"\n"'];
  const cells = ["a", "b", "x y", '"q,1"', '"a""b"', "", " ", '"l\nm"', '"s" ', "3"];
  const pick = (from: string[]): string => from[next(from.length)]!;
  return Array.from({ length: count }, (_, i) => {
    if (i % 4) return Array.from({ length: next(15) }, () => pick(pieces)).join("");
    const delimiter = pick([",", ";", "\t", "|"]), newline = pick(["\n", "\r\n", "\r"]), width = 1 + next(4);
    return Array.from({ length: 1 + next(13) }, () => Array.from({ length: next(5) ? width : 1 + next(5) }, () => pick(cells)).join(delimiter)).join(newline) + (next(2) ? newline : "");
  }).join("\0");
}

describe.skipIf(!hasRustc())("csv, native and Node.js", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-csv-"));
  const exe = (name: string) => join(dir, process.platform === "win32" ? `${name}.exe` : name);

  beforeAll(async () => {
    // The generated Rust is written beside the programs, and Node.js finds papaparse from their folder.
    const fixtures = join(root, "tests/fixtures/csv");
    for (const file of readdirSync(fixtures).filter(f => f.endsWith(".ts"))) copyFileSync(join(fixtures, file), join(dir, file));
    copyFileSync(join(root, "examples/csvExport.ts"), join(dir, "example.ts"));
    symlinkSync(join(root, "node_modules"), join(dir, "node_modules"), "junction");
    writeFileSync(join(dir, "texts.bin"), texts(1200));
    writeFileSync(join(dir, "mismatch.ts"), `import Papa from "papaparse";
interface Count { n: int; on?: boolean }
for (const t of ["n,on\\n1,true", "n,on\\n1,", "n,on\\nx,true", "n,on\\n2.5,true", "n,on\\n99999999999,true", "n,on\\n1,yes", "on\\ntrue", "n,on\\n1,true\\n"]) {
  try { console.log(Papa.parse<Count>(t, { header: true, dynamicTyping: true }).data.map(c => c.n + " " + (c.on ?? false)).join()); } catch (e) { console.log((e as Error).message); }
}
`);
    const builds = await Promise.all(["options", "written", "read", "example", "mismatch"].map(name =>
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, name + ".ts"), "--dev", "-o", exe(name)], { cwd: root })));
    for (const build of builds) expect(build.stderr).not.toMatch(/warning/);
  }, 900000);

  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  it.each([["options", 50000], ["written", 60], ["read", 10], ["example", 9]])("%s prints what Node.js prints", (name, least) => {
    const options = { cwd: dir, encoding: "utf8" as const, maxBuffer: 1 << 28 };
    const loader = new URL("../node_modules/tsx/dist/loader.mjs", import.meta.url).href, prelude = new URL("../prelude/node.mjs", import.meta.url).href;
    const expected = spawnSync(process.execPath, ["--import", loader, "--import", prelude, name + ".ts"], options);
    expect(expected.status, expected.stderr).toBe(0);
    const native = spawnSync(exe(name), [], options);
    expect(native.status, native.stderr).toBe(0);
    const lines = expected.stdout.split("\n");
    expect(lines.length).toBeGreaterThan(least);
    const written = native.stdout.split("\n");
    const other = lines.findIndex((line, i) => line !== written[i]);
    expect(written[other]).toBe(lines[other]);
    expect(written.length).toBe(lines.length);
  }, 120000);

  it("gives an error for a value that does not have the type of its column", () => {
    expect(spawnSync(exe("mismatch"), [], { encoding: "utf8" }).stdout.trimEnd().split("\n")).toEqual(["1 true", "1 false",
      'data[0].n: expected an integer, not "x"', 'data[0].n: expected an integer, not "2.5"', 'data[0].n: expected a smaller integer, not "99999999999"',
      'data[0].on: expected a boolean, not "yes"', "data[0].n is missing",
      'data[1].n: expected an integer, not "" (an empty line: the option skipEmptyLines leaves it out)']);
  });
});
