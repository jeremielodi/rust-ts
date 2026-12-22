import { Buffer } from "node:buffer";
import { readFile } from "node:fs/promises";

export async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.error("usage: bytes <file>");
    return;
  }
  const bytes: Buffer = await readFile(args[0]);
  console.log(bytes.length, bytes.toString("hex"));
}
