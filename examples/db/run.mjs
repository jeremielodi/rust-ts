// Node entry point: runs the main of an example, as rust-ts does automatically.
// node --import tsx examples/db/run.mjs examples/db/books.ts <url>
import { pathToFileURL } from "node:url";

const [file] = process.argv.splice(2, 1);
const { main } = await import(pathToFileURL(file).href);
await main();
