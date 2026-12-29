/** @derive(Debug, Copy, Default, Eq, Hash, Ord) */
interface GridPoint {
  row: int;
  column: int;
}

const origin: GridPoint = { row: 0, column: 0 };
let points = new Map<GridPoint, int>();
points.set(origin, 42);
console.log(points.has(origin));
