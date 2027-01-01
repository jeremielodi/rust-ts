// The rows and the columns that move, and the names of the cells (src/codegen/excelMoveCalls.ts, excelMoves.ts).
import { execFile, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileError, hasRustc, rust } from "./helpers.js";
import { compare } from "./fixtures/excel/compare.mjs";

const root = join(import.meta.dirname, ".."), run = promisify(execFile);
const START = `import ExcelJS from "exceljs";
const book = new ExcelJS.Workbook();
const sheet = book.addWorksheet("A");
`;

describe("the rows of exceljs that move", () => {
  it("calls the runtime", () => {
    const code = rust(START + `interface Line { name: string; price: double }
const lines: Line[] = [{ name: "a", price: 1.5 }];
const rows: string[][] = [["a"], ["b"]];
sheet.insertRow(2, ["x", 1], "i");
sheet.insertRows(2, lines.map(l => [l.name, l.price]));
sheet.spliceRows(3, 1);
sheet.spliceRows(3, 0, ["y"], ...rows);
sheet.spliceColumns(1, 1, ["z", 2]);
sheet.duplicateRow(1, 2, true);
sheet.addRow(["last"], "i+");
book.definedNames.add("A!$A$1", "first");
sheet.getCell("B1").name = "second";`);
    for (const line of ['sheet.insert_row(2, crate::RustTsRowData::of(&[&"x", &1]), "i");', "crate::RustTsRowData::of(&[&l.name, &l.price])", "sheet.splice_rows(3, 1, Vec::new());",
      'vec![crate::RustTsRowData::of(&[&"y"])], ', 'sheet.splice_columns(1, 1, vec![crate::RustTsRowData::of(&[&"z", &2])]);', "sheet.duplicate_row(1, 2, true);", '.inherit("i+");',
      'book.add_name("A!$A$1", "first");', '.set_name("second");']) expect(code).toContain(line);
  });

  it.each([
    ["an unknown style", 'sheet.insertRow(1, ["a"], "x");', "`x` is not a style of a new row"],
    ["the style of the row below a new last row", 'sheet.addRow(["a"], "o");', "`o` is not a style of addRow"],
    ["a row that is a text", 'sheet.insertRow(1, "a");', "a row is an array or an object, not `String`"],
    ["spliceRows without count", "sheet.spliceRows(2);", "spliceRows takes the first row and the count to remove"],
    ["a column with keys", "sheet.spliceColumns(2, 0, { a: 1 });", "the values of a column are an array"],
    ["a list in the list of insertRows", 'const rows = [["a"]]; sheet.insertRows(1, [["b"], ...rows]);', "give one list of rows"],
    ["the ranges of a name", 'const r = book.definedNames.getRanges("x"); console.log(r);', "book.definedNames.getRanges is not supported yet"],
    ["the first name of a cell", 'console.log(sheet.getCell("A1").name);', "`name` of a cell cannot be read yet"],
  ])("refuses %s", (_, source, message) => {
    expect(compileError(START + source).message).toBe(message);
  });
});

describe.skipIf(!hasRustc())("the rows that move, native and Node.js", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-excel-rows-"));
  const exe = (name: string) => join(dir, process.platform === "win32" ? `${name}.exe` : name);
  const loader = new URL("../node_modules/tsx/dist/loader.mjs", import.meta.url).href, prelude = new URL("../prelude/node.mjs", import.meta.url).href;
  const NAMES = ["rows", "held", "example", "keep"];

  beforeAll(async () => {
    for (const name of ["rows", "held"]) copyFileSync(join(root, `tests/fixtures/excelRows/${name}.ts`), join(dir, name + ".ts"));
    copyFileSync(join(root, "tests/fixtures/excelParts/keep.ts"), join(dir, "keep.ts"));
    copyFileSync(join(root, "examples/excelRows.ts"), join(dir, "example.ts"));
    writeFileSync(join(dir, "package.json"), '{ "type": "module" }');
    // rust-ts calls main, Node.js does not.
    for (const name of NAMES) writeFileSync(join(dir, `${name}-node.ts`), readFileSync(join(dir, name + ".ts"), "utf8") + "\nawait main();\n");
    symlinkSync(join(root, "node_modules"), join(dir, "node_modules"), "junction");
    const builds = await Promise.all(NAMES.map(name => run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, name + ".ts"), "--dev", "-o", exe(name)], { cwd: root })));
    for (const build of builds) expect(build.stderr).not.toMatch(/warning/);
  }, 900000);

  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  const start = (name: string, native: boolean, ...args: string[]): string => {
    const out = join(dir, `${name}-${native ? "native" : "node"}`);
    mkdirSync(out, { recursive: true });
    const result = spawnSync(native ? exe(name) : process.execPath, [...(native ? [] : ["--import", loader, "--import", prelude, `${name}-node.ts`]), ...args],
      { cwd: dir, encoding: "utf8", env: { ...process.env, TMPDIR: out, TMP: out, TEMP: out } });
    expect(result.status, result.stderr).toBe(0);
    return result.stdout;
  };
  const same = async (native: string, node: string, least: number): Promise<void> => {
    const { count, differences } = await compare(native, node);
    expect(differences.filter(d => !/^\.(created|modified):|pageSetup/.test(d))).toEqual([]);
    expect(count).toBeGreaterThan(least);
  };

  it("moves the rows, the columns and the names as Node.js, and keeps the names of a file", async () => {
    const native = join(dir, "native.xlsx"), node = join(dir, "node.xlsx");
    const printed = start("rows", true, native);
    expect(printed).toBe(start("rows", false, node));
    expect(printed.trim().split("\n")).toHaveLength(3);
    await same(native, node, 800);
    start("keep", true, join(dir, "kept.xlsx"), native);
    await same(join(dir, "kept.xlsx"), native, 800);
  }, 120000);

  it("makes the quotation of the example", async () => {
    expect(start("example", true)).toBe(start("example", false));
    await same(join(dir, "example-native/quotation.xlsx"), join(dir, "example-node/quotation.xlsx"), 80);
  }, 120000);

  // exceljs leaves the notes and the rules where they were, and loses the merged ranges.
  it("moves what the cells hold", async () => {
    const file = join(dir, "held.xlsx"), bounds = "is out of bounds. Excel supports rows from 1 to 1048576";
    expect(start("held", true, file).trim().split("\n")).toEqual(["true true true 9", "7", `0 ${bounds}`, `1048577 ${bounds}`, "Invalid Address: no sheet"]);
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(file);
    const sheet = book.worksheets[0]!, notes: string[] = [];
    sheet.eachRow(row => row.eachCell({ includeEmpty: true }, cell => { if (cell.note) notes.push(`${cell.address} ${cell.note}`); }));
    expect(notes).toEqual(["D6 five"]);
    expect(Object.keys((sheet as unknown as { dataValidations: { model: object } }).dataValidations.model)).toEqual(["B6"]);
    expect((sheet.model as unknown as { merges: string[] }).merges).toEqual(["A3:B5", "A7:D7"]);
    expect(sheet.getColumn(1).values.slice(1)).toEqual(["top", "r1", "r3", "r3", "r3", "r5", "r6"]);
  }, 120000);
});
