// The notes, the images and the protection of a sheet of exceljs (src/codegen/excelPartCalls.ts, excelParts.ts).
import { execFile, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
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

describe("the parts of a sheet of exceljs", () => {
  it("calls the runtime", () => {
    const code = rust(START + `const logo = book.addImage({ filename: "logo.png", extension: "png" });
sheet.addImage(logo, "B2:C4");
sheet.addBackgroundImage(logo);
sheet.getCell("A1").note = "To check";
await sheet.protect("secret", { sort: true });
sheet.unprotect();`);
    expect(code).toContain('book.add_image("png", crate::rust_ts_fs_bytes("logo.png").unwrap_or_else(|error| error.uncaught()))');
    expect(code).toContain('sheet.add_image(logo, "B2:C4");');
    expect(code).toContain("sheet.add_background_image(logo);");
    expect(code).toContain('.set_note("To check");');
    expect(code).toContain('sheet.protect(Some("secret"), serde_json::json!({ "sort": true }));');
    expect(code).toContain("sheet.unprotect();");
  });

  it.each([
    ["an image without extension", 'book.addImage({ filename: "a.png" });', "an image has an extension"],
    ["another kind of image", 'book.addImage({ filename: "a.svg", extension: "svg" });', "an image is a png, a jpeg or a gif, not svg"],
    ["two sources", 'book.addImage({ filename: "a.png", base64: "", extension: "png" });', "an image comes from one of buffer, filename and base64"],
    ["a text as a buffer", 'book.addImage({ buffer: "abc", extension: "png" });', "the buffer of an image is a Buffer, not `String`"],
    ["a bad range", 'sheet.addImage(0, "B2:");', "`B2:` is not a range of cells"],
    ["a place without size", "sheet.addImage(0, { tl: { col: 1, row: 1 } });", "an image has its first corner, and its second one or its size"],
    ["a place without column", "sheet.addImage(0, { tl: { row: 1 }, ext: { width: 1, height: 1 } });", "tl has a column and a row, from 0"],
    ["an unknown option of a place", "sheet.addImage(0, { tl: { col: 1, row: 1 }, ext: { width: 1, height: 1 }, angle: 3 });", "the option angle of addImage is not supported"],
    ["the images of a sheet", "sheet.getImages();", "`getImages` of a worksheet is not supported yet"],
    ["a number as a note", 'sheet.getCell("A1").note = 3;', "a note is a text, not `i32`"],
    ["an unknown option of a note", 'sheet.getCell("A1").note = { texts: [], author: "me" };', "the option author of a note is not supported"],
    ["null for a cell without note", 'if (sheet.getCell("A1").note === null) console.log(1);', "a formula without result and a cell without note give undefined, not null"],
    ["a protection without await", 'sheet.protect("secret", {});', "await sheet.protect(...)"],
    ["an unknown right", 'await sheet.protect("secret", { paint: true });', "the option paint of protect is not supported"],
  ])("refuses %s", (_, source, message) => {
    expect(compileError(START + source).message).toBe(message);
  });

  it("does not add the parts to a program that only writes cells", () => {
    expect(rust(START + 'sheet.addRow(["a"]);')).not.toContain("note");
  });
});

describe.skipIf(!hasRustc())("the parts of a sheet, native and Node.js", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-excel-parts-"));
  const exe = (name: string) => join(dir, process.platform === "win32" ? `${name}.exe` : name);
  const loader = new URL("../node_modules/tsx/dist/loader.mjs", import.meta.url).href, prelude = new URL("../prelude/node.mjs", import.meta.url).href;
  const NAMES = ["write", "keep", "example"];

  beforeAll(async () => {
    for (const name of ["write", "keep"]) copyFileSync(join(root, `tests/fixtures/excelParts/${name}.ts`), join(dir, name + ".ts"));
    copyFileSync(join(root, "examples/excelParts.ts"), join(dir, "example.ts"));
    copyFileSync(join(root, "tests/fixtures/excel/made-by-excel.xlsx"), join(dir, "made-by-excel.xlsx"));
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

  /** Each image with its bytes: exceljs gives them numbers that change from one run to the next. */
  const images = async (file: string): Promise<unknown[]> => {
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(file);
    const hash = (id: string | number) => createHash("sha256").update(new Uint8Array(book.getImage(Number(id)).buffer as unknown as ArrayBuffer)).digest("hex");
    return book.worksheets.map(sheet => {
      const background = sheet.getBackgroundImageId();
      return { background: background === undefined ? undefined : hash(background), images: sheet.getImages().map(i => [hash(i.imageId), JSON.stringify((i as unknown as { model: { range: unknown } }).model.range)]) };
    });
  };
  const same = async (native: string, node: string, least: number): Promise<void> => {
    const { count, differences } = await compare(native, node);
    expect(differences.filter(d => !/^\.media\.|\.imageId:|^\.(created|modified):|\.sheetProtection\.(hashValue|saltValue):|pageSetup|\.x14Id:|\.conditionalFormattings\.4\.rules\.0\.style\.font\.italic:/.test(d))).toEqual([]);
    expect(count).toBeGreaterThan(least);
    expect(await images(native)).toEqual(await images(node));
  };

  it("writes the notes, the images and the protection of Node.js", async () => {
    const native = join(dir, "native.xlsx"), node = join(dir, "node.xlsx");
    const printed = start("write", true, native);
    // exceljs accepts an image that the workbook does not have, and reads the files when it writes the workbook.
    const other = (text: string) => text.split("\n").slice(0, 3);
    expect(printed.trim().split("\n").slice(3)).toEqual(["no image 7", "true"]);
    writeFileSync(join(dir, "write-node.ts"), readFileSync(join(dir, "write-node.ts"), "utf8").replace(/ {2}try \{[\s\S]*(?= {2}await book\.xlsx\.writeFile)/, ""));
    expect(other(printed)).toEqual(other(start("write", false, node)));
    await same(native, node, 300);

    // Each side reads the file that Node.js wrote.
    for (const [input, lines, least] of [[node, 3, 300], [join(dir, "made-by-excel.xlsx"), 0, 1500]] as const) {
      const a = join(dir, "kept-native.xlsx"), b = join(dir, "kept-node.xlsx"), text = start("keep", true, a, input);
      expect(text).toBe(start("keep", false, b, input));
      expect(text.trim().split("\n").filter(Boolean).length).toBeGreaterThanOrEqual(lines);
      await same(a, b, least);
    }
  }, 120000);

  it("makes the hash of a password as Excel", async () => {
    expect(start("example", true)).toBe(start("example", false));
    const native = join(dir, "example-native/order-form.xlsx");
    await same(native, join(dir, "example-node/order-form.xlsx"), 200);
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(native);
    const { saltValue, hashValue, spinCount } = (book.worksheets[0] as unknown as { sheetProtection: Record<string, string> }).sheetProtection as never as { saltValue: string; hashValue: string; spinCount: number };
    expect(spinCount).toBe(100_000);
    let key = createHash("sha512").update(Buffer.from(saltValue, "base64")).update(Buffer.from("secret", "utf16le")).digest();
    for (let i = 0; i < spinCount; i++) {
      const turn = Buffer.alloc(4);
      turn.writeUInt32LE(i);
      key = createHash("sha512").update(key).update(turn).digest();
    }
    expect(hashValue).toBe(key.toString("base64"));
  }, 120000);
});
