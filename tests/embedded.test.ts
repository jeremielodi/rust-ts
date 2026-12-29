import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { compileProject } from "../src/compiler.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";
import { runMiri } from "./miri.js";

const file = "examples/embedded.ts";
const src = readFileSync(file, "utf8");
const volatile = `// SAFETY: local aligned storage remains live and exclusively accessed through the pointer.
unsafe(() => {
  let words: u32[] = [0];
  const ptr = mutPtrOf(words);
  const reg = new Volatile<u32>(ptr);
  reg.write(42);
  console.log(reg.read());
});`;

it("generates a freestanding entry, panic hook and interrupt symbol", () => {
  const code = compileProject(src).rust;
  expect(code).toMatch(/^#!\[no_std\]\n#!\[no_main\]/);
  expect(code).toContain("fn _start() -> !");
  expect(code).toContain("#[panic_handler]");
  expect(code).toContain("on_panic();");
  expect(code).toContain('export_name = "TimerIRQ"');
  expect(code).toContain("core::ptr::read_volatile");
  expect(code).not.toContain("extern crate alloc");
  expect(code).not.toContain("fn main()");
});

it("emits a provenance-free MMIO pointer for a literal address without executing it", () => {
  expect(rust(volatile.replace("(ptr)", "(0x40000000)"))).toContain("without_provenance_mut::<u32>(1073741824usize)");
});

it.skipIf(!hasRustc())("accesses volatile storage using an allocated pointer", () => {
  expect(compileAndRun(volatile)).toMatchObject({ code: 0, stdout: "42\n", warnings: "" });
  if (process.env.RUST_TS_MIRI === "1") runMiri(rust(volatile) + "\n#[test] fn access() { main(); }");
}, 60000);

it.each([
  ["/** @noStd */ function f(): void {}", /@entry/],
  ["/** @entry */ function f(): void {}", /@noStd/],
  [src.replace("boot()", "boot(x: int)"), /zero-argument/],
  [src.replace("@interrupt", "@entry"), /duplicate/],
  [src.replace("boot(): void {", "boot(): void { console.log(42);"), /host services/],
  ["const reg = new Volatile<u32>(4);", /unsafe/],
  [volatile.replace("(ptr)", "(3)"), /aligned/],
  [volatile.replace("Volatile<u32>", "Volatile<string>"), /fixed-width/],
  [volatile.replace("reg.read()", "reg.read(2)"), /argument count/],
] as const)("rejects %s", (code, error) => expect(() => compileProject(code)).toThrow(error));

it.runIf(process.env.RUST_TS_EMBEDDED === "1")("builds ARM and RISC-V ELF files directly and with Cargo", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-cross-"));
  const cli = (...args: string[]) => execFileSync(process.execPath, ["--import", "tsx", "src/index.ts", ...args]);
  try {
    const project = join(dir, "app");
    cli("cargo", file, "-o", project);
    for (const [target, machine] of [["thumbv7em-none-eabi", 40], ["riscv32imac-unknown-none-elf", 243]] as const) {
      const output = join(dir, target + ".elf");
      cli("build", file, "--target", target, "-o", output);
      execFileSync("cargo", ["build", "--offline", "--release", "--target", target], {
        cwd: project, env: { ...process.env, CARGO_TARGET_DIR: dir, RUSTFLAGS: "-Dwarnings" },
      });
      for (const path of [output, join(dir, target, "release", "rust_ts_app")]) {
        const bytes = readFileSync(path);
        expect(bytes.readUInt32BE(0)).toBe(0x7f454c46);
        expect(bytes.readUInt16LE(18)).toBe(machine);
        expect(bytes.readUInt32LE(24)).not.toBe(0);
        // ELF32 little-endian. Look for defined global functions in the symbol table.
        const section = (i: number) => bytes.readUInt32LE(32) + i * bytes.readUInt16LE(46);
        const symbols = new Map<string, number>();
        for (let i = 0; i < bytes.readUInt16LE(48); i++) {
          const sh = section(i);
          if (bytes.readUInt32LE(sh + 4) !== 2) continue;
          const names = bytes.readUInt32LE(section(bytes.readUInt32LE(sh + 24)) + 16);
          const start = bytes.readUInt32LE(sh + 16);
          for (let p = start; p < start + bytes.readUInt32LE(sh + 20); p += 16) {
            if (bytes[p + 12] !== 0x12 || !bytes.readUInt16LE(p + 14)) continue;
            const name = names + bytes.readUInt32LE(p);
            symbols.set(bytes.toString("ascii", name, bytes.indexOf(0, name)), bytes.readUInt32LE(p + 4));
          }
        }
        expect(symbols.get("_start")).toBe(bytes.readUInt32LE(24));
        expect(symbols.has("TimerIRQ")).toBe(true);
      }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 90000);
