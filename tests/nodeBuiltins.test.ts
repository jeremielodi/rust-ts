import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { compileProject } from "../src/compiler.js";
import { writeCargoProject } from "../src/cargo.js";
import { compileAndRun, hasRustc, runRust } from "./helpers.js";

const example = resolve("examples/cli/builtins.ts");
const native = it.skipIf(!hasRustc());

native("matches Node OS information and SHA-2 output, including aliases and binary inputs", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-builtins-"));
  try {
    const src = join(dir, "main.ts");
    const exe = join(dir, process.platform === "win32" ? "app.exe" : "app");
    writeFileSync(src, readFileSync(example, "utf8") + `
import * as crypto from "crypto";
import { Buffer } from "node:buffer";
const bytes = Buffer.from("0001feff", "hex");
const hasher = crypto.createHash("sha384");
const alias = hasher.update(bytes);
hasher.update("test", "utf8");
console.log(alias.digest("base64url"));
try { hasher.digest("hex"); } catch (e) { console.log((e as Error).message); }
console.log(createHash("sha224").digest().toString("hex"));
`);
    const build = spawnSync(process.execPath, ["--import", "tsx", "src/index.ts", "build", src, "--dev", "-o", exe], { timeout: 600000, encoding: "utf8" });
    expect(build.status, build.stderr).toBe(0);
    expect(build.stderr).not.toContain("warning:");
    const run = (cmd: string, args: string[]) => execFileSync(cmd, args, { encoding: "utf8", cwd: dir }).replaceAll("\r\n", "\n");
    expect(run(exe, [])).toBe(run(process.execPath, [src]));
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
}, 600000);

native("uses each source module's own directory and respects a shadowed __dirname", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-dirs-"));
  try {
    const sub = join(dir, "sub folder");
    mkdirSync(sub);
    writeFileSync(join(sub, "child.ts"), 'export function here(): string { return import.meta.dirname; }');
    const file = join(dir, "main.ts");
    const source = `import { here } from "./sub folder/child";
      function shadow(__dirname: string): string { return __dirname; }
      console.log(__dirname, import.meta.dirname, here(), shadow("local"));`;
    writeFileSync(file, source);
    const p = compileProject(source, file);
    expect(runRust(p.rust).stdout.trim()).toBe([dir, dir, sub, "local"].join(" "));
    expect(compileAndRun("console.log(__dirname);", "debug", file).stdout.trim()).toBe(dir);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

native("supports named and namespace OS imports without Cargo", () => {
  const source = `import { platform as system, EOL } from "os";
    import * as info from "node:os";
    console.log(system(), info.arch(), EOL.length, info.availableParallelism() > 0);`;
  const p = compileProject(source);
  expect(p.features.size).toBe(0);
  expect(runRust(p.rust).stdout.trim()).toBe([process.platform, process.arch, process.platform === "win32" ? 2 : 1, true].join(" "));
});

it("selects encoding dependencies and updates managed manifests", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-hash-"));
  try {
    for (const encoding of ["hex", "base64", ""]) {
      const p = compileProject('import crypto from "node:crypto"; const h = crypto.createHash("sha256"); console.log(h.digest(' +
        (encoding ? JSON.stringify(encoding) : "") + ').length);');
      const toml = readFileSync(writeCargoProject(dir, p.rust, p.features, p.runtime), "utf8");
      expect(toml).toContain('sha2 = "0.10"');
      expect(toml.includes("hex = ")).toBe(encoding === "hex");
      expect(toml.includes("base64 = ")).toBe(encoding === "base64");
    }
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

it.each([
  ['import { networkInterfaces } from "os"; networkInterfaces();', /unsupported/],
  ['import os from "node:os"; os.arch(2);', /no arguments/],
  ['import os from "node:os"; os.EOL();', /constant/],
  ['import { createHash } from "crypto"; createHash("unknown");', /algorithm/],
  ['import { createHash } from "crypto"; createHash("sha256").update(42);', /UTF-8/],
  ['import { createHash } from "crypto"; createHash("sha256").digest("binary");', /base64/],
] as const)("rejects unsupported built-ins: %s", (source, diagnostic) => {
  expect(() => compileProject(source)).toThrow(diagnostic);
});
