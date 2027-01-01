// Word files with the API of docx (src/codegen/word.ts, wordRuntime.ts, wordLayout.ts).
import { execFile, spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import * as docx from "docx";
import JSZip from "jszip";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CONSTANTS } from "../src/codegen/wordEnums.js";
import { CLASSES, SHAPES, TYPES } from "../src/codegen/wordShapes.js";
import { compileError, hasRustc, rust } from "./helpers.js";

const root = join(import.meta.dirname, ".."), run = promisify(execFile);
const IMPORT = 'import { AlignmentType, Document, HeadingLevel, Packer, Paragraph, Table, TableBorders, TextRun, convertInchesToTwip, type IParagraphOptions, type IRunOptions } from "docx";\n';
const main = (code: string) => { const text = rust(IMPORT + code); return text.slice(text.indexOf("fn main")); };

describe("docx", () => {
  it("writes the options as values, and the constants as what they are", () => {
    const code = main('const p = new Paragraph({ text: "a", heading: HeadingLevel.HEADING_1, spacing: { after: 200 } });\nconst t = new TextRun("b");');
    expect(code).toContain('crate::RustTsWord::new("Paragraph", [("text", "a".into()), ("heading", "Heading1".into()), ("spacing", [("after", 200.into())].into())])');
    expect(code).toContain('crate::RustTsWord::new("TextRun", "b")');
  });

  it("makes the file at once, and gives its errors to a try", () => {
    expect(main("const doc = new Document({ sections: [] });\nconst file = await Packer.toBuffer(doc);\nconsole.log(file.length);")).toContain("crate::rust_ts_word_file(&doc).unwrap_or_else(|error| error.uncaught())");
    expect(main("const doc = new Document({ sections: [] });\ntry { const file = await Packer.toBuffer(doc); console.log(file.length); } catch (e) { console.log((e as Error).message); }")).toMatch(/match crate::rust_ts_word_file\(&doc\) \{/);
  });

  it("takes spreads, conditions, lists and optional values", () => {
    const code = main('const big = 1 > 2;\nconst name: string | undefined = "x";\nconst look: IRunOptions = { bold: true };\nconst t = new TextRun({ text: name, ...look, ...(big && { size: 40 }), color: big ? "FF0000" : undefined });');
    expect(code).toContain('.spread(look).spread(if big { crate::RustTsWord::from([("size", 40.into())]) } else { crate::RustTsWord::Null })');
    expect(code).toContain('("text", crate::RustTsWord::from(name))');
    expect(code).toContain('if big { crate::RustTsWord::from("FF0000") } else { crate::RustTsWord::Null }');
  });

  it("gives its type to a variable that is only used as an option", () => {
    expect(main('const space = { after: 100 };\nconst p = new Paragraph({ text: "a", spacing: space });')).toContain('let space = crate::RustTsWord::from([("after", 100.into())]);');
  });

  it("keeps the comments of a document", () => {
    expect(main('const p = new Paragraph({\n  // The title\n  text: "a",\n});')).toContain('    // The title\n');
  });

  it("computes the lengths that are written in the program", () => {
    expect(main("const a = convertInchesToTwip(0.5);\nconst b = convertInchesToTwip(a);")).toMatch(/let a = 720;\n\s+let b = crate::rust_ts_word_twips\(a as f64\);/);
  });

  it.each([
    ["an unknown option", 'new Paragraph({ txt: "a" });', "the option txt of Paragraph is not supported"],
    ["an unknown option inside", 'new Paragraph({ text: "a", spacing: { afterwards: 1 } });', "the option afterwards of Paragraph.spacing is not supported"],
    ["an option of another type", 'new Paragraph({ text: "a", spacing: { after: "x" } });', "Paragraph.spacing.after takes a number, not `String`"],
    ["an option with a type", 'const o: IRunOptions = { bold: "yes" };', "IRunOptions.bold takes a boolean, not `String`"],
    ["a date", "new TextRun({ text: new Date() });", "TextRun.text takes a text, not `Date`"],
    ["an object in the wrong place", "new TextRun({ children: [new Table({ rows: [] })] });", /^TextRun.children takes a text or new Tab .*, not new Table$/],
    ["an unknown constant", 'new Paragraph({ text: "a", alignment: AlignmentType.MIDDLE });', "AlignmentType.MIDDLE is not supported"],
    ["a file that is not awaited", "const doc = new Document({ sections: [] });\nPacker.toBuffer(doc);\nconsole.log(1);", "Packer.toBuffer must be awaited"],
    ["another method of Packer", "const file = await Packer.toBlob(new Document({ sections: [] }));", "Packer.toBlob is not supported"],
    ["a paragraph that is printed", 'const p = new Paragraph("a");\nconsole.log(p);', "an object of docx cannot be printed"],
    ["a paragraph that is read", 'const p = new Paragraph("a");\nconsole.log(p.text);', "`text` of an object of docx cannot be read"],
    ["a paragraph that is changed", 'const p = new Paragraph("a");\np.addChildElement(new TextRun("b"));', "`addChildElement` of an object of docx is not supported"],
  ])("refuses %s", (_, body, message) => {
    const error = compileError(IMPORT + body).message;
    if (typeof message === "string") expect(error).toBe(message);
    else expect(error).toMatch(message);
  });

  it("refuses what it does not know of the package", () => {
    expect(compileError('import { Comment } from "docx";').message).toBe("Comment of docx is not supported yet");
  });

  it("takes a union of the objects of docx, and no other", () => {
    expect(rust('import { Paragraph, Table } from "docx";\ntype Block = Paragraph | Table;\nlet blocks: Block[] = [];\nblocks.push(new Paragraph("a"));\nlet more: (Paragraph | Table)[] = [];\nmore.push(new Paragraph("b"));')).toContain("let mut blocks: Vec<crate::RustTsWord> = vec![];");
    expect(compileError("interface A { x: int }\ninterface B { y: int }\nlet list: (A | B)[] = [];").message).toBe("a union type must be declared with a name");
  });

  it("has the constants and the classes of docx, and the groups that its tables name", () => {
    const own = docx as unknown as Record<string, Record<string, unknown>>;
    for (const [name, values] of Object.entries(CONSTANTS)) for (const [key, value] of Object.entries(values)) expect(own[name]?.[key], `${name}.${key}`).toBe(value);
    for (const name of Object.keys(CLASSES)) expect(typeof own[name], name).toBe("function");
    const kinds = [...Object.values(SHAPES).flatMap(s => s.split(" ").map(f => f.slice(f.indexOf(":") + 1))), ...Object.values(CLASSES).flat(), ...Object.values(TYPES)].flatMap(k => k.split(/[|[\]]+/)).filter(Boolean);
    for (const kind of new Set(kinds)) expect(["bool", "number", "text", "bytes"].includes(kind) || Object.hasOwn(kind.startsWith("+") ? CLASSES : SHAPES, kind.replace("+", "")), kind).toBe(true);
  });
});

describe.skipIf(!hasRustc())("Word files, native and Node.js", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-word-"));
  const exe = (name: string) => join(dir, process.platform === "win32" ? `${name}.exe` : name);
  const loader = new URL("../node_modules/tsx/dist/loader.mjs", import.meta.url).href, prelude = new URL("../prelude/node.mjs", import.meta.url).href;
  const FIXTURES = ["text", "layout", "notes", "service", "then", "server"], NAMES = [...FIXTURES, "example"];

  beforeAll(async () => {
    for (const name of FIXTURES) copyFileSync(join(root, "tests/fixtures/word", name + ".ts"), join(dir, name + ".ts"));
    copyFileSync(join(root, "examples/salesReport.ts"), join(dir, "example.ts"));
    writeFileSync(join(dir, "package.json"), '{ "type": "module" }');
    // rust-ts calls main, Node.js does not.
    for (const name of NAMES) {
      const text = readFileSync(join(dir, name + ".ts"), "utf8");
      writeFileSync(join(dir, `${name}-node.ts`), text + (/function main\(/.test(text) ? "\nawait main();\n" : ""));
    }
    symlinkSync(join(root, "node_modules"), join(dir, "node_modules"), "junction");
    const builds = await Promise.all(NAMES.map(name => run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, name + ".ts"), "--dev", "-o", exe(name)], { cwd: root })));
    for (const build of builds) expect(build.stderr).not.toMatch(/warning/);
  }, 900000);

  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  /** A folder of its own, which is also the temporary folder. */
  const start = (name: string, native: boolean) => {
    const out = join(dir, `${name}-${native ? "native" : "node"}`);
    mkdirSync(out, { recursive: true });
    const [file, args]: [string, string[]] = native ? [exe(name), []] : [process.execPath, ["--import", loader, "--import", prelude, join(dir, `${name}-node.ts`)]];
    const result = spawnSync(file, args, { cwd: out, encoding: "utf8", timeout: 120000, env: { ...process.env, TMPDIR: out, TMP: out, TEMP: out } });
    expect(result.status, result.stderr).toBe(0);
    return { out: result.stdout.replaceAll("\r", ""), in: out };
  };

  /** The parts of a file. docx gives chance names to the links, and writes the date of the run. */
  async function parts(path: string): Promise<Record<string, string>> {
    const zip = await JSZip.loadAsync(readFileSync(path)), found: Record<string, string> = {};
    for (const file of Object.values(zip.files)) {
      if (file.dir) continue;
      if (!/\.(xml|rels)$/.test(file.name)) { found[file.name] = await file.async("base64"); continue; }
      const names = new Map<string, string>();
      found[file.name] = (await file.async("string")).replace(/>\s+</g, "><").trim().replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "DATE")
        .replace(/rId(?!\d+")[\w-]+/g, id => names.get(id) ?? names.set(id, `link${names.size + 1}`).get(id)!);
    }
    return found;
  }

  it.each([["text", "text.docx", 17], ["layout", "layout.docx", 28], ["notes", "notes.docx", 22], ["then", "then.docx", 17], ["example", "rust-ts-sales.docx", 19]])("writes the parts of docx: %s", async (name, file, count) => {
    const native = start(name, true), node = start(name, false);
    expect(native.out).toBe(node.out);
    const made = await parts(join(native.in, file)), expected = await parts(join(node.in, file));
    expect(Object.keys(made).sort()).toEqual(Object.keys(expected).sort());
    for (const part of Object.keys(expected)) expect(made[part], part).toBe(expected[part]);
    expect(Object.keys(made).length).toBeGreaterThanOrEqual(count);
  }, 300000);

  it("has the same errors, in a class and in functions", () => {
    const native = start("service", true);
    expect(native.out).toBe(start("service", false).out);
    expect(native.out).toContain("color Invalid hex value 'red'. Expected 6 digit hex value\n");
    expect(native.out).toContain("size Invalid value 'Infinity' specified. Must be an integer.\n");
  }, 300000);

  it("answers a route with a file", async () => {
    const port = await new Promise<number>(resolve => {
      const probe = createServer().listen(0, () => { const { port } = probe.address() as AddressInfo; probe.close(() => resolve(port)); });
    });
    const server = spawn(exe("server"), [], { cwd: root, env: { ...process.env, PORT: String(port) } });
    try {
      await new Promise<void>((resolve, reject) => {
        server.stdout.on("data", (text: Buffer) => { if (String(text).includes("ready")) resolve(); });
        server.on("exit", code => reject(new Error(`the server ended: ${code}`)));
      });
      const reply = await fetch(`http://127.0.0.1:${port}/report/sales`);
      expect(reply.headers.get("content-type")).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
      const zip = await JSZip.loadAsync(await reply.arrayBuffer());
      expect(await zip.file("word/document.xml")!.async("string")).toContain("<w:b/><w:bCs/></w:rPr><w:t xml:space=\"preserve\">sales</w:t>");
    } finally {
      server.removeAllListeners("exit");
      const ended = new Promise(resolve => server.on("exit", resolve));
      server.kill();
      await ended;
    }
  }, 120000);
});
