// A function that returns an interface. When it always creates the same class, Rust gets
// `impl Shape`: no heap allocation, and calls that are known at compile time.
// With two classes, it stays `Box<dyn Shape>`. There is nothing to write.
// Node.js: node --import tsx --import ./prelude/node.mjs examples/async/run.mjs examples/returnedShapes.ts
// Native:  rust-ts run examples/returnedShapes.ts

interface Shape {
  area(): double;
  name(): string;
}

class Square implements Shape {
  private side: double;

  constructor(side: double) {
    this.side = side;
  }

  area(): double {
    return this.side * this.side;
  }

  name(): string {
    return "square";
  }
}

class Rectangle implements Shape {
  private width: double;
  private height: double;

  constructor(width: double, height: double) {
    this.width = width;
    this.height = height;
  }

  area(): double {
    return this.width * this.height;
  }

  name(): string {
    return "rectangle";
  }
}

// → impl Shape
function unit(large: boolean): Shape {
  return large ? new Square(10.0) : new Square(1.0);
}

// → Box<dyn Shape>
function shape(width: double, height: double): Shape {
  if (width === height) return new Square(width);
  return new Rectangle(width, height);
}

function describe(shape: Shape): string {
  return `${shape.name()} ${shape.area()}`;
}

export function main(): void {
  const large: Shape = unit(true);
  console.log(describe(large), describe(unit(false)), large.area() > 50.0);
  console.log(describe(shape(2.0, 2.0)), describe(shape(2.0, 3.0)));
}
