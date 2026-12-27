import { expect, it } from "vitest";
import { compileAndRun, hasRustc, runRust, rust } from "./helpers.js";

const pipeline = `
  let xs = ["ccc", "b", "aa"];
  const ys = xs.sort((a, b) => a.length - b.length);
  const zs = ys.slice(-2, 99);
  console.log(zs.join());
`;

it("moves the last owned sort and slice results", () => {
  const code = rust(pipeline);
  expect(code).not.toMatch(/\.clone\(\)|\.to_vec\(\)/);
  expect(code).toContain("values.drain");
  expect(rust("const xs = [1]; const ys = xs.slice(); console.log(ys.join());")).toContain("let ys = xs;");
});

it.skipIf(!hasRustc())("keeps live sources and evaluates bounds before draining", () => {
  const result = compileAndRun(pipeline + `
    console.log(xs.join(), ys.join());
    const a = ["a", "b", "c"];
    const b = a.slice(1, a.length);
    const c = b.slice(2, 1);
    console.log(c.length);
  `);
  expect(result.stdout.trim().split(/\r?\n/)).toEqual(["aa,ccc", "b,aa,ccc b,aa,ccc", "0"]);
});

// Count heap calls only between input construction and printing, in a single-threaded binary.
const counter = `
use std::alloc::{GlobalAlloc, Layout, System};
use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};
static CALLS: AtomicUsize = AtomicUsize::new(0);
struct Counter;
#[global_allocator]
static ALLOC: Counter = Counter;
unsafe impl GlobalAlloc for Counter {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        CALLS.fetch_add(1, SeqCst);
        unsafe { System.alloc(layout) }
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        unsafe { System.dealloc(ptr, layout) }
    }
}
`;

it.skipIf(!hasRustc())("measures zero allocations for a small last-use sort and slice", () => {
  for (const live of [false, true]) {
    const code = rust(pipeline + (live ? "console.log(xs.join(), ys.join());" : ""))
      .replace("let ys =", "CALLS.store(0, SeqCst); let ys =")
      .replace("println!", 'eprintln!("{}", CALLS.load(SeqCst)); println!');
    const result = runRust(code + counter, "debug");
    expect(result.stdout.trim().split(/\r?\n/)[0]).toBe("aa,ccc");
    expect(result.stderr.trim()).toBe(live ? "7" : "0");
  }
});
