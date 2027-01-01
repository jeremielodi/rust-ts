// sheet.addChart, which rust-ts adds to the worksheets of exceljs (src/codegen/excelChartCalls.ts, excelCharts.ts).
import { execFile, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import JSZip from "jszip";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileError, hasRustc, rust } from "./helpers.js";
import { compare } from "./fixtures/excel/compare.mjs";

const root = join(import.meta.dirname, ".."), run = promisify(execFile);
const START = `import ExcelJS from "exceljs";
const book = new ExcelJS.Workbook();
const sheet = book.addWorksheet("A");
`;
const chart = (fields: string) => START + `sheet.addChart({ ${fields} });`;

describe("sheet.addChart", () => {
  it("calls the runtime", () => {
    const code = rust(chart('type: "column", categories: "A2:A4", series: [{ name: "2026", values: "B2:B4" }], range: "E2:L18"'));
    expect(code).toContain('sheet.add_chart(serde_json::json!({ "type": "column", "categories": "A2:A4", "series": [{ "name": "2026", "values": "B2:B4" }], "range": "E2:L18" }));');
  });

  it.each([
    ["a chart without place", 'type: "line", series: [{ values: "B2:B4" }]', "a chart has the field range"],
    ["an unknown type", 'type: "radar", series: [{ values: "B2:B4" }], range: "E2:L18"', "`radar` is not a type of chart"],
    ["a chart without series", 'type: "line", series: [], range: "E2:L18"', "a chart has at least one series"],
    ["two series in a pie", 'type: "pie", series: [{ values: "B2:B4" }, { values: "C2:C4" }], range: "E2:L18"', "a pie chart has one series"],
    ["a series without values", 'type: "line", series: [{ name: "a" }], range: "E2:L18"', "a series has its values"],
    ["values that are no cells", 'type: "line", series: [{ values: "price" }], range: "E2:L18"', "`price` is not a range of cells"],
    ["values in a block", 'type: "line", series: [{ values: "Data!$B$2:$C$4" }], range: "E2:L18"', "the cells of a series are in one column or in one row"],
    ["an unknown place of the legend", 'type: "line", series: [{ values: "B2:B4" }], legend: "above", range: "E2:L18"', "`above` is not a place of the legend"],
    ["an unknown option", 'type: "line", series: [{ values: "B2:B4" }], smooth: true, range: "E2:L18"', "the option smooth of addChart is not supported"],
  ])("refuses %s", (_, fields, message) => {
    expect(compileError(chart(fields)).message).toBe(message);
  });
});

describe.skipIf(!hasRustc())("the charts of a workbook, native and Node.js", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-excel-charts-"));
  const exe = (name: string) => join(dir, process.platform === "win32" ? `${name}.exe` : name);
  const loader = new URL("../node_modules/tsx/dist/loader.mjs", import.meta.url).href, prelude = new URL("../prelude/node.mjs", import.meta.url).href;
  const NAMES = ["charts", "example", "keep"], WARNING = "rust-ts: sheet.addChart: Node.js writes the workbook without its charts\n";

  beforeAll(async () => {
    copyFileSync(join(root, "tests/fixtures/excelCharts/charts.ts"), join(dir, "charts.ts"));
    copyFileSync(join(root, "tests/fixtures/excelParts/keep.ts"), join(dir, "keep.ts"));
    copyFileSync(join(root, "examples/excelCharts.ts"), join(dir, "example.ts"));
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
  const same = async (native: string, node: string, least: number): Promise<void> => {
    const { count, differences } = await compare(native, node);
    expect(differences.filter(d => !/^\.(created|modified):|pageSetup/.test(d))).toEqual([]);
    expect(count).toBeGreaterThan(least);
  };

  it("writes the charts, and the same cells as Node.js, which warns once", async () => {
    const native = join(dir, "native.xlsx"), node = join(dir, "node.xlsx");
    const ours = start("charts", true, native), theirs = start("charts", false, node);
    expect(ours.stdout).toBe("the cells of a series are in one column or in one row, not in C2:D4\nthe workbook has no worksheet Nowhere\n0 is out of bounds. Excel supports rows from 1 to 1048576\n2 4\n");
    expect(theirs.stdout).toBe("2 4\n");
    expect([ours.stderr, theirs.stderr]).toEqual(["", WARNING]);
    await same(native, node, 40);
    const files = await documents(native), charts = [1, 2, 3, 4, 5, 6, 7, 8].map(n => files.get(`xl/charts/chart${n}.xml`)!);
    expect(charts.map(xml => /<c:(\w+Chart)>/.exec(xml)![1])).toEqual(["barChart", "scatterChart", "barChart", "barChart", "lineChart", "areaChart", "pieChart", "doughnutChart"]);
    expect(files.get("[Content_Types].xml")!.match(/drawingml\.chart\+xml/g)).toHaveLength(8);
    expect(files.get("xl/drawings/drawing2.xml")).toContain('<xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>8</xdr:col>');
    const sales = charts[2]!;
    expect(sales).toContain("<a:t>Sales &amp; more</a:t>");
    expect(sales).toContain('<a:srgbClr val="2E75B6"/>');
    // Dates are numbers with their format, and the texts of the other charts are texts.
    expect(sales).toContain("<c:cat><c:numRef><c:f>'It''s data'!$A$2:$A$4</c:f><c:numCache><c:formatCode>mmm yyyy</c:formatCode><c:ptCount val=\"3\"/><c:pt idx=\"0\"><c:v>46023</c:v></c:pt>");
    expect(charts[3]).toContain('<c:strCache><c:ptCount val="3"/><c:pt idx="0"><c:v>A &amp; B</c:v></c:pt>');
    // The result of a formula.
    expect(charts[3]).toContain("<c:f>'It''s data'!$E$2:$E$4</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val=\"3\"/><c:pt idx=\"0\"><c:v>200.5</c:v></c:pt>");
    expect(charts[0]).toContain('<c:grouping val="percentStacked"/>');
  }, 120000);

  it("keeps the charts of a file made by Excel", async () => {
    const made = join(root, "tests/fixtures/excelCharts/made-by-excel.xlsx"), kept = join(dir, "kept.xlsx");
    start("keep", true, kept, made);
    const [before, after] = [await documents(made), await documents(kept)];
    for (const name of ["xl/charts/chart1.xml", "xl/charts/chart2.xml"]) expect(after.get(name)).toBe(before.get(name));
    const places = (files: Map<string, string>) => files.get("xl/drawings/drawing1.xml")!.match(/<xdr:(col|colOff|row|rowOff)>\d+|name="[^"]*"/g);
    expect(places(after)).toEqual(places(before));
    // A chart that a program made is read in the same way.
    const own = join(dir, "own.xlsx"), again = join(dir, "again.xlsx");
    start("charts", true, own);
    start("keep", true, again, own);
    const [first, second] = [await documents(own), await documents(again)];
    for (let n = 1; n <= 8; n++) expect(second.get(`xl/charts/chart${n}.xml`)).toBe(first.get(`xl/charts/chart${n}.xml`));
  }, 120000);

  it("runs the example", async () => {
    const ours = start("example", true), theirs = start("example", false);
    expect(ours.stdout).toBe("2 sheets, 5 rows\n");
    expect(theirs.stdout).toBe(ours.stdout);
    await same(join(dir, "example-native/report.xlsx"), join(dir, "example-node/report.xlsx"), 20);
  }, 120000);
});
