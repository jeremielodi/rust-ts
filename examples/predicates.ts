// The function of filter, some, every and find can give any value, and an optional value can be
// compared with an ordinary one.
//   rust-ts run examples/predicates.ts

interface User {
  name: string;
  city?: string;
  age?: int;
  admin?: boolean;
  tags: string[];
}

const users: User[] = [
  { name: "Ada", city: "Goma", age: 36, admin: true, tags: ["math"] },
  { name: "", city: "Lyon", tags: [] },
  { name: "Grace", age: 45, admin: false, tags: ["navy", "code"] },
];

// "", 0, false and undefined drop the item.
console.log(users.filter(u => u.name).length, users.filter(u => u.admin).length);
console.log(users.some(u => u.tags.length), users.every(u => u.city), users.find(u => u.age && u.age > 40)?.name ?? "nobody");

// undefined is equal to no ordinary value.
function livesIn(user: User, city: string): boolean {
  return user.city === city;
}
const age: int = 45;
console.log(users.map(u => livesIn(u, "Goma")).join(" "));
console.log(users.findIndex(u => u.age === age), users.filter(u => u.admin !== true).length);
