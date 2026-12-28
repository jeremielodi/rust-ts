import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, hasRustc, runRust, rust } from "./helpers.js";

const native = it.skipIf(!hasRustc());
const example = readFileSync("examples/integers.ts", "utf8");

native("compiles every integer method advertised in the prelude", () => {
  const prelude = readFileSync("prelude/rust-ts.d.ts", "utf8");
  const methods = /interface Number \{([^}]+)\}/.exec(prelude)![1]!;
  const calls = [...methods.matchAll(/^  (\w+)\(([^)]*)\):/gm)].map(([, name, arg]) => {
    const receiver = name!.endsWith("PowerOfTwo") ? "unsigned" : "signed";
    return `console.log(${receiver}.${name}(${arg ? "2" : ""}));`;
  });
  expect(calls.length).toBeGreaterThan(50);
  const run = compileAndRun("const unsigned: u32 = 4; const signed: i32 = 4;\n" + calls.join("\n"));
  expect(run).toMatchObject({ code: 0, warnings: "" });
});

native("accepts pure integer methods in contracts", () => {
  expect(compileAndRun(`
    function expand(x: u16): u16 {
      requires(x.checkedMul(2).isSome());
      ensures(result => result.trailingZeros() > 0);
      return x * 2;
    }
    console.log(expand(100));
  `)).toMatchObject({ stdout: "200\n", code: 0, warnings: "" });
});

native("uses the declared width for shifted literals and i32 for inferred numbers", () => {
  expect(compileAndRun(`
    const n = 1;
    const mask: u128 = 1 << 100;
    console.log(n.wrappingAdd(2), mask, mask.trailingZeros());
    const raw: FixedArray<u8, 4> = [1, 0, 0, 0];
    console.log(u32.fromLeBytes(raw), u32.fromBeBytes(raw));
  `)).toMatchObject({ code: 0, warnings: "", stdout: "3 1267650600228229401496703205376 100\n1 16777216\n" });
});

native("matches hand-written Rust in debug and release", () => {
  const reference = runRust(`fn main() {
    let high = 250u8;
    println!("{} {}", high.wrapping_add(10), high.saturating_add(10));
    println!("{}", high.checked_mul(2).is_none());
    let (value, flag) = high.overflowing_add(10);
    println!("{value} {flag}");
    let word = 0x12345678u32;
    println!("{} {} {}", word.rotate_left(8), word.count_ones(), word.leading_zeros());
    let bytes = word.to_le_bytes();
    println!("{} {} {}", bytes[0], bytes[3], u32::from_le_bytes(bytes));
    println!("{} {}", u128::MAX.wrapping_add(1), u128::MAX.count_ones());
    println!("{}", i128::MIN.checked_neg().is_none());
  }`);
  for (const profile of ["debug", "release"] as const) {
    const run = compileAndRun(example, profile);
    expect(run).toMatchObject({ stdout: reference.stdout, code: 0, warnings: "" });
  }
});

native("checks all signed and unsigned widths including pointer-sized integers", () => {
  const source = ["i", "u"].flatMap(sign => ["8", "16", "32", "64", "128", "size"].map(width => {
    const t = sign + width;
    return `
      const v${t}: ${t} = ${t}.MAX;
      assert(v${t}.checkedAdd(1).isNone());
      assert(v${t}.saturatingAdd(1) === ${t}.MAX);
      assert(v${t}.wrappingAdd(1) === ${t}.MIN);
      assert(v${t}.rotateLeft(3).rotateRight(3) === v${t});
      assert(v${t}.reverseBits().reverseBits() === v${t});
      assert(v${t}.countZeros() + v${t}.countOnes() === ${t}.BITS);
      assert(v${t}.swapBytes() === ${t}.fromBeBytes(v${t}.toLeBytes()));
      assert(${t}.fromNeBytes(v${t}.toNeBytes()) === v${t});
      assert(v${t}.checkedShl(${t}.BITS).isNone());
    `;
  })).join("\n");
  expect(compileAndRun(source)).toMatchObject({ code: 0, warnings: "" });
});

native("keeps bitwise operations at the width of the operand", () => {
  const run = compileAndRun(`
    let x: i16 = -4;
    console.log(x >> 1, x >>> 1, ~x);
    x >>>= 1;
    x &= 255;
    x ^= 7;
    x |= 1;
    x <<= 17;
    const distance: u8 = 1;
    console.log(x, x >> distance, (x & 15) ^ 1);
    const n: i128 = -170141183460469231731687303715884105728;
    console.log(n.checkedDiv(-1).isNone(), n.saturatingAbs(), n.wrappingNeg());
  `, "debug");
  expect(run).toMatchObject({ code: 0, warnings: "", stdout:
    "-2 32766 3\n498 249 3\ntrue 170141183460469231731687303715884105727 -170141183460469231731687303715884105728\n" });
});

it.each([
  ["const x: u8 = 1; x.checkedAdd();", /one argument/],
  ["const x: u8 = 1; x.countOnes(2);", /no arguments/],
  ["const x: u8 = 1; const y: u16 = 2; x.wrappingAdd(y);", /mismatched/],
  ["const x: u8 = 1; x.checkedAbs();", /signed/],
  ["const x: u8 = 1; x.rotateLeft(2.5);", /integer count/],
  ["const x = u32.fromBeBytes([1, 2]);", /4 element/],
  ["const a: double = 1.5; const x = a & 1;", /integer/],
])("rejects invalid integer operations in %s", (source, error) => {
  expect(() => rust(source)).toThrow(error);
});
