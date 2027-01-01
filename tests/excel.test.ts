// Excel workbooks (src/codegen/excel.ts, excelRuntime.ts), compared with exceljs.
import { execFile, spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";
import { compare as differencesOf } from "./fixtures/excel/compare.mjs";

const root = join(import.meta.dirname, ".."), run = promisify(execFile);
const START = `import ExcelJS from "exceljs";
const book = new ExcelJS.Workbook();
const sheet = book.addWorksheet("A");
`;

describe("excel", () => {
  it("uses the handles of the runtime", () => {
    const code = rust(START + `sheet.getCell("A1").value = "a";
sheet.getCell(1, 2).font = { bold: true };
sheet.addRow(["x", 2, undefined]);`);
    expect(code).toContain("let book = crate::RustTsWorkbook::new();");
    expect(code).toContain('sheet.cell("A1").set_value("a");');
    expect(code).toContain('.set_font(serde_json::json!({ "bold": true }));');
    expect(rust('console.log("a.xlsx");')).not.toContain("RustTsWorkbook");
  });

  it.each([
    ["the value of a cell", 'const v = sheet.getCell("A1").value;', "`value` of a cell cannot be read yet"],
    ["the text of a cell", 'console.log(sheet.getCell("A1").text);', "`text` of a cell cannot be read yet"],
    ["a file to read", 'await book.xlsx.readFile("a.xlsx");', "book.xlsx.readFile is not supported yet"],
    ["an image", 'book.addImage({ buffer: Buffer.from("a"), extension: "png" });', "`addImage` of a workbook is not supported yet"],
    ["a table", 'sheet.addTable({ name: "T", ref: "A1", columns: [], rows: [] });', "`addTable` of a worksheet is not supported yet"],
    ["a note", 'sheet.getCell("A1").note = "hello";', "`note` of a cell cannot be written yet"],
    ["a file without await", "book.xlsx.writeBuffer();", "await book.xlsx.writeBuffer(...)"],
    ["an unknown option of a font", 'sheet.getCell("A1").font = { bolt: true };', "the option bolt of font is not supported"],
    ["an unknown option of a column", 'sheet.columns = [{ header: "a", widht: 3 }];', "the option widht of columns is not supported"],
    ["an object as a value", 'sheet.getCell("A1").value = { a: 1 };', "a cell holds a text, a number, a boolean or a date"],
    ["a list as a value", 'sheet.getCell("A1").value = [1, 2];', "a cell cannot hold `Vec<i32>`"],
    ["a bigint", 'sheet.getCell("A1").value = 10n;', "a cell holds no bigint"],
    ["a number as a row", "sheet.addRow(5);", "a row is an array or an object, not `i32`"],
    ["a range without end", 'sheet.mergeCells("A1:");', "`A1:` is not a range of cells"],
    ["a sheet to print", "console.log(sheet);", "a worksheet of exceljs cannot be printed"],
    ["a row that can be absent", "const row = sheet.lastRow; row.height = 3;", "a row can be undefined here"],
  ])("refuses %s", (_, source, message) => {
    expect(compileError(START + source).message).toBe(message);
  });
});

describe.skipIf(!hasRustc())("excel, native and Node.js", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-excel-"));
  const exe = (name: string) => join(dir, process.platform === "win32" ? `${name}.exe` : name);
  const loader = new URL("../node_modules/tsx/dist/loader.mjs", import.meta.url).href, prelude = new URL("../prelude/node.mjs", import.meta.url).href;
  const node = (name: string): string[] => ["--import", loader, "--import", prelude, name + ".ts"];
  const compare = async (native: string, other: string, least: number) => {
    const { count, differences } = await differencesOf(native, other);
    // A program that gives no dates to its workbook has those of its run.
    expect(differences.filter(d => !(!native.includes("wide-") && !native.includes("parts-") && /^\.(created|modified): /.test(d)))).toEqual([]);
    expect(count).toBeGreaterThan(least);
  };

  beforeAll(async () => {
    // The generated Rust is written beside the programs, and Node.js finds exceljs from their folder.
    const fixtures = join(root, "tests/fixtures/excel");
    for (const file of readdirSync(fixtures).filter(f => f.endsWith(".ts"))) copyFileSync(join(fixtures, file), join(dir, file));
    writeFileSync(join(dir, "package.json"), '{ "type": "module" }');
    copyFileSync(join(root, "examples/excelExport.ts"), join(dir, "example.ts"));
    symlinkSync(join(root, "node_modules"), join(dir, "node_modules"), "junction");
    const builds = await Promise.all(["wide", "parts", "small", "route", "example"].map(name =>
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, name + ".ts"), "--dev", "-o", exe(name)], { cwd: root })));
    for (const build of builds) expect(build.stderr).not.toMatch(/warning/);
  }, 900000);

  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  it.each([["wide", 600], ["parts", 400], ["small", 20], ["example", 300]])("%s writes the workbook of Node.js", async (name, least) => {
    const start = (command: string, args: string[], folder: string) => {
      const out = join(dir, `${name}-${folder}`);
      mkdirSync(out);
      const file = join(out, "sales.xlsx");
      const result = spawnSync(command, [...args, file], { cwd: dir, encoding: "utf8", env: { ...process.env, TMPDIR: out, TMP: out, TEMP: out } });
      expect(result.status, result.stderr).toBe(0);
      return { file, stdout: result.stdout };
    };
    const expected = start(process.execPath, node(name), "node"), native = start(exe(name), [], "native");
    expect(native.stdout).toBe(expected.stdout);
    expect(expected.stdout.trim()).not.toBe("");
    await compare(native.file, expected.file, least);
  }, 120000);

  it("sends a workbook from a route", async () => {
    const start = async (command: string, args: string[], name: string) => {
      const probe = createServer().listen(0, "127.0.0.1");
      await new Promise(done => probe.once("listening", done));
      const { port } = probe.address() as AddressInfo;
      await new Promise(done => probe.close(done));
      const server = spawn(command, args, { cwd: dir, env: { ...process.env, PORT: String(port) }, stdio: ["ignore", "pipe", "inherit"] });
      try {
        await new Promise((done, failed) => { server.stdout.once("data", done); server.once("exit", code => failed(new Error(`the server stopped: ${code}`))); });
        const sent = await fetch(`http://127.0.0.1:${port}/sales.xlsx`), file = join(dir, name);
        writeFileSync(file, Buffer.from(await sent.arrayBuffer()));
        const bad = await fetch(`http://127.0.0.1:${port}/bad`);
        return { file, answer: [sent.status, sent.headers.get("content-type"), sent.headers.get("content-disposition"), bad.status, await bad.text()] };
      } finally {
        server.kill();
      }
    };
    const expected = await start(process.execPath, node("route"), "node.xlsx"), native = await start(exe("route"), [], "native.xlsx");
    expect(native.answer).toEqual(expected.answer);
    expect(native.answer[3]).toBe(400);
    await compare(native.file, expected.file, 100);
  }, 120000);

  it("gives the fields that a constructor reads their first value, and a list with a double only doubles", () => {
    const { stdout, warnings } = compileAndRun(readFileSync(join(dir, "constructors.ts"), "utf8"));
    const expected = spawnSync(process.execPath, node("constructors"), { cwd: dir, encoding: "utf8" });
    expect(stdout).toBe(expected.stdout);
    expect(stdout.trim().split("\n")).toEqual(["1 5 2 a", "3 3", "-4 0.25 1.5,-2,1,2.5"]);
    expect(warnings).toBeFalsy();
  }, 120000);
});
