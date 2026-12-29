// Arrays: a matrix product, chains of callbacks, a sort and a binary search.

const ROUNDS = 4;

function matrix(size: int, seed: int): double[][] {
  let rows: double[][] = [];
  for (let i = 0; i < size; i++) {
    let row: double[] = [];
    for (let j = 0; j < size; j++) row.push((((i * 31 + j * 17 + seed) % 100) as double) / 10);
    rows.push(row);
  }
  return rows;
}

function multiply(a: double[][], b: double[][]): double[][] {
  const size = a.length;
  let out: double[][] = [];
  for (let i = 0; i < size; i++) {
    let row = new Array<double>(size).fill(0);
    for (let k = 0; k < size; k++) {
      const factor = a[i][k];
      for (let j = 0; j < size; j++) row[j] += factor * b[k][j];
    }
    out.push(row);
  }
  return out;
}

function trace(m: double[][]): double {
  let sum = 0.0;
  for (let i = 0; i < m.length; i++) sum += m[i][i];
  return sum;
}

function numbers(count: int): int[] {
  let out: int[] = [];
  let state = 1;
  for (let i = 0; i < count; i++) {
    state = (state * 1103 + 12345) % 1000003;
    out.push(state);
  }
  return out;
}

function chained(xs: int[]): int {
  return xs.filter(x => x % 3 === 0).map(x => x % 1000).reduce((sum, x) => (sum + x) % 1000003, 0);
}

function find(sorted: int[], wanted: int): int {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (sorted[middle] < wanted) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function main(): void {
  for (let round = 0; round < ROUNDS; round++) {
    const start = Date.now();
    const product = multiply(matrix(400, 1), matrix(400, 2));
    const xs = numbers(2000000);
    let sum = 0;
    for (let i = 0; i < 30; i++) sum = (sum + chained(xs)) % 1000003;
    const sorted = xs.slice().sort((a, b) => a - b);
    let found = 0;
    for (let i = 0; i < 1000000; i++) found = (found + find(sorted, i)) % 1000003;
    console.error(Date.now() - start);
    console.log(Math.round(trace(product)), sum, found);
  }
}
