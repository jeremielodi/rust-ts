// sheet.addPivotTable, which rust-ts adds to the worksheets of exceljs (src/codegen/excelPivotCalls.ts, excelPivots.ts).
import { execFile, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileError, hasRustc, rust } from "./helpers.js";

const root = join(import.meta.dirname, ".."), run = promisify(execFile);
const START = `import ExcelJS from "exceljs";
const book = new ExcelJS.Workbook();
const sheet = book.addWorksheet("A");
`;
const pivot = (fields: string) => START + `const data = book.addWorksheet("Data"); sheet.addPivotTable({ ${fields} });`;
const VALUES = 'values: [{ field: "Amount" }]';

describe("sheet.addPivotTable", () => {
  it("calls the runtime", () => {
    const code = rust(pivot(`source: data, rows: ["Region"], ${VALUES}, at: "A3"`) + "\nconsole.log(data.rowCount);");
    expect(code).toContain('sheet.add_pivot_table(&data, serde_json::json!({ "rows": ["Region"], "values": [{ "field": "Amount" }], "at": "A3" }));');
  });

  it.each([
    ["a table without source", `rows: ["Region"], ${VALUES}, at: "A3"`, "a pivot table has the field source"],
    ["a source that is a range", `source: "A1:C9", rows: ["Region"], ${VALUES}, at: "A3"`, "the source of a pivot table is a worksheet"],
    ["a table without rows", `source: data, rows: [], ${VALUES}, at: "A3"`, "a pivot table has at least one field in its rows"],
    ["a table without values", 'source: data, rows: ["Region"], values: [], at: "A3"', "a pivot table has at least one value"],
    ["a field that is used twice", `source: data, rows: ["Region"], columns: ["Region"], ${VALUES}, at: "A3"`, "the field Region is used twice in the rows, the columns and the filters"],
    ["an unknown metric", 'source: data, rows: ["Region"], values: [{ field: "Amount", metric: "median" }], at: "A3"', "`median` is not a metric of a pivot table"],
    ["a range as its place", `source: data, rows: ["Region"], ${VALUES}, at: "A3:B9"`, "`A3:B9` is not the address of a cell"],
    ["an unknown option", `source: data, rows: ["Region"], ${VALUES}, at: "A3", theme: "Light"`, "the option theme of addPivotTable is not supported"],
  ])("refuses %s", (_, fields, message) => {
    expect(compileError(pivot(fields)).message).toBe(message);
  });
});

describe.skipIf(!hasRustc())("the pivot tables of a workbook, native and Node.js", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-excel-pivots-"));
  const exe = (name: string) => join(dir, process.platform === "win32" ? `${name}.exe` : name);
  const loader = new URL("../node_modules/tsx/dist/loader.mjs", import.meta.url).href, prelude = new URL("../prelude/node.mjs", import.meta.url).href;
  const NAMES = ["pivots", "example", "keep"], WARNING = "rust-ts: sheet.addPivotTable: Node.js writes the workbook without its pivot tables\n";

  beforeAll(async () => {
    copyFileSync(join(root, "tests/fixtures/excelPivots/pivots.ts"), join(dir, "pivots.ts"));
    copyFileSync(join(root, "tests/fixtures/excelParts/keep.ts"), join(dir, "keep.ts"));
    copyFileSync(join(root, "examples/excelPivots.ts"), join(dir, "example.ts"));
    writeFileSync(join(dir, "package.json"), '{ "type": "module" }');
    // rust-ts calls main, Node.js does not.
    for (const name of NAMES) writeFileSync(join(dir, `${name}-node.ts`), readFileSync(join(dir, name + ".ts"), "utf8") + "\nawait main();\n");
    symlinkSync(join(root, "node_modules"), join(dir, "node_modules"), "junction");
    const builds = await Promise.all(NAMES.map(name => run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, name + ".ts"), "--dev", "-o", exe(name)], { cwd: root })));
    for (const build of builds) expect(build.stderr).not.toMatch(/warning/);
  }, 900000);

  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  const start = (name: string, native: boolean, ...args: string[]) => {
    const out = join(dir, `${name}-${native ? "native" : "node"}`);
    mkdirSync(out, { recursive: true });
    const result = spawnSync(native ? exe(name) : process.execPath, [...(native ? [] : ["--import", loader, "--import", prelude, `${name}-node.ts`]), ...args],
      { cwd: dir, encoding: "utf8", env: { ...process.env, TMPDIR: out, TMP: out, TEMP: out } });
    expect(result.status, result.stderr).toBe(0);
    return result;
  };
  const documents = async (path: string): Promise<Map<string, string>> => {
    const zip = await JSZip.loadAsync(readFileSync(path));
    return new Map(await Promise.all(Object.values(zip.files).filter(f => /\.(xml|rels)$/.test(f.name)).map(async f => [f.name, await f.async("string")] as const)));
  };
  /** The texts of a part of a sheet. */
  const cells = async (path: string, name: string, area: string): Promise<string[]> => {
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(path);
    const [from, to] = area.split(":").map(a => book.getWorksheet(name)!.getCell(a)) as [ExcelJS.Cell, ExcelJS.Cell], rows: string[] = [];
    for (let row = Number(from.row); row <= Number(to.row); row++) {
      const line: string[] = [];
      for (let column = Number(from.col); column <= Number(to.col); column++) {
        const { value } = book.getWorksheet(name)!.getCell(row, column);
        line.push(value === null ? "" : value instanceof Date ? value.toISOString() : typeof value === "object" && "error" in value ? value.error : String(value));
      }
      rows.push(line.join("|"));
    }
    return rows;
  };

  it("computes the totals of Excel", async () => {
    const native = join(dir, "native.xlsx"), node = join(dir, "node.xlsx");
    const ours = start("pivots", true, native), theirs = start("pivots", false, node);
    expect(ours.stdout).toBe("the name count of a value is already used in the pivot table\nthe source of the pivot table has no column Price\nthe pivot table needs the cell B3, which is not empty\n3 7\n");
    expect(theirs.stdout).toBe("3 7\n");
    expect([ours.stderr, theirs.stderr]).toEqual(["", WARNING]);
    // These are the texts that Excel shows when it has computed the tables again.
    expect(await cells(native, "Simple", "A3:B7")).toEqual(["Region|Sum of Amount", "North|25.25", "South|23", "(blank)|100", "Grand Total|148.25"]);
    expect(await cells(native, "Simple", "F3:I7")).toEqual(["Product|Average of Amount|Largest|Count of Note", "<Pot>|100|6|", "Cup|6.625|4|", "Tea|11.666666666666666|5|1", "Grand Total|24.708333333333332|6|1"]);
    expect(await cells(native, "Crossed", "A1:D13")).toEqual(["Paid|(All)||", "|||", "Sum of Amount|Year||", "Region / Product|2025|2026|Grand Total", "North|20|5.25|25.25", "Cup||5.25|5.25", "Tea|20||20",
      "South|8|15|23", "Cup|8||8", "Tea||15|15", "(blank)||100|100", "<Pot>||100|100", "Grand Total|28|120.25|148.25"]);
    expect(await cells(native, "Crossed", "H1:N6")).toEqual(["|Year|||||", "|2025||2026||Total Sum of Amount|Total Count of Amount", "Day|Sum of Amount|Count of Amount|Sum of Amount|Count of Amount||",
      "2026-01-05T00:00:00.000Z|||115.75|3|115.75|3", "2026-02-03T12:00:00.000Z|28|2|4.5|1|32.5|3", "Grand Total|28|2|120.25|4|148.25|6"]);
    expect(await cells(native, "Crossed", "A20:I25")).toEqual(["StdDev of Count|Year / Region|||||||", "|2025||2025 Total|2026|||2026 Total|Grand Total", "Product|North|South||North|South|(blank)||",
      "<Pot>||||||#DIV/0!|#DIV/0!|#DIV/0!", "Cup||#DIV/0!|#DIV/0!|#DIV/0!|||#DIV/0!|0.7071067811865476", "Tea|#DIV/0!||#DIV/0!||2.8284271247461903||2.8284271247461903|2.0816659994661326"]);
    expect(await cells(native, "Crossed", "A33:G36")).toEqual(["Paid|Sum of Count|Min of Amount|Sum of Count|Min of Amount||", "false||||||", "true|2|20|4|8|6|8", "Grand Total|2|20|4|8|6|8"]);

    const files = await documents(native);
    expect(files.get("xl/workbook.xml")).toMatch(/<calcPr [^>]*\/><pivotCaches><pivotCache cacheId="1" r:id="rId4"\/>/);
    expect(files.get("xl/pivotCache/pivotCacheDefinition1.xml")).toContain('<worksheetSource ref="A1:H7" sheet="Sales &amp; co"/>');
    expect(files.get("xl/pivotCache/pivotCacheDefinition1.xml")).toContain('<sharedItems containsBlank="1" count="3"><s v="North"/><s v="South"/><m/></sharedItems>');
    const table = files.get("xl/pivotTables/pivotTable5.xml")!;
    expect(table).toContain('<location ref="A20:I26" firstHeaderRow="1" firstDataRow="3" firstDataCol="1"/>');
    expect(table).toContain('<colItems count="8"><i><x/><x/></i><i r="1"><x v="1"/></i><i t="default"><x/></i><i><x v="1"/><x/></i><i r="1"><x v="1"/></i><i r="1"><x v="2"/></i><i t="default"><x v="1"/></i><i t="grand"><x/></i></colItems>');
    expect(files.get("xl/pivotTables/pivotTable3.xml")).toContain('rowPageCount="1" colPageCount="1"/>');
  }, 120000);

  it("keeps the pivot table of a file made by Excel", async () => {
    const made = join(root, "tests/fixtures/excelPivots/made-by-excel.xlsx"), kept = join(dir, "kept.xlsx");
    start("keep", true, kept, made);
    const files = await documents(kept), table = files.get("xl/pivotTables/pivotTable1.xml")!, cache = files.get("xl/pivotCache/pivotCacheDefinition1.xml")!;
    expect(table).toContain('name="Sales by region"');
    expect(table).toContain(' cacheId="1"');
    expect(table).not.toContain("chartFormats");
    // Its number format is still that of the workbook.
    const format = /<dataField [^>]*numFmtId="(\d+)"/.exec(table)![1];
    expect(files.get("xl/styles.xml")).toContain(`<numFmt numFmtId="${format}" formatCode="#,##0.000\\ &quot;kg&quot;"/>`);
    expect(cache).toContain(' refreshOnLoad="1"');
    expect(cache).not.toContain("r:id=");
    expect(files.get("xl/charts/chart1.xml")).not.toContain("pivotSource");
    expect(await cells(kept, "Pivot", "A3:D7")).toEqual(await cells(made, "Pivot", "A3:D7"));
    // A table that a program made is read in the same way.
    const own = join(dir, "own.xlsx"), again = join(dir, "again.xlsx");
    start("pivots", true, own);
    start("keep", true, again, own);
    const [first, second] = [await documents(own), await documents(again)], order = (xml: string) => xml.replace(/ (cacheId|saveData|refreshOnLoad|numFmtId)="\d+"/g, "");
    for (let n = 1; n <= 6; n++) for (const name of [`xl/pivotTables/pivotTable${n}.xml`, `xl/pivotCache/pivotCacheDefinition${n}.xml`]) expect(order(second.get(name)!)).toBe(order(first.get(name)!));
  }, 120000);

  it("runs the example", async () => {
    const ours = start("example", true), theirs = start("example", false);
    expect(ours.stdout).toBe("2 sheets, 6 rows\n");
    expect(theirs.stdout).toBe(ours.stdout);
    expect(await cells(join(dir, "example-native/pivot.xlsx"), "Summary", "A3:D11")).toEqual(["Total amount|Year||", "Region / Product|2025|2026|Grand Total", "North|120.5|80|200.5", "Coffee||80|80", "Tea|120.5||120.5",
      "South|99|200.25|299.25", "Coffee||60|60", "Tea|99|140.25|239.25", "Grand Total|219.5|280.25|499.75"]);
  }, 120000);
});
