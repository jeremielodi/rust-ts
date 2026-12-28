// Arrays of a fixed size: `[T; N]` in Rust, without a heap allocation. The size can be a
// type parameter, `N extends number`: the compiler then checks the sizes of a call.
// Node.js: node --import tsx --import ./prelude/node.mjs examples/async/run.mjs examples/fixedArrays.ts
// Native:  rust-ts run examples/fixedArrays.ts

function sum<N extends number>(values: FixedArray<int, N>): int {
  let total = 0;
  for (const value of values) total += value;
  return total;
}

/** R rows of C columns. */
class Matrix<R extends number, C extends number> {
  private cells: FixedArray<FixedArray<int, C>, R>;

  constructor(cells: FixedArray<FixedArray<int, C>, R>) {
    this.cells = cells;
  }

  at(row: int, column: int): int {
    return this.cells[row][column];
  }

  scale(factor: int): void {
    for (let row = 0; row < this.cells.length; row++) {
      for (let column = 0; column < this.cells[row].length; column++) {
        this.cells[row][column] *= factor;
      }
    }
  }

  // Only a matrix of C rows can follow a matrix of C columns.
  trace<K extends number>(other: Matrix<C, K>): int {
    let total = 0;
    for (let i = 0; i < this.cells.length; i++) {
      for (let k = 0; k < this.cells[i].length; k++) total += this.cells[i][k] * other.at(k, i);
    }
    return total;
  }
}

function histogram(values: int[]): FixedArray<int, 5> {
  let counts = new Array<int>(5).fill(0) as FixedArray<int, 5>;
  for (const value of values) counts[value] += 1;
  return counts;
}

export function main(): void {
  const row: FixedArray<int, 4> = [1, 2, 3, 4];
  console.log(sum(row), sum([10, 20]), row.length);

  let grid = new Matrix<2, 3>([[1, 2, 3], [4, 5, 6]]);
  grid.scale(10);
  const other = new Matrix<3, 2>([[1, 0], [0, 1], [1, 1]]);
  console.log(grid.at(1, 2), grid.trace(other));

  const counts = histogram([1, 4, 4, 0, 1, 1]);
  console.log(counts.join(" "), counts.map(count => count * 2).join(" "));
}
