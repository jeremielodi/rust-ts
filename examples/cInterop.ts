/** @extern("C") */
declare function abs(value: i32): i32;

/** @extern("C") */
export function larger(a: i32, b: i32): i32 {
  if (a > b) return a;
  return b;
}

// SAFETY: The C runtime takes and returns a 32-bit int and -42 has a representable absolute value.
unsafe(() => {
  const magnitude = abs(-42);
  console.log(larger(magnitude, 7));
});
