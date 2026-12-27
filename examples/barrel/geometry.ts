// Shapes and their measures.

export interface Point {
  x: int;
  y: int;
}

export enum Corner {
  TopLeft,
  BottomRight,
}

export class Rect {
  origin: Point;
  width: int;
  height: int;

  constructor(origin: Point, width: int, height: int) {
    this.origin = origin;
    this.width = width;
    this.height = height;
  }

  area(): int {
    return this.width * this.height;
  }

  corner(c: Corner): Point {
    if (c === Corner.TopLeft) return this.origin;
    return { x: this.origin.x + this.width, y: this.origin.y + this.height };
  }
}

export function distance(a: Point, b: Point): int {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}
