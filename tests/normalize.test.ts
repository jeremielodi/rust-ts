// text.normalize(form) (src/codegen/normalize.ts), compared with Node.js.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileError, hasRustc, rust } from "./helpers.js";

const root = join(import.meta.dirname, "..");

describe("normalize", () => {
  it("calls one function for each form, and generates only these", () => {
    const code = rust('const n = "é";\nconsole.log(n.normalize(), n.normalize(undefined), n.normalize("NFKD"));');
    expect(code).toContain("crate::rust_ts_normalize_nfc(&n), crate::rust_ts_normalize_nfc(&n), crate::rust_ts_normalize_nfkd(&n)");
    expect(code).not.toContain("rust_ts_normalize_nfd");
  });

  it.each([
    ["an unknown form", 'console.log("a".normalize("nfd"));', "The normalization form should be one of NFC, NFD, NFKC, NFKD."],
    ["a form in a variable", 'let f = "NFD";\nconsole.log("a".normalize(f));', "normalize takes the name of a form"],
  ])("refuses %s", (_, source, message) => {
    expect(compileError(source).message).toBe(message);
  });

  it.skipIf(!hasRustc())("gives the texts of Node.js", () => {
    const dir = mkdtempSync(join(tmpdir(), "rust-ts-normalize-"));
    try {
      const file = join(dir, "main.ts");
      writeFileSync(file, `const names: string[] = ["Élodie", "Zoë", "plain", "ﬁn", "\\u212b", "한글", "", "e\\u0301", "x²", "\\u1e9b\\u0323", "👩‍👩‍👧", "a\\u0323\\u0301"];
const marks = (s: string): string => s.normalize("NFD").replace(/\\p{Diacritic}/gu, "").toLowerCase();
for (const n of names) {
  console.log(n.normalize("NFD").replace(/[\\u0300-\\u036f]/g, ""), marks(n), n.normalize(), n.normalize("NFD"), n.normalize("NFKC"), n.normalize("NFKD"));
  console.log(n.normalize().length, n.normalize("NFD").length, n.normalize("NFKC").length, n.normalize("NFKD").length, n.normalize("NFD") === n);
}
console.log(names.map(n => n.normalize("NFD").length).join(), names[0].normalize("NFD").slice(0, 3), names[0]);
`);
      const tsx = new URL("../node_modules/tsx/dist/loader.mjs", import.meta.url).href;
      const native = spawnSync(process.execPath, ["--import", tsx, join(root, "src/index.ts"), "run", file], { encoding: "utf8", cwd: root });
      const node = spawnSync(process.execPath, ["--import", tsx, file], { encoding: "utf8", cwd: root });
      expect(native.status, native.stderr).toBe(0);
      expect(native.stdout.replaceAll("\r\n", "\n")).toBe(node.stdout);
      expect(native.stderr).not.toContain("warning");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
