// Operators (P8-3): classes that implement the operator interfaces of the prelude.
// Node.js:  node --import tsx examples/operators.ts
// Native:   rust-ts run examples/operators.ts
// `a.add(b)` stays a method call under Node.js; in Rust it is `&a + &b`, through impl std::ops::Add.

/** A 2D vector: adding, subtracting and scaling give new vectors. */
class Vec2 implements Add<Vec2, Vec2>, Sub<Vec2, Vec2>, Mul<double, Vec2>, Neg<Vec2> {
  x: double;
  y: double;
  constructor(x: double, y: double) {
    this.x = x;
    this.y = y;
  }
  add(other: Vec2): Vec2 { return new Vec2(this.x + other.x, this.y + other.y); }
  sub(other: Vec2): Vec2 { return new Vec2(this.x - other.x, this.y - other.y); }
  mul(k: double): Vec2 { return new Vec2(this.x * k, this.y * k); }
  neg(): Vec2 { return new Vec2(-this.x, -this.y); }
  show(): string { return `(${this.x}, ${this.y})`; }
}

/** A row of counters, read and written by index. */
class Counters implements Index<int, int> {
  values: int[];
  constructor(size: int) {
    this.values = [];
    for (let i = 0; i < size; i++) this.values.push(0);
  }
  get(i: int): int { return this.values[i]; }
  set(i: int, value: int): void { this.values[i] = value; }
}

/** The middle of a segment: both ends are only borrowed. */
function middle(a: Vec2, b: Vec2): Vec2 {
  return a.add(b).mul(0.5);
}

const a = new Vec2(1, 2);
const b = new Vec2(3, 5.5);

console.log(a.add(b).show(), a.sub(b).show(), b.mul(2).neg().show());
console.log(middle(a, b).show(), a.show(), b.show());
let counters = new Counters(3);
counters.set(0, 7);
counters.set(2, counters.get(0) + 5);
for (let i = 0; i < 3; i++) counters.set(i, counters.get(i) * 2);
console.log(counters.get(0), counters.get(1), counters.get(2));
