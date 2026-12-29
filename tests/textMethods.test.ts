import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileProject } from "../src/compiler.js";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());

/** The program built with its rust_ts/ folder, against Node.js. */
function same(source: string): void {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-text-"));
  try {
    const file = join(dir, "main.ts");
    writeFileSync(file, source);
    const cli = (...args: string[]) => spawnSync(process.execPath, ["--import", "tsx", ...args], { encoding: "utf8" });
    const run = cli("src/index.ts", "run", file);
    const node = cli("--import", "./prelude/node.mjs", file);
    expect(node.status, node.stderr).toBe(0);
    expect(run.stdout.replaceAll("\r\n", "\n"), run.stderr).toBe(node.stdout);
    expect(run.stderr).toBe("");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("string methods that build a text", () => {
  it("replace a text", () => {
    const code = rust(`
      const path = "a/b/c";
      console.log(path.replace("/", "."), path.replaceAll("/", "."));
    `);
    expect(code).toContain('path.replacen("/", ".", 1)');
    expect(code).toContain('path.replace("/", ".")');
  });

  it("read the $ patterns of a replacement", () => {
    const code = rust('function f(s: string, by: string): string { return s.replace("a", by) + s.replaceAll("a", "$&$&"); }');
    expect(code).toContain('crate::rust_ts_replace(s, "a", by)');
    expect(code).toContain('crate::rust_ts_replace_all(s, "a", "$&$&")');
  });

  it("pad, repeat and trim", () => {
    const code = rust(`function f(s: string, n: int): string {
      return s.padStart(5, "0") + s.padEnd(n) + s.repeat(2) + s.repeat(n) + s.trimStart() + s.trimEnd();
    }`);
    for (const part of ['crate::rust_ts_pad_start(s, 5, "0")', 'crate::rust_ts_pad_end(s, n as i64, " ")', "s.repeat(2)",
      's.repeat(<usize as std::convert::TryFrom<_>>::try_from(n).expect("Invalid count value"))', "s.trim_start().to_string()", "s.trim_end().to_string()"])
      expect(code).toContain(part);
  });

  it("only bring the support code they need", () => {
    const text = (source: string) => compileProject(source, "main.ts").runtime?.find(f => f.name === "text")?.code ?? "";
    expect(text('console.log("a".replace("a", "b"));')).toBe("");
    expect(text('console.log("a".padStart(3));')).toContain("pub fn rust_ts_pad_start");
    expect(text('console.log("a".padStart(3));')).not.toMatch(/pad_end|replace_matches/);
  });

  it.each([
    ["a function with too many parameters", 'console.log("a".replace("a", (a, b, c, d) => "b"));', "takes the match, its position and the text"],
    ["a number", 'console.log("a".replace("a", 1));', "expects two strings"],
    ["a missing replacement", 'console.log("a".replace("a"));', "takes the text to find and its replacement"],
    ["a length that is a text", 'console.log("a".padStart("3"));', "takes a length"],
    ["a number of times with decimals", 'console.log("a".repeat(1.5));', "takes a number of times"],
    ["an unknown method", 'console.log("a".shout());', "`string` has no method `shout`"],
  ])("refuses %s", (_, source, message) => {
    expect(compileError(source).message).toContain(message);
  });

  native("give the results of JavaScript", () => {
    same(`function swap(s: string, from: string, to: string): string { return s.replace(from, to) + "|" + s.replaceAll(from, to); }
for (const to of ["x", "[$&]", "$$", "<$\`>", "<$'>", "$1$", "$", ""]) console.log(swap("a/b/c/b", "b", to));
console.log(swap("abc", "", "-"), swap("aaa", "aa", "b"), swap("abc", "z", "$&"));
console.log("x".padStart(4) + "|", "é€".padEnd(5, "-"), "x".padStart(3, ""), "x".padEnd(4, "é"), "long".padStart(2, "0"), "x".padStart(-1));
const n = 3;
console.log("ab".repeat(n), "z".repeat(0) + "|", "  a b ".trimStart() + "|", "  a b ".trimEnd() + "|");
`);
  }, 60_000);

  native("run the example", () => {
    same(readFileSync("examples/textMethods.ts", "utf8"));
  }, 60_000);
});

describe("generated code without warnings", () => {
  native("for a local constant in capitals and a weak reference", () => {
    const run = compileAndRun(`function main(): void {
      const DAY_MS = 5;
      const a = new Rc("x");
      const w = a.downgrade();
      console.log(DAY_MS, w.upgrade() !== undefined);
    }`);
    expect(run.stdout).toBe("5 true\n");
    expect(run.warnings).toBe("");
  }, 60_000);
});
