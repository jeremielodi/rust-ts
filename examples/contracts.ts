/** Divide nonnegative integers and round down. */
export function divide(a: int, b: int): int {
  requires(a >= 0);
  requires(b > 0);
  ensures((result: int) => result >= 0);
  ensures(result => result <= a);

  if (a < b) {
    return 0;
  }
  return a / b;
}

export function main(): void {
  console.log(divide(2, 3), divide(17, 5));
}
