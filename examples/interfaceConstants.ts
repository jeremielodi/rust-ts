// Interfaces in module constants, `this` given as an interface, and callbacks that receive one.

interface Greeter {
  greet(name: string): string;
}

class Polite implements Greeter {
  greet(name: string): string {
    return `Good morning, ${name}`;
  }
}

class Short implements Greeter {
  greet(name: string): string {
    return `Hi ${name}`;
  }
}

function choose(polite: boolean): Greeter {
  return polite ? new Polite() : new Short();
}

// The functions read these values: the Rust trait is `Greeter: Send + Sync`.
const DEFAULT = choose(true);
const ALL: Greeter[] = [new Short(), new Polite()];

function welcome(greeter: Greeter, name: string): string {
  return greeter.greet(name) + "!";
}

function welcomeAll(name: string): string {
  return ALL.map((greeter) => welcome(greeter, name)).join(" / ");
}

function welcomeDefault(name: string): string {
  return welcome(DEFAULT, name);
}

abstract class Account {
  abstract owner(): string;

  // `this` is an Account here, of a class that the method does not know.
  summary(): string {
    return describe(this);
  }
}

class Personal extends Account {
  constructor() {
    super();
  }

  owner(): string {
    return "Ada";
  }
}

class Company extends Account {
  constructor() {
    super();
  }

  owner(): string {
    return "Acme";
  }
}

function describe(account: Account): string {
  return `account of ${account.owner()}`;
}

const accounts: Account[] = [new Personal(), new Company()];
// A local function whose parameter is an interface.
const initial = (account: Account): string => account.owner().slice(0, 1);

console.log(welcomeDefault("Ada"));
console.log(welcomeAll("Bob"));
console.log(accounts.map((account) => account.summary()).join(", "));
console.log(initial(accounts[0]), initial(new Company()));
