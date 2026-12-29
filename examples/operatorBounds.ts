// Operator interfaces as bounds, and generators that are closed early (P8-3 and P8-4 follow-ups).
// Node.js:  node --import tsx --import ./prelude/node.mjs examples/operatorBounds.ts
// Native:   rust-ts run examples/operatorBounds.ts

class Vec2 implements Add<Vec2, Vec2>, Mul<double, Vec2>, AddAssign<Vec2>, Neg<Vec2> {
  x: double;
  y: double;
  constructor(x: double, y: double) {
    this.x = x;
    this.y = y;
  }
  add(o: Vec2): Vec2 {
    return new Vec2(this.x + o.x, this.y + o.y);
  }
  mul(k: double): Vec2 {
    return new Vec2(this.x * k, this.y * k);
  }
  neg(): Vec2 {
    return new Vec2(-this.x, -this.y);
  }
  addAssign(o: Vec2): void {
    this.x += o.x;
    this.y += o.y;
  }
}

// The body borrows its operands: `&sum + x`.
function total<T extends Add<T, T>>(xs: T[], zero: T): T {
  let sum = zero;
  for (const x of xs) sum = sum.add(x);
  return sum;
}

function lerp<T extends Add<T, T> & Mul<double, T>>(a: T, b: T, t: double): T {
  return a.mul(1 - t).add(b.mul(t));
}

function opposite<T extends Neg<T>>(a: T): T {
  return a.neg();
}

function accumulate<T extends AddAssign<T>>(xs: T[], start: T): T {
  let sum = start;
  for (const x of xs) sum.addAssign(x);
  return sum;
}

// A generator that a loop leaves early runs its finally block.
function* readings(name: string): Generator<int, void> {
  try {
    for (let i = 1; i < 100; i++) yield i * i;
  } finally {
    console.log("close", name);
  }
}

const points = [new Vec2(1, 2), new Vec2(3, 4)];
const sum = total(points, new Vec2(0, 0));
const middle = lerp(points[0], points[1], 0.5);
const back = opposite(middle);
const all = accumulate(points, new Vec2(10, 10));
console.log(sum.x, sum.y, middle.x, middle.y, back.x, all.y);

for (const r of readings("loop")) {
  if (r > 10) break;
  console.log(r);
}
const it = readings("by hand");
console.log(it.next().value);
it.return();
console.log(it.next().done);
