// Rest properties: the other fields of an interface, in a value of their own.

interface User {
  id: int;
  name: string;
  password: string;
  email: string;
}

// The rest of `name` and `password`: rust-ts uses this interface for it.
interface Contact {
  id: int;
  email: string;
}

interface Order {
  id: int;
  item: string;
  quantity: int;
  notes: string[];
}

function contactLine(c: Contact): string {
  return c.id + " <" + c.email + ">";
}

function newOrder(id: int): Order {
  return { id, item: "book", quantity: id * 2, notes: ["gift", "fragile"] };
}

// A destructured parameter with a rest.
function summary({ id, ...details }: Order): string {
  return "#" + id + " " + details.quantity + " x " + details.item;
}

const user: User = { id: 7, name: "Ada", password: "secret", email: "ada@example.com" };

// The password stays out of the value given to the rest of the program.
const { password, ...safe } = user;
console.log(password.length, safe.name, safe.email);

const { name, password: hidden, ...contact } = user;
console.log(name, hidden.length, contactLine(contact));

// The order is not used afterwards: the rest takes its fields without copying them.
const { notes, ...line } = newOrder(3);
console.log(notes.join(","), line.id, line.item, line.quantity);

const orders: Order[] = [newOrder(1), newOrder(2)];
for (const { quantity, ...rest } of orders) {
  console.log(quantity, rest.item, rest.notes.length, summary(orders[0]));
}

// With let, the names and the rest can change.
let { item, ...changed } = newOrder(4);
item = item.toUpperCase();
changed.quantity += 1;
console.log(item, changed.quantity);
