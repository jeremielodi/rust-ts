// `as` gives its type to a value that has none of its own: JSON, an object, an empty list.

interface Address { city: string; zip?: string }

interface User { id: int; name: string; address?: Address; tags: string[] }

// In JavaScript nothing checks the JSON. The compiled program does: a missing field is an error.
function parse(text: string): User {
  return JSON.parse(text) as User;
}

const ann = parse('{ "id": 1, "name": "Ann", "tags": ["admin"], "address": { "city": "Goma" } }');
console.log(ann.name, ann.address?.city ?? "?");
console.log((JSON.parse("[1, 2, 3]") as int[]).length);

let users = [] as User[];
users.push(ann);
users.push({ id: 2, name: "Bob", tags: [] } as User);

const more = ["Eve", "Max"].map(name => ({ id: name.length, name, tags: [] } as User));
console.log(users.concat(more).map(u => u.name).join());
