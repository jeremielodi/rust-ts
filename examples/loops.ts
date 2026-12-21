function doubleValues(values: int[]): void {
  for (let i = 0; i < values.length; i++) {
    values[i] *= 2;
  }
}

function main(): void {
  let values: int[] = [1, 2, 3, 4];
  doubleValues(values);

  let total = 0;
  for (const value of values) {
    if (value === 4) continue;
    total += value;
  }

  let remaining = 3;
  while (remaining > 0) {
    remaining--;
    if (remaining === 1) break;
  }
  console.log(total, values[remaining]);
}
