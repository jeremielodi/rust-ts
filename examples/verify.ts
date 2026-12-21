// Step 15: contracts proved by `rust-ts verify` (Z3 solver).

/** Proved: the precondition guarantees the postcondition. */
function identity(x: int): int {
  requires(x >= 0);
  ensures((result) => result >= 0);
  return x;
}

/** Refuted on purpose: without a precondition, a negative input breaks the promise. */
function unchecked(x: int): int {
  ensures((result) => result >= 0);
  return x;
}

/** `-x` cannot overflow because the smallest int is excluded. */
function absolute(x: int): int {
  requires(x > -2147483648);
  ensures((result) => result >= 0);
  if (x < 0) {
    return -x;
  }
  return x;
}

/** Callers must prove `b > 0`; the result stays between 0 and `a`. */
function divide(a: int, b: int): int {
  requires(a >= 0);
  requires(b > 0);
  ensures((result) => result >= 0 && result <= a);
  return a / b;
}

/** Proved through divide's contract (modular reasoning). */
function half(n: int): int {
  requires(n >= 0);
  ensures((result) => result >= 0 && result <= n);
  const h = divide(n, 2);
  return h;
}

/** Refuted: a + b overflows for large inputs. */
function sum(a: int, b: int): int {
  return a + b;
}

function main(): void {
  console.log(identity(4), unchecked(5), absolute(-3), divide(7, 2), half(9), sum(1, 2));
}
