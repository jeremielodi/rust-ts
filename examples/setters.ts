// set balance(value): an assignment that runs code.

class Account {
  private cents: int = 0;
  private label: string = "";
  readonly changes: string[] = [];

  // The assignments of the constructor go through the setters.
  constructor(owner: string, balance: int) {
    this.owner = owner;
    this.balance = balance;
  }

  get owner(): string {
    return this.label;
  }

  set owner(name: string) {
    this.label = name.trim();
  }

  get balance(): int {
    return this.cents;
  }

  // A balance is never negative.
  set balance(value: int) {
    if (value < 0) throw new RangeError(`not enough money: ${value}`);
    this.cents = value;
    this.changes.push(`${this.owner}: ${value}`);
  }
}

let account = new Account("  Ann ", 100);
account.balance += 50;
account.balance -= 20;
account.owner = "Ann B.";

try {
  account.balance -= 500;
} catch (e) {
  console.log((e as Error).message);
}

console.log(account.owner, account.balance);
console.log(account.changes.join(", "));
