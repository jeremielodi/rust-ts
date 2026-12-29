/** @globalAllocator("counting") */
function permanent(): StaticRef<u32> {
  return leakStatic<u32>(42);
}

const arena = new Arena<int>(4);
const before = allocationCount();
const first = arena.alloc(7);
const value = arena.read(first);
arena.reset();
const next = arena.alloc(9);
const after = allocationCount();
console.log(value, arena.read(next), arena.len(), after - before);
const saved = permanent();
console.log(saved.read());
