// Functions that the Rust compiler runs: the program starts with the results.

const KB = 1024;

/**
 * A size in bytes. A wrong size stops the build.
 * @const
 */
function kilobytes(n: int): int {
  if (n < 0) throw new Error("a size cannot be negative");
  return n * KB;
}

/** @const */
function gcd(a: int, b: int): int {
  return b === 0 ? a : gcd(b, a % b);
}

/** @const The table that CRC-32 reads for each byte. */
function crcTable(): FixedArray<u32, 256> {
  let table = new Array<u32>(256).fill(0) as FixedArray<u32, 256>;
  for (let i = 0; i < table.length; i++) {
    let c = i as u32;
    for (let bit = 0; bit < 8; bit++) {
      c = (c & 1) !== 0 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    }
    table[i] = c;
  }
  return table;
}

/** @const */
function largest(values: FixedArray<int, 4>): int {
  let best = values[0];
  for (let i = 1; i < values.length; i++) {
    if (values[i] > best) best = values[i];
  }
  return best;
}

const BUFFER = kilobytes(64);
const WIDEST = largest([3, 9, 4, 1]) * 2;
const STEP = gcd(48, 36);
const CRC = crcTable();

function crc32(bytes: Uint8Array): u32 {
  let crc: u32 = 0xffffffff;
  for (const byte of bytes) {
    crc = CRC[((crc ^ (byte as u32)) & 255) as int] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

console.log(BUFFER, WIDEST, STEP, CRC.length);
console.log(crc32(Buffer.from("123456789")));

// The same functions also run while the program does.
const pages = 3;
console.log(kilobytes(pages), gcd(pages, 9));
