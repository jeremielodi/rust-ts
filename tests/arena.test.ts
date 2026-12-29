import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeCargoProject } from "../src/cargo.js";
import { expect, it } from "vitest";
import { allocationSites, bumpHeap } from "../src/allocations.js";
import { runMiri } from "./miri.js";
import { compileProject } from "../src/compiler.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const file = "examples/allocations.ts";
const source = readFileSync(file, "utf8");
const native = it.skipIf(!hasRustc());

native("reuses the arena and retains a static value across returns", () => {
  expect(compileAndRun(source, "debug")).toMatchObject({ code: 0, warnings: "", stdout: "7 9 1 0\n42\n" });
});

native("refuses to grow past the reserved size", () => {
  const r = compileAndRun("const a = new Arena<int>(1); a.alloc(2); a.alloc(3);");
  expect(r.code).not.toBe(0);
  expect(r.stderr).toContain("arena capacity exhausted");
});

native("supports the system allocator", () => {
  expect(compileAndRun('/** @globalAllocator("system") */ const a = new Arena<int>(2); console.log(a.len());'))
    .toMatchObject({ code: 0, warnings: "", stdout: "0\n" });
});

it.runIf(process.env.RUST_TS_MIRI === "1")("checks the counting allocator and arena without intentional leaks", () => {
  const code = rust('/** @globalAllocator("counting") */ const a = new Arena<int>(2); a.alloc(3); console.log(a.read(0));');
  const cwd = mkdtempSync(join(tmpdir(), "rust-ts-heap-"));
  try {
    writeCargoProject(cwd, code, new Set());
    const out = execFileSync("cargo", ["+nightly", "miri", "run"], { cwd, encoding: "utf8" });
    expect(out.trim()).toBe("3");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 60000);

it.runIf(process.env.RUST_TS_EMBEDDED === "1")("links the no_std heap on ARM and RISC-V", () => {
  const cwd = mkdtempSync(join(tmpdir(), "rust-ts-bump-"));
  try {
    const p = compileProject(readFileSync("examples/embeddedHeap.ts", "utf8"));
    writeCargoProject(cwd, p.rust, p.features, p.runtime);
    for (const target of ["thumbv7em-none-eabi", "riscv32imac-unknown-none-elf"])
      execFileSync("cargo", ["build", "--offline", "--release", "--target", target], {
        cwd, env: { ...process.env, RUSTFLAGS: "-Dwarnings" },
      });
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}, 60000);

it.runIf(process.env.RUST_TS_MIRI === "1")("checks alignment, exhaustion and disjoint bump allocations", () => {
  const code = bumpHeap(128).replace("#[global_allocator]", "").replace("static HEAP:", "pub(super) static HEAP:")
    .replace("struct Heap", "pub(super) struct Heap");
  runMiri(code + `
    #[test] fn allocate() {
        use core::alloc::{GlobalAlloc, Layout};
        use rust_ts_bump::HEAP;
        // SAFETY: these nonzero layouts fit in the test heap. Only allocated bytes are accessed.
        unsafe {
            let a = HEAP.alloc(Layout::new::<u8>());
            let b = HEAP.alloc(Layout::from_size_align(9, 64).unwrap());
            assert!(!a.is_null() && !b.is_null() && b.addr() % 64 == 0);
            a.write(3);
            b.write(4);
            assert_eq!(a.read(), 3);
            assert!(HEAP.alloc(Layout::from_size_align(65, 1).unwrap()).is_null());
            assert!(HEAP.alloc(Layout::from_size_align(1, 128).unwrap()).is_null());
        }
    }`);
}, 60000);

it("reports generated allocation sites and skips comments and strings", () => {
  const sites = allocationSites(compileProject(source, file).rust);
  expect(sites.some(s => s.operation === "Box::<u32>::new")).toBe(true);
  expect(sites.some(s => s.operation === "Vec::with_capacity")).toBe(true);
  expect(allocationSites('/* Vec::from */\nprintln!("vec!"); // Box::new')).toEqual([]);
  const out = execFileSync(process.execPath, ["--import", "tsx", "src/index.ts", file, "--allocations"], { encoding: "utf8" });
  expect(JSON.parse(out)).toEqual(sites);
});

it.each([
  ["allocationCount();", /counting/],
  ['/** @noStd @entry @globalAllocator("bump", 0) */ function boot(): void {}', /bump/],
  ['/** @globalAllocator("system") @globalAllocator("counting") */ const x = 1;', /one @globalAllocator/],
  ['/** @globalAllocator("bad") */ const a = 1;', /globalAllocator/],
  ["const a = new Arena<string>(3);", /Copy/],
  ["const a = new Arena<int>(-1);", /non-negative/],
  ['const a = new Arena<int>(1); a.alloc("a");', /arena element|mismatched/],
  ['const s = leakStatic("abc");', /Copy/],
] as const)("refuses %s", (src, message) => expect(() => compileProject(src)).toThrow(message));
