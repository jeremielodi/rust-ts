function applyTwice(x: int, f: (n: int) => int): int {
  return f(f(x));
}

function positive(x: int): boolean {
  return x > 0;
}

function main(): void {
  const factor = 2;
  const scale = (n: int) => n * factor;
  console.log(applyTwice(3, scale));

  let values = [5, 1, 4, 2, 3];
  values.sort((a, b) => a - b);
  console.log(values.slice(1, -1).map(scale).join(","));
  console.log(values.reduce((sum, x) => sum + x, 0));
  console.log(values.find(x => x > 3) ?? -1, values.findIndex(x => x > 3));
  console.log(values.some(x => x === 0), values.every(positive));

  let total = 0;
  values.forEach((x, i) => { total += x * i; });
  console.log(total);
}
