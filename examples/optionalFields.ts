// Optional fields: once a test finds the value, the code after it reads the value itself.

interface Address {
  city?: string;
  zip?: string;
}

interface User {
  name: string;
  age?: int;
  nick?: string;
  tags?: string[];
  home?: Address;
  visits?: int;
}

// The value is read in the branch where it is present.
function age(u: User): int {
  if (u.age !== undefined) return u.age;
  return -1;
}

// After a guard, the next statements read the value.
function greeting(u: User): string {
  if (!u.nick) return `Dear ${u.name}`;
  const loud = u.nick.toUpperCase();
  return `Hi ${loud}, or ${u.nick}`;
}

// Two values, one test.
function badge(u: User): string {
  if (u.age === undefined || !u.nick) return "no badge";
  return `${u.nick} (${u.age})`;
}

// A value inside another one.
function city(u: User): string {
  if (u.home !== undefined && u.home.city !== undefined) {
    return u.home.city;
  }
  return "unknown";
}

// A ternary, with the test written either way.
function label(u: User): string {
  const tags = u.tags === undefined ? "none" : u.tags.join("+");
  return tags + "/" + (u.home && u.home.zip ? u.home.zip : "-");
}

const isAdult = (u: User): boolean => u.age !== undefined && u.age >= 18;

// The field is changed after the test: the value read before the change is kept.
function visit(u: User): string {
  if (u.visits !== undefined) u.visits += 1;
  if (u.nick === undefined) return "-";
  const before = u.nick;
  u.nick = undefined;
  return before;
}

class Cart {
  coupon?: string;
  constructor(coupon: string | undefined) {
    this.coupon = coupon;
  }

  // The coupon is used once.
  use(): string {
    if (this.coupon === undefined) return "no coupon";
    const used = this.coupon;
    this.clear();
    return used;
  }

  clear(): void {
    this.coupon = undefined;
  }
}

const ada: User = { name: "Ada", age: 36, nick: "al", tags: ["math", "code"], home: { city: "London", zip: "W1" } };
const tom: User = { name: "Tom", age: 9, nick: "", home: {} };
const eve: User = { name: "Eve" };
for (const u of [ada, tom, eve]) {
  console.log(age(u), greeting(u), badge(u), city(u), label(u), isAdult(u));
}

let guest: User = { name: "Kim", nick: "k", visits: 1 };
console.log(visit(guest), visit(guest), guest.visits ?? 0);

let cart = new Cart("SPRING");
console.log(cart.use());
console.log(cart.use());
