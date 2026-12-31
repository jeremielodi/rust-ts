// Buffer in base64, base64url and latin1, and Buffer.concat (src/codegen/base64.ts), compared with Node.js.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);

describe("encodings of Buffer: the generated code", () => {
  it("loads only the helpers that the program uses", () => {
    const code = rust('console.log(Buffer.from("a").toString("base64"));');
    expect(code).toContain("rust_ts_base64(");
    expect(code).not.toContain("rust_ts_from_base64");
    expect(rust('console.log(Buffer.from("a").toString("latin1"));')).not.toContain("rust_ts");
  });

  it.each([
    ['Buffer.from("a", "utf16le");', "expected a literal utf8, hex, base64, base64url or latin1 encoding"],
    ['const e = "base64"; Buffer.from("a", e);', "expected a literal"],
    ['Buffer.concat("a");', "Buffer.concat expects a list of Buffers"],
    ["Buffer.concat([[1, 2]]);", "Buffer.concat expects a list of Buffers"],
    ["Buffer.concat();", "Buffer.concat expects a list of Buffers"],
  ])("refuses %s", (code, message) => {
    expect(() => compile(code + "\nconsole.log(1);")).toThrow(message);
  });
});

const RANDOM = String.raw`const alphabet = "AZaz09+/-_= é\n*";
class Random { seed: int = 7; next(n: int): int { this.seed = (this.seed * 75 + 74) % 65537; return this.seed % n; } }
let r = new Random();
for (let i = 0; i < 3000; i++) {
  let text = "";
  const size = r.next(14);
  for (let j = 0; j < size; j++) text += alphabet.charAt(r.next(r.next(3) === 0 ? 15 : 10));
  console.log(Buffer.from(text, "base64").toString("hex"), Buffer.from(text, "base64url").length);
  const b = Buffer.from([r.next(256), r.next(256), r.next(256), r.next(256)].slice(0, r.next(5)));
  console.log(b.toString("base64"), b.toString("base64url"), Buffer.from(b.toString("latin1"), "latin1").toString("hex"), Buffer.from(b.toString("base64"), "base64").toString("hex"));
}
function basic(user: string, password: string): string { return "Basic " + Buffer.from(user + ":" + password).toString("base64"); }
console.log(basic("ann", "é🌍"));
console.log(Buffer.from("é🌍ÿ", "latin1").toString("hex"), Buffer.from("abc", "binary").toString("binary"));
const head = Buffer.from("id;"), tail = Buffer.from("name");
const parts = [head, tail];
console.log(Buffer.concat(parts).toString(), Buffer.concat([tail, head]).toString(), parts.length, head.length);
const [user, pass] = Buffer.from("YW5uOnNlY3JldA==", "base64").toString().split(":");
console.log(user, pass);
`;

describe.skipIf(!hasRustc())("encodings of Buffer: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-base64-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  it.each([["example", ""], ["random", RANDOM]])("%s", async (name, source) => {
    const file = name === "example" ? "examples/base64.ts" : join(dir, name + ".ts");
    if (source) writeFileSync(file, source);
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file], { maxBuffer: 1 << 26 });
    const native = compileAndRun(source || readFileSync(file, "utf8"));
    expect(native).toMatchObject({ code: 0, warnings: "" });
    expect(native.stdout.replace(/\r\n/g, "\n").split("\n")).toEqual(node.stdout.split("\n"));
  }, 300_000);
});
