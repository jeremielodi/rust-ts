// try/catch as in Node.js: the errors of JSON.parse, readFile, fetch and throw reach
// the catch block with the same name and message. Only the functions whose errors can
// reach a try change in Rust: they return a Result, and `?` passes their errors on.
//
// usage: config <config.json> <url>...

import { readFile } from "node:fs/promises";

interface Config {
  name: string;
  retries: int;
}

/** Decodes a configuration and checks it. */
function parseConfig(text: string): Config {
  const config: Config = JSON.parse(text);
  if (config.retries < 0) {
    throw new RangeError("retries must not be negative, got " + config.retries);
  }
  return config;
}

async function loadConfig(path: string): Promise<Config> {
  const text = await readFile(path, "utf8");
  return parseConfig(text);
}

/** The name in the configuration served at `url`, or why it is unavailable. */
async function remoteName(url: string): Promise<string> {
  try {
    const response = await fetch(url);
    const config: Config = await response.json();
    return config.name;
  } catch (e) {
    return "unavailable (" + String(e) + ")";
  } finally {
    console.log("asked " + url);
  }
}

export async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const samples: string[] = ['{"name": "api", "retries": 3}', '{"name": "api", "retries": -1}', '{"name": "api",',
    "[1, 2, 3, 4, 5, x, 6, 7, 8, 9, 10]"];
  for (const text of samples) {
    try {
      const config = parseConfig(text);
      console.log("ok:", config.name, config.retries);
    } catch (e) {
      if (e instanceof SyntaxError) console.log("invalid JSON:", (e as Error).message);
      else console.log("rejected:", String(e));
    }
  }
  for (const path of [args[0], args[0] + ".missing"]) {
    try {
      const config = await loadConfig(path);
      console.log("loaded:", config.name);
    } catch (e) {
      console.log("cannot load:", (e as Error).message);
    }
  }
  for (const url of args.slice(1)) {
    console.log(await remoteName(url));
  }
  // Without a try, an error ends the program, as it does outside a try.
  const config = parseConfig(samples[0]);
  console.log("done:", config.name);
}
