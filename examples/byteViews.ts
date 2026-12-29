// Objects and sizes computed at compile time, and views passed to functions (P8-6 and P8-9 follow-ups).
// Node.js:  node --import tsx --import ./prelude/node.mjs examples/byteViews.ts
// Native:   rust-ts run examples/byteViews.ts

interface Range { from: int; to: int; }
/** @const */
function range(a: int, b: int): Range { return { from: a < b ? a : b, to: a < b ? b : a }; }
/** @const */
function width(r: Range): int { return r.to - r.from; }
/** @const */
function fill<N extends number>(like: FixedArray<int, N>): int { let t = 0; for (let i = 0; i < like.length; i++) t += like[i]; return t; }
const W = width(range(9, 4)) * 2;
const ZERO = range(3, 1);
const row: FixedArray<int, 3> = [1, 2, 3];
console.log(W, ZERO.from, ZERO.to, fill(row));

function read(v: DataView, at: int): int { return v.getInt32(at, true) + v.byteLength; }
function write(v: DataView, at: int, n: int): void { v.setInt32(at, n, true); }
let buf = new ArrayBuffer(16);
const view = new DataView(buf);
write(view, 4, 77);
console.log(read(view, 4), buf.byteLength);
let bytes = new Uint8Array(buf);
console.log(bytes[4], bytes.length);
let all = new Uint8Array([1, 0, 0, 0, 2, 0, 0, 0]);
const part = all.subarray(4);
const v2 = new DataView(part.buffer, part.byteOffset, part.byteLength);
console.log(v2.getInt32(0, true), v2.byteLength);
