import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

interface Document {
  displayName: string;
  text: string;
}

export async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.error("usage: words <file.json>");
    return;
  }
  const source = await readFile(resolve(args[0]), "utf8");
  const document: Document = JSON.parse(source);
  const words = document.text.split(" ").filter(word => word.length > 0);
  console.log(document.displayName, words.length);
}
