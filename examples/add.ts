function add(a: number, b: number): number {
  return a + b;
}

/** A `main` that returns an `int`: the value becomes the program exit code. */
function main(): int {
  console.log("40 + 2 =", add(40, 2));
  return add(40, 2);
}
