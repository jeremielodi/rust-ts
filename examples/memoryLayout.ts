// Layout is measured on the Rust target. Run with rust-ts run examples/memoryLayout.ts.
/** @repr("C") */
interface Header {
  kind: u8;
  length: u32;
}

/** @repr("C") @packed */
interface WireHeader {
  kind: u8;
  length: u32;
}

/** @repr("C") @align(16) */
interface Aligned {
  value: u32;
}

/** @repr("u8") */
enum Opcode {
  Read = 1,
  Write = 2,
  Close = 255,
}

const slot = new MaybeUninit<WireHeader>();
slot.write({ kind: 2, length: 1024 });
const wire = slot.assumeInit();
console.log(wire.kind, wire.length);
console.log(sizeOf<Header>(), alignOf<Header>());
console.log(sizeOf<WireHeader>(), alignOf<WireHeader>());
console.log(sizeOf<Aligned>(), alignOf<Aligned>());
console.log(sizeOf<Opcode>(), Opcode.Close);
