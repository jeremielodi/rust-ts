// Runs the main function that an example exports: node examples/async/run.mjs <file.ts>
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const [file] = process.argv.splice(2, 1);
const program = await import(pathToFileURL(resolve(file)).href);
await program.main();
