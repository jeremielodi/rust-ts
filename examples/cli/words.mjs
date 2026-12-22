// Node entry point for the same TypeScript main that rust-ts invokes automatically.
import { main } from "./words.ts";

try {
  await main();
} catch (error) {
  if (error instanceof SyntaxError) console.error("error: invalid JSON");
  else if (error?.code) console.error("error: cannot read file");
  else throw error;
  process.exitCode = 1;
}
