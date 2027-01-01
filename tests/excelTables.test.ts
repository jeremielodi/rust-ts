// The tables of a sheet of exceljs (src/codegen/excelTableCalls.ts, excelTables.ts).
import { execFile, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileError, hasRustc, rust } from "./helpers.js";
import { compare } from "./fixtures/excel/compare.mjs";

const root = join(import.meta.dirname, ".."), run = promisify(execFile);
const START = `import ExcelJS from "exceljs";
const book = new ExcelJS.Workbook();
const sheet = book.addWorksheet("A");
`;
const table = (fields: string) => `sheet.addTable({ ${fields} });`;

describe("the tables of exceljs", () => {
  it("calls the runtime", () => {
    const code = rust(START + `const sales = sheet.addTable({ name: "Sales", ref: "A1", columns: [{ name: "Product" }, { name: "Price" }], rows: [["Tea", 2.5]] });
sales.addRow(["Cup", 4]);
sales.addRow(["Spoon", 1], 0);
sales.removeRows(0, 1);
sales.totalsRow = true;
sales.showRowStripes = true;
sales.commit();`);
    for (const line of ['vec![crate::RustTsRowData::of(&[&"Tea", &2.5])]', 'sales.add_row(crate::RustTsRowData::of(&[&"Cup", &4]), None);', "Some(0));", "sales.remove_rows(0, 1);",
      "sales.set_totals_row(true);", "sales.set_shown(2, true);", "sales.commit();"]) expect(code).toContain(line);
  });

  it.each([
    ["a table without rows", table('name: "T", ref: "A1", columns: [{ name: "a" }]'), "a table has the field rows"],
    ["a name with a space", table('name: "My table", ref: "A1", columns: [{ name: "a" }], rows: []'), "Excel refuses the name of table `My table`"],
    ["a name that is a cell", table('name: "AB12", ref: "A1", columns: [{ name: "a" }], rows: []'), "Excel refuses the name of table `AB12`"],
    ["a range as its place", table('name: "T", ref: "A1:B2", columns: [{ name: "a" }], rows: []'), "`A1:B2` is not the address of a cell"],
    ["a column without name", table('name: "T", ref: "A1", columns: [{ filterButton: true }], rows: []'), "a column of a table has a name"],
    ["an unknown function", table('name: "T", ref: "A1", columns: [{ name: "a" }, { name: "b", totalsRowFunction: "median" }], rows: []'), "`median` is not a function of the totals row"],
    ["an unknown option", table('name: "T", ref: "A1", columns: [{ name: "a", width: 3 }], rows: []'), "the option width of columns is not supported"],
    ["a table that can be absent", 'sheet.getTable("T").commit();', "a table can be undefined here"],
    ["a column that is added", 'const t = sheet.getTable("T"); if (t) t.addColumn({ name: "b" }, [1]);', "`addColumn` of a table is not supported yet"],
  ])("refuses %s", (_, source, message) => {
    expect(compileError(START + source).message).toBe(message);
  });
});

describe.skipIf(!hasRustc())("the tables of a sheet, native and Node.js", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-excel-tables-"));
  const exe = (name: string) => join(dir, process.platform === "win32" ? `${name}.exe` : name);
  const loader = new URL("../node_modules/tsx/dist/loader.mjs", import.meta.url).href, prelude = new URL("../prelude/node.mjs", import.meta.url).href;
  const NAMES = ["tables", "inside", "example", "keep"];

  beforeAll(async () => {
    for (const name of ["tables", "inside"]) copyFileSync(join(root, `tests/fixtures/excelTables/${name}.ts`), join(dir, name + ".ts"));
    copyFileSync(join(root, "tests/fixtures/excelParts/keep.ts"), join(dir, "keep.ts"));
    copyFileSync(join(root, "examples/excelTables.ts"), join(dir, "example.ts"));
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
    // exceljs writes the style of a column in an attribute that Excel does not know.
    expect(differences.filter(d => !/^\.(created|modified):|pageSetup|\.tables\.\d+\.columns\.\d+\.(dxfId|style)/.test(d))).toEqual([]);
    expect(count).toBeGreaterThan(least);
  };
  const cells = (sheet: ExcelJS.Worksheet): string[] => {
    const all: string[] = [];
    sheet.eachRow((row, n) => all.push(`${n}: ${Array.from({ length: row.cellCount }, (_, i) => row.getCell(i + 1)).map(c => c.formula ? "=" + c.formula : c.text).join("|")}`));
    return all;
  };

  it("writes the tables of Node.js, and keeps those of a file", async () => {
    const native = join(dir, "native.xlsx"), node = join(dir, "node.xlsx"), kept = join(dir, "kept.xlsx");
    const printed = start("tables", true, native);
    expect(printed).toBe(start("tables", false, node));
    expect(printed).toBe("Sales B2 true true true false\nF4 true 8\n");
    await same(native, node, 200);
    start("keep", true, kept, native);
    await same(kept, native, 200);
  }, 120000);

  it("puts rows and columns in a table, and adds rows to the table of a file", async () => {
    const input = join(dir, "input.xlsx"), file = join(dir, "inside.xlsx");
    start("tables", true, input);
    expect(start("inside", true, file, input)).toBe("B2 true\nB3\nInvalid Address: ?\n0 is out of bounds. Excel supports rows from 1 to 1048576\n");
    const book = new ExcelJS.Workbook();
    // exceljs cannot read the formula of a totals row, which Excel writes too.
    const zip = await JSZip.loadAsync(readFileSync(file)), path = "xl/tables/table4.xml", xml = await zip.file(path)!.async("string");
    expect(xml).toContain('totalsRowFunction="custom"><totalsRowFormula>1+1</totalsRowFormula>');
    zip.file(path, xml.replace(/<totalsRowFormula>.*?<\/totalsRowFormula>/, ""));
    await book.xlsx.load(await zip.generateAsync({ type: "arraybuffer" }));
    const sheet = book.worksheets[0]!, found = (sheet.model as unknown as { tables: { name: string; tableRef: string; columns: { name: string }[] }[] }).tables;
    expect(found.map(t => [t.name, t.tableRef, t.columns.map(c => c.name)])).toEqual([["Sales", "B3:E10", ["Product", "Price", "Column1", "Count"]]]);
    expect(cells(sheet).map(line => line.replace(/\|+$/, ""))).toEqual(["3: |Product|Price|Column1|Count", "4: |First|0|1|0", "5: |Inserted|9", "6: |Tea|2.5||4",
      "7: |Cup|4||10", "8: |Spoon|1.25||6", "9: |Added|3||3", "10: |All:|=SUBTOTAL(101,Sales[Price])||=SUBTOTAL(109,Sales[Count])"]);
    const empty = book.getWorksheet("Empty")!;
    expect((empty.model as unknown as { tables: { tableRef: string }[] }).tables[0]!.tableRef).toBe("A1:C3");
    expect(empty.getCell("B3").formula).toBe("1+1");
    expect(empty.getCell("C3").formula).toBe("SUBTOTAL(104,Empty[It''s])");
  }, 120000);

  it("makes the tables of the example", async () => {
    expect(start("example", true)).toBe(start("example", false));
    await same(join(dir, "example-native/stock.xlsx"), join(dir, "example-node/stock.xlsx"), 80);
  }, 120000);
});
