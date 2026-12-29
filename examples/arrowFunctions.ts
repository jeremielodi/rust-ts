// Arrow functions declared at the top level: the ones that functions call become Rust functions.

const two = (n: int): string => String(n).padStart(2, "0");

// The type of the result comes from the body.
const minutes = (hours: int, rest: int) => hours * 60 + rest;

const greet = (name: string, loud?: boolean, mark = "!"): string => (loud ? name.toUpperCase() : name) + mark;

const total = (...prices: int[]): int => prices.reduce((sum, price) => sum + price, 0);

const load = async (id: int): Promise<string> => {
  await new Promise(resolve => setTimeout(resolve, 5));
  return `user ${id}`;
};

const print = (label: string, value: string): void => console.log(`${label}: ${value}`);

function clock(hours: int, rest: int): string {
  return two(hours) + ":" + two(rest);
}

async function report(): Promise<void> {
  print("clock", clock(7, 5));
  print("minutes", String(minutes(2, 15)));
  print("greet", [greet("ada"), greet("bob", true), greet("cy", false, "?")].join(" "));
  print("total", String(total(5, 10, 15)));
  print("load", await load(3));
  print("text", [1, 2, 3].map(String).join("-") + String(true) + String(2.5));
}

export async function main(): Promise<void> {
  await report();
}
