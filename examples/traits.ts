/** A shape with an integer area. */
export interface Shape {
  /** Area in square units. */
  area(): int;
}

export class Square implements Shape {
  private side: int;
  constructor(side: int) {
    this.side = side;
  }
  area(): int {
    return this.side * this.side;
  }
  perimeter(): int {
    return this.side * 4;
  }
}

export class Rectangle implements Shape {
  private width: int;
  private height: int;
  constructor(width: int, height: int) {
    this.width = width;
    this.height = height;
  }
  area(): int {
    return this.width * this.height;
  }
}

function printArea(shape: Shape): void {
  console.log(shape.area());
}

function main(): void {
  const square = new Square(3);
  const rectangle = new Rectangle(4, 5);
  printArea(square);
  printArea(rectangle);
  const shapes: Shape[] = [
    square, // first shape
    rectangle,
  ];
  console.log(shapes.length);
}
