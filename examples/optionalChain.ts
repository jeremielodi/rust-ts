// Optional chaining: fields that may be missing, read with ?. and a default with ??,
// as a Node.js backend writes them.
// Node.js: node --import tsx examples/optionalChain.ts
// Native:  rust-ts run examples/optionalChain.ts

interface Address {
  city: string;
  zip?: string;
}

interface Customer {
  id: int;
  name: string;
  address?: Address;
  tags: string[];
}

interface Row {
  total: int;
}

/** The city of a customer, or "unknown". */
function city(customer: Customer | undefined): string {
  return customer?.address?.city ?? "unknown";
}

/** The postal code, when the address has one. */
function zip(customer: Customer): string {
  return customer.address?.zip ?? "-";
}

/** The first total of a query result: 0 when there is no row. */
function firstTotal(rows: Row[]): int {
  return rows[0]?.total ?? 0;
}

class Directory {
  private customers: Customer[] = [];

  constructor(customers: Customer[]) {
    this.customers = customers;
  }

  /** The name of a customer in capitals, or "?". */
  shout(id: int): string {
    return this.customers.find(c => c.id === id)?.name.toUpperCase() ?? "?";
  }

  /** The number of tags of the first customer. */
  firstTags(): int {
    return this.customers[0]?.tags.length ?? 0;
  }

  add(customer: Customer, notify?: (name: string) => void): void {
    this.customers.push(customer);
    // Only when a listener is given.
    notify?.(customer.name);
  }
}

const ada: Customer = { id: 1, name: "Ada", address: { city: "Lyon", zip: "69001" }, tags: ["vip"] };
const bob: Customer = { id: 2, name: "Bob", tags: [] };

console.log(city(ada), city(bob), city(undefined));
console.log(zip(ada), zip(bob));
console.log(firstTotal([{ total: 42 }]), firstTotal([]));

let directory = new Directory([ada, bob]);
console.log(directory.shout(1), directory.shout(9), directory.firstTags());
directory.add({ id: 3, name: "Cy", tags: [] }, name => console.log("added", name));
directory.add({ id: 4, name: "Di", tags: [] });

// The same test as `bob.address !== undefined && bob.address.city === "Lyon"`.
console.log(ada.address?.city === "Lyon", bob.address?.city === "Lyon");
const cities = [ada, bob].map(c => c.address?.city.toLowerCase() ?? "none");
console.log(cities.join(", "));
