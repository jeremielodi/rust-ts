import type { Program } from "./ast.js";
import { CompileError } from "./diagnostics.js";

// Count requests, including failed requests, without allocating in the allocator.
export const counter = `
mod rust_ts_heap {
    use std::alloc::{GlobalAlloc, Layout, System};
    use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};
    static CALLS: AtomicUsize = AtomicUsize::new(0);
    struct Counter;
    #[global_allocator]
    static ALLOC: Counter = Counter;
    // SAFETY: System owns every block. Forward the original layouts and pointers unchanged.
    unsafe impl GlobalAlloc for Counter {
        unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
            CALLS.fetch_add(1, SeqCst);
            unsafe { System.alloc(layout) }
        }
        unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
            unsafe { System.dealloc(ptr, layout) }
        }
    }
    #[allow(dead_code)]
    pub fn calls() -> usize { CALLS.load(SeqCst) }
}`;

// Reserve from the high end so alignment only needs a downward mask.
export function bumpHeap(bytes: number): string {
  return `
mod rust_ts_bump {
    use core::alloc::{GlobalAlloc, Layout};
    use core::cell::UnsafeCell;
    use core::sync::atomic::{AtomicUsize, Ordering::Relaxed};
    const SIZE: usize = ${bytes};
    #[repr(C, align(64))]
    struct Heap {
        data: UnsafeCell<[u8; SIZE]>,
        remaining: AtomicUsize,
    }
    // SAFETY: the cursor only decreases. No allocation overlaps another live allocation.
    unsafe impl Sync for Heap {}
    #[global_allocator]
    static HEAP: Heap = Heap { data: UnsafeCell::new([0; SIZE]), remaining: AtomicUsize::new(SIZE) };
    // SAFETY: the first field starts at the 64-byte aligned base. A successful CAS
    // grants exclusive access to an aligned subrange, never recycled or moved.
    unsafe impl GlobalAlloc for Heap {
        unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
            if layout.align() > 64 { return core::ptr::null_mut(); }
            let mut end = self.remaining.load(Relaxed);
            loop {
                let Some(start) = end.checked_sub(layout.size()) else { return core::ptr::null_mut() };
                let offset = start & !(layout.align() - 1);
                match self.remaining.compare_exchange_weak(end, offset, Relaxed, Relaxed) {
                    Ok(_) => return unsafe { self.data.get().cast::<u8>().add(offset) },
                    Err(actual) => end = actual,
                }
            }
        }
        unsafe fn dealloc(&self, _: *mut u8, _: Layout) {}
    }
}`;
}

export function allocator(program: Program): string {
  let result = "";
  for (const stmt of program.body) for (const comment of stmt.comments ?? []) {
    if (!comment.text.startsWith("/**")) continue;
    for (const tag of comment.text.matchAll(/\s@globalAllocator\b(?:\(([^)]*)\))?/g)) {
      if (result || stmt !== program.body[0])
        throw new CompileError("place one @globalAllocator on the first declaration", comment.pos);
      const arg = tag[1]?.trim();
      if (program.noStd) {
        const size = Number(/^(["'])bump\1\s*,\s*([1-9]\d*)$/.exec(arg ?? "")?.[2]);
        if (!Number.isSafeInteger(size) || size > 0x7fffffff)
          throw new CompileError('expected @globalAllocator("bump", bytes) for @noStd', comment.pos);
        result = bumpHeap(size);
        continue;
      }
      if (arg && /^(['"])system\1$/.test(arg))
        result = "#[global_allocator]\nstatic RUST_TS_HEAP: std::alloc::System = std::alloc::System;";
      else if (arg && /^(['"])counting\1$/.test(arg)) result = counter;
      else throw new CompileError('expected @globalAllocator("system") or @globalAllocator("counting")', comment.pos);
    }
  }
  return result;
}

export function allocationSites(rust: string) {
  const sites: { line: number; operation: string; code: string }[] = [];
  const pattern = /\b(?:vec!|format!|(?:Vec|String)::(?:with_capacity|from)|Box::(?:<[^;]+?>::)?new|RustTsArena::<[^;]+?>::new)|\.(?:to_owned|to_vec|to_string|clone|collect|reserve|push|repeat|join|into_boxed_str)\b/g;
  const lines = rust.split("\n");
  const masked = rust.replace(/"(?:[^"\\]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, token => token.replace(/[^\n]/g, " "));
  for (const [i, code] of masked.split("\n").entries()) {
    for (const m of code.matchAll(pattern)) {
      sites.push({ line: i + 1, operation: m[0], code: lines[i]!.trim() });
    }
  }
  return sites;
}
