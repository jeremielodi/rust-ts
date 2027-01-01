// Fields that a constructor reads before it assigns the others, and lists of doubles with int literals.
class A { items: int[] = [1]; n: int; seen: int = 2; names: string[] = []; constructor(k: int) { this.n = this.items.length; this.seen += k; this.names.push("a"); if (k > 1) this.items.push(k); } }
const a = new A(3);
console.log(a.n, a.seen, a.items.length, a.names.join());
class B { total: int = 0; last: int; constructor(xs: int[]) { for (const x of xs) this.total += x; this.last = this.total; } }
const b = new B([1, 2]);
console.log(b.total, b.last);
const mixed = [1.5, -2], first = [1, 2.5];
console.log(mixed[1] * 2, first[0] / 4, mixed.concat(first).join());
