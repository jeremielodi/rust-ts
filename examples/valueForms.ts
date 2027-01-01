// Short forms that give a value: `i++`, `++i`, `user && user.city`, `user["name"]`, and the exit
// code of the program.
interface City {
  name: string;
}

interface User {
  id: int;
  name: string;
  city?: City;
}

class Users {
  next: int = 1;
  list: User[] = [];

  add(name: string, city?: City): void {
    this.list.push({ id: this.next++, name, city });
  }

  find(name: string): User | undefined {
    return this.list.find(u => u.name === name);
  }
}

function cityOf(user: User | undefined): string {
  const city = user && user.city && user.city.name;
  return city ?? "unknown";
}

let users = new Users();
users.add("Ana", { name: "Lisbon" });
users.add("Bob");
console.log(cityOf(users.find("Ana")), cityOf(users.find("Bob")), cityOf(users.find("Eve")));

let names = ["", "", ""];
let used = 0;
for (const u of users.list) names[used++] = u["name"];
console.log(names[0], names[1], used, users.list[1].id, users.next);

let tries = 3;
while (--tries > 0) console.log("try", tries);

// The program goes on, and ends with this code.
if (users.find("Eve") === undefined) process.exitCode = 0;
if (used > 10) process.exit(1);
