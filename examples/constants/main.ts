// Module constants: the settings of config.ts and the model of models/books.ts are
// created at startup, in the order in which Node.js evaluates the modules.
// Node.js: node --import tsx examples/async/run.mjs examples/constants/main.ts
// Native:  rust-ts run examples/constants/main.ts
import books from "./models/books";

const separator = ", ";

async function report(): Promise<string> {
  const page = await books.firstPage();
  return page.map(b => b.title).join(separator);
}

export async function main(): Promise<void> {
  console.log(books.label());
  console.log(await report());
  const classics = await books.classics();
  console.log(`classics: ${classics.length}`);
}
