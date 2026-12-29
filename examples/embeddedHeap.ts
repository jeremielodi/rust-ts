/** @noStd @globalAllocator("bump", 4096) @entry */
function boot(): void {
  const arena = new Arena<u32>(16);
  const index = arena.alloc(42);
  // SAFETY: the stack slot is live, aligned and accessed only through the mutable pointer.
  unsafe(() => {
    let storage: FixedArray<u32, 1> = [0];
    const ptr = mutPtrOf(storage);
    const reg = new Volatile<u32>(ptr);
    reg.write(arena.read(index));
  });
}
