// The synchronous functions of node:fs (src/codegen/files.ts), compared with Node.js.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);
const using = (code: string) => `import fs from "fs";\n${code}\nconsole.log(1);\n`;

describe("node:fs: the generated code", () => {
  it.each([
    ['const s = fs.readFileSync("a", "utf8"); console.log(s);', "crate::rust_ts_fs_text("],
    ['const s = fs.readFileSync("a", { encoding: "utf-8" }); console.log(s);', "crate::rust_ts_fs_text("],
    ['const b = fs.readFileSync("a"); console.log(b.length);', "crate::rust_ts_fs_bytes("],
    ['if (fs.existsSync("a")) console.log(2);', '.exists()'],
    ['fs.mkdirSync("a");', ", false)"],
    ['fs.mkdirSync("a", { recursive: true });', ", true)"],
    ['fs.rmSync("a", { force: true });', ", false, true)"],
    ['fs.rmSync("a", { recursive: true });', ", true, false)"],
  ])("%s", (code, expected) => {
    expect(rust(using(code))).toContain(expected);
  });

  it("imports by name, by default and as a namespace", () => {
    for (const [imported, call] of [['{ existsSync as has }', "has"], ["files", "files.existsSync"], ["* as files", "files.existsSync"]])
      for (const source of ["fs", "node:fs"])
        expect(rust(`import ${imported} from "${source}";\nimport { join } from "node:path";\nconsole.log(${call}(join("a", "b")));`)).toContain(".exists()");
  });

  it("propagates the errors out of a function that a try calls", () => {
    const code = rust(using('function read(): string { return fs.readFileSync("a", "utf8"); }\ntry { console.log(read()); } catch (e) { console.log((e as Error).message); }'));
    expect(code).toContain("fn read() -> Result<String");
  });

  it.each([
    ['fs.readFileSync("a", "latin1");', 'readFileSync supports only the "utf8" encoding'],
    ['fs.readdirSync("a", { withFileTypes: true });', "wrong number of arguments for readdirSync"],
    ['fs.mkdirSync("a", { mode: 1 });', "the option `mode` of mkdirSync is not supported"],
    ['const r = true; fs.mkdirSync("a", { recursive: r });', "the option `recursive` is written true or false"],
    ['fs.writeFileSync("a", 12);', "writeFileSync writes a string or a Buffer, not `i32`"],
    ['fs.writeFileSync("a");', "wrong number of arguments for writeFileSync"],
    ["fs.readFileSync(12);", "mismatched types for the path of readFileSync"],
    ['fs.watch("a");', "unsupported fs function: watch"],
    ['console.log(fs.statSync("a").ino);', "unknown property `ino` of the result of statSync"],
    ['fs.statSync("a").isSocket();', "the result of statSync has no method `isSocket`"],
  ])("refuses %s", (code, message) => {
    expect(() => compile(using(code))).toThrow(message);
  });
});

// BASE is a new folder, one for each run.
const ALL = `import fs from "fs";
import { join } from "node:path";
import { statSync as info } from "node:fs";

function attempt(name: string, action: () => void): void {
  try {
    action();
    console.log(name, "ok");
  } catch (e) {
    console.log(name, (e as Error).message);
  }
}

function load(path: string): string {
  if (!fs.existsSync(path)) return "none";
  return fs.readFileSync(path, "utf8");
}

const root = join("BASE", "files");
fs.mkdirSync(join(root, "a", "b"), { recursive: true });
fs.mkdirSync(join(root, "a", "b"), { recursive: true });
const file = join(root, "note.txt");
fs.writeFileSync(file, "héllo\\n");
fs.appendFileSync(file, "world");
fs.writeFileSync(join(root, "Z.txt"), Buffer.from("abc"));
console.log(load(file), load(join("BASE", "nothing")));
const bytes = fs.readFileSync(file);
console.log(bytes.length, fs.readFileSync(file, { encoding: "utf8" }).length);
fs.copyFileSync(file, join(root, "copy.txt"));
fs.renameSync(join(root, "copy.txt"), join(root, "b.txt"));
for (const name of fs.readdirSync(root)) {
  const s = info(join(root, name));
  console.log(name, s.isFile(), s.isDirectory(), s.isFile() ? s.size : 0);
}
console.log(info(root).size, info(file).mtimeMs > 1.0e12);
attempt("read", () => { fs.readFileSync(join(root, "x"), "utf8"); });
attempt("read dir", () => { fs.readFileSync(root); });
attempt("write dir", () => { fs.writeFileSync(root, "x"); });
attempt("write below", () => { fs.writeFileSync(join(root, "q", "x"), "x"); });
attempt("append dir", () => { fs.appendFileSync(root, "x"); });
attempt("mkdir", () => { fs.mkdirSync(root); });
attempt("mkdir deep", () => { fs.mkdirSync(join(root, "q", "r")); });
attempt("mkdir over", () => { fs.mkdirSync(file, { recursive: true }); });
attempt("mkdir below", () => { fs.mkdirSync(join(file, "x"), { recursive: true }); });
attempt("mkdir below 2", () => { fs.mkdirSync(join(file, "x", "y"), { recursive: true }); });
attempt("mkdir empty", () => { fs.mkdirSync("", { recursive: true }); });
attempt("scandir", () => { fs.readdirSync(file); });
attempt("scandir missing", () => { fs.readdirSync(join("BASE", "nothing")); });
attempt("stat", () => { fs.statSync(join("BASE", "nothing")); });
attempt("unlink missing", () => { fs.unlinkSync(join("BASE", "nothing")); });
attempt("rm missing", () => { fs.rmSync(join("BASE", "nothing")); });
attempt("rm missing force", () => { fs.rmSync(join("BASE", "nothing"), { force: true }); });
attempt("copy", () => { fs.copyFileSync(join("BASE", "nothing"), join("BASE", "x")); });
attempt("copy dir", () => { fs.copyFileSync(root, join("BASE", "x")); });
attempt("rename", () => { fs.renameSync(join("BASE", "nothing"), join("BASE", "x")); });
attempt("empty", () => { fs.readFileSync("", "utf8"); });
fs.unlinkSync(join(root, "Z.txt"));
fs.rmSync(join(root, "b.txt"));
console.log(fs.existsSync(join(root, "Z.txt")), fs.existsSync(join(root, "b.txt")), fs.existsSync(file), fs.existsSync(""));
`;
const CODES = `import * as fs from "node:fs";
interface Failure extends Error { code?: string; }
function read(path: string): string {
  try {
    return fs.readFileSync(path, "utf8");
  } catch (err) {
    const e = err as Failure;
    if (e.code === "ENOENT") return "none";
    throw err;
  }
}
console.log(read("BASE/nothing"));
try { read("BASE"); } catch (e) { console.log((e as Error).message); }
`;
const UNCAUGHT = `import { readFileSync } from "node:fs";
console.log("before");
console.log(readFileSync("BASE/nothing", "utf8"));
`;

describe.skipIf(!hasRustc())("node:fs: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-file-system-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  const both = async (name: string, source: string) => {
    const at = (side: string) => {
      const base = join(dir, name, side).replace(/\\/g, "/");
      mkdirSync(base, { recursive: true });
      return source.replaceAll("BASE", base);
    };
    const file = join(dir, name + ".ts");
    writeFileSync(file, at("node"));
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file]).then(r => ({ ...r, code: 0 }), e => e as { stdout: string; stderr: string; code: number });
    const native = compileAndRun(at("rust"));
    const lines = (text: string) => text.replace(/\r/g, "").replaceAll(join(dir, name, "rust"), join(dir, name, "node")).split("\n");
    expect(native.warnings).toBe("");
    expect(native.code).toBe(node.code);
    expect(lines(native.stdout)).toEqual(lines(node.stdout));
    return native;
  };

  it.each([["all", ALL], ["codes", CODES]])("%s", async (name, source) => {
    expect((await both(name, source)).code).toBe(0);
  }, 300_000);

  it("the example, built with Cargo for its JSON", async () => {
    const file = "examples/fileSystem.ts";
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file]);
    const native = await run(process.execPath, ["--import", "tsx", "src/index.ts", "run", file]);
    expect(native.stdout.replace(/\r/g, "")).toBe(node.stdout.replace(/\r/g, ""));
    expect(native.stdout).toContain("settings.json: 30 bytes");
    expect(native.stderr).not.toContain("warning");
  }, 300_000);

  it("an error that nothing catches ends the program", async () => {
    const native = await both("uncaught", UNCAUGHT);
    expect(native.stderr).toContain("error: ENOENT: no such file or directory, open '");
    expect(native.code).toBe(1);
  }, 300_000);
});
