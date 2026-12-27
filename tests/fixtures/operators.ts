// Test fixture of the P8-3 backend (tests/operators.test.ts), kept out of examples/: it is not
// valid TypeScript, which has no operator overloading. The source form of P8-3 is not decided yet.
class Scalar {
  n: int;
  constructor(n: int) { this.n = n; }
  add(other: Scalar): Scalar { return new Scalar(this.n + other.n); }
  sub(other: Scalar): Scalar { return new Scalar(this.n - other.n); }
  mul(k: int): Scalar { return new Scalar(this.n * k); }
  div(k: int): Scalar { return new Scalar(this.n / k); }
  rem(k: int): int { return this.n % k; }
  neg(): Scalar { return new Scalar(-this.n); }
}
class Table {
  data: int[];
  constructor(data: int[]) { this.data = data; }
  index(i: int): int { return this.data[i]; }
  indexMut(i: int): int { return this.data[i]; }
}
function main() {
  const a = new Scalar(11);
  const b = new Scalar(3);
  const c = -(a + b);
  const d = (a - b) * 3 / 2;
  let t = new Table([0, 0]);
  t[0] = c.n;
  t[1] = d % 5;
  t[1] += 2;
  console.log(t[0], t[1], a.n, b.n);
}
