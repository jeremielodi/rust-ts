import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { writeCargoProject } from "../src/cargo.js";
import { compileProject } from "../src/compiler.js";
import { compileError, hasRustc, rust } from "./helpers.js";

const source = readFileSync("examples/mappedFiles.ts", "utf8");

it("borrows the descriptor and maps directly without copying", () => {
  const code = rust(source);
  expect(code).toContain("AsRawHandle");
  expect(code).toContain("AsRawFd");
  expect(code).toContain("memmap2::Mmap::map");
  expect(code).not.toMatch(/read_to_end|to_vec|clone\(/);
  expect(compileProject('using f = openReadOnly("a"); console.log(f.size());').features.has("mmap")).toBe(false);
});

it.each([
  ['using f = openReadOnly("a"); const m = f.mapReadOnly();', /unsafe/],
  ['const fd = openReadOnly("a").descriptor();', /named file/],
  ['using f = openReadOnly(1);', /openReadOnly/],
  ['using f = openReadOnly("a"); drop(f); console.log(f.size());', /after drop/],
  [source.replace("byteAt(0)", "byteAt(0.5)"), /integer/],
  [source.replace("byteAt(0)", "byteAt()"), /arguments/],
  [source.replace("byteAt(0)", "write(1)"), /MappedBytes/],
] as const)("rejects invalid file access %s", (code, error) => expect(compileError(code).message).toMatch(error));

it.skipIf(!hasRustc())("reads a binary file and an empty mapping without warnings", () => {
  const cwd = mkdtempSync(join(tmpdir(), "rust-ts-map-"));
  try {
    const p = compileProject(source + `
      function printThird(input: ReadOnlyFile): void {
        // SAFETY: The private fixture remains unchanged until the mapping drops.
        unsafe(() => {
          using bytes = input.mapReadOnly();
          console.log(bytes.byteAt(2));
        });
      }
      using binary = openReadOnly("examples/cInterop.h");
      printThird(binary);
      using empty = openReadOnly("empty");
      // SAFETY: The test owns this empty file until the child exits.
      unsafe(() => {
        using mapped = empty.mapReadOnly();
        console.log(mapped.byteLength());
      });`);
    writeCargoProject(cwd, p.rust, p.features, p.runtime);
    mkdirSync(join(cwd, "examples"));
    writeFileSync(join(cwd, "examples/cInterop.h"), Buffer.from([255, 0, 128]));
    writeFileSync(join(cwd, "empty"), "");
    const out = execFileSync("cargo", ["run", "--quiet"], {
      cwd, encoding: "utf8", timeout: 90000, env: { ...process.env, RUSTFLAGS: "-Dwarnings" },
    });
    expect(out.trim().split(/\r?\n/)).toEqual([expect.stringMatching(/^\d+ 3$/), "3 255", "128", "0"]);
    writeFileSync(join(cwd, "examples/cInterop.h"), Buffer.from([1]));
    const short = spawnSync("cargo", ["run", "--quiet"], {
      cwd, encoding: "utf8", timeout: 30000, env: { ...process.env, RUSTFLAGS: "-Dwarnings" },
    });
    expect(short.status).not.toBe(0);
    expect(short.stderr).toMatch(/index out of bounds/);
    writeFileSync(join(cwd, "examples/cInterop.h"), Buffer.from([255, 0, 128]));
    if (process.env.RUST_TS_MIRI_MMAP === "1") {
      // Miri needs host file access to open these two temporary fixtures.
      execFileSync("cargo", ["+nightly", "miri", "run"], {
        cwd, timeout: 60000, env: { ...process.env, MIRIFLAGS: "-Zmiri-disable-isolation" },
      });
    }
    if (process.env.RUST_TS_MIRI === "1") {
      // Windows Miri does not implement CreateFileMappingW. Check the descriptor independently.
      const descriptor = compileProject('using f = openReadOnly("examples/cInterop.h"); console.log(f.descriptor(), f.size()); drop(f);');
      writeCargoProject(cwd, descriptor.rust, descriptor.features, descriptor.runtime);
      const result = execFileSync("cargo", ["+nightly", "miri", "run"], {
        cwd, encoding: "utf8", timeout: 60000, env: { ...process.env, MIRIFLAGS: "-Zmiri-disable-isolation" },
      });
      expect(result.trim()).toMatch(/^\d+ 3$/);
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 100000);
