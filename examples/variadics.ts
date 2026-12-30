// Functions with any number of arguments of any types: one Rust function per number of arguments.

interface Shape {
  area(): int;
}

class Square implements Shape {
  side: int;
  constructor(side: int) { this.side = side; }
  area(): int { return this.side * this.side; }
}

class Strip implements Shape {
  length: int;
  constructor(length: int) { this.length = length; }
  area(): int { return this.length; }
}

function show<A extends Display[]>(...args: A): string {
  let out = "";
  for (const arg of args) {
    out += `[${arg}]`;
  }
  return out;
}

function log<A extends Display[]>(level: string, ...args: A): void {
  if (args.length === 0) {
    console.log(level, "nothing to say");
    return;
  }
  console.log(level, args.length, show(...args));
}

function total<S extends Shape[]>(...shapes: S): int {
  let sum = 0;
  for (const shape of shapes) sum += shape.area();
  return sum;
}

console.log(show(1, "a", true));
log("info", "port", 8080);
log("warn");

const yard = new Square(3);
console.log(total(yard, new Strip(5)), total(yard), yard.area());
