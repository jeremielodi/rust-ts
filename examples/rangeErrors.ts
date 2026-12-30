// Errors of bigint and DataView in a catch: a packet that is too short, a text that is not a number.
// Run it with: rust-ts run examples/rangeErrors.ts

/** A packet: the number of records, then for each one its size and its amount in cents. */
function totals(bytes: Uint8Array): string {
  const view = new DataView(bytes.buffer);
  const count = view.getUint8(0) as int;
  let sum = 0n;
  for (let i: int = 0; i < count; i++) sum += view.getBigUint64(1 + i * 8);
  return `${sum / BigInt(count)} on average`;
}

let packet = new Uint8Array(17);
const writer = new DataView(packet.buffer);
writer.setUint8(0, 2);
writer.setBigUint64(1, 9007199254740993n);
writer.setBigUint64(9, 1n);

for (const size of [17, 12, 1]) {
  try {
    console.log(size, totals(packet.slice(0, size)));
  } catch (e) {
    console.log(size, String(e));
  }
}

try {
  console.log(totals(new Uint8Array(1)));
} catch (e) {
  console.log(String(e));
}

let total = 0n;
for (const text of ["120", "12 000", "0x10"]) {
  try {
    total += BigInt(text);
  } catch (e) {
    if (e instanceof SyntaxError) console.log(`skipped: ${e.message}`);
  }
}
console.log("total", total);
