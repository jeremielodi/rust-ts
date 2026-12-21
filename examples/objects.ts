interface Address {
  city: string;
}

interface User {
  fullName: string;
  age: int;
  address: Address;
  nickname?: string;
}

function createUser(fullName: string, age: int, city: string): User {
  return { fullName, age, address: { city } };
}

function describe(user: User): string {
  return user.fullName + " - " + user.address.city + " (" + user.age + ")";
}

function main(): void {
  const users: User[] = [
    createUser("Alice", 25, "Kinshasa"),
    {
      fullName: "Samuel",
      age: 29,
      address: { city: "Goma" },
      nickname: "Sam", // Optional display name
    },
  ];
  for (const user of users) {
    console.log(describe(user));
  }
}
