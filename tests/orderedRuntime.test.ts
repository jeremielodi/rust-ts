import { expect, it } from "vitest";
import { runtimeCode } from "../src/codegen/runtime.js";
import { hasRustc, runRust } from "./helpers.js";

it.skipIf(!hasRustc())("compacts ordered collections without copying surviving string keys", () => {
  const runtime = runtimeCode(new Set(["HashMap", "HashSet"]));
  const result = runRust(runtime + `
use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};
use std::alloc::{GlobalAlloc, Layout, System};
static ALLOCATIONS: AtomicUsize = AtomicUsize::new(0);
struct CountingAllocator;
// Only this single-threaded test binary instruments the system allocator.
// SAFETY: allocation and deallocation forward the unmodified layout and
// pointer to the same allocator. The counter itself never allocates.
unsafe impl GlobalAlloc for CountingAllocator {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        ALLOCATIONS.fetch_add(1, Relaxed);
        unsafe { System.alloc(layout) }
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        unsafe { System.dealloc(ptr, layout) }
    }
}
#[global_allocator]
static ALLOCATOR: CountingAllocator = CountingAllocator;
static COPIES: AtomicUsize = AtomicUsize::new(0);
#[derive(Eq, PartialEq, Hash)]
struct Key(String);
impl Clone for Key {
    fn clone(&self) -> Self {
        COPIES.fetch_add(1, Relaxed);
        Key(self.0.clone())
    }
}
fn main() {
    let mut map = OrderedMap::new();
    let mut set = OrderedSet::new();
    let key = |i: i32| Key(i.to_string());
    for i in 0..32 { map.insert(key(i), i); set.insert(key(i)); }
    println!("{}", COPIES.swap(0, Relaxed));
    assert_eq!(map.insert(key(20), 99), Some(20));
    assert!(!set.insert(key(20)));
    println!("{}", COPIES.swap(0, Relaxed));
    let removals: Vec<_> = (0..17).map(|i| (i, key(i))).collect();
    ALLOCATIONS.store(0, Relaxed);
    for (i, k) in &removals { assert_eq!(map.remove(k), Some(*i)); assert!(set.remove(k)); }
    assert_eq!(ALLOCATIONS.load(Relaxed), 0);
    println!("{}", COPIES.load(Relaxed));
    assert_eq!(map.get(&key(20)), Some(&99));
    assert_eq!(map.remove(&key(20)), Some(99));
    assert!(set.remove(&key(20)));
    map.insert(key(20), 100);
    set.insert(key(20));
    let expected: Vec<_> = (17..32).filter(|&i| i != 20).chain([20]).map(key).collect();
    assert!(map.keys().eq(expected.iter()));
    assert!(set.iter().eq(expected.iter()));
}`);
  expect(result.code, result.stderr).toBe(0);
  expect(result.stdout).toBe("64\n0\n0\n");
});
