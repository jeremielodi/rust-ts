// The synchronous functions of node:fs: they compile to std::fs, with the errors of Node.js.
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

interface Failure extends Error { code?: string }

interface Settings { port: int; tags: string[] }

const folder = join(tmpdir(), "rust-ts-file-system");
const path = join(folder, "settings.json");

// The settings of the file, or the default ones.
function load(): Settings {
  if (!fs.existsSync(path)) return { port: 8080, tags: [] };
  const settings: Settings = JSON.parse(fs.readFileSync(path, "utf8"));
  return settings;
}

// The length of a file, or -1 when there is no such file.
function lengthOf(file: string): int {
  try {
    return fs.readFileSync(file).length;
  } catch (error) {
    const failure = error as Failure;
    if (failure.code === "ENOENT") return -1;
    throw error;
  }
}

fs.mkdirSync(folder, { recursive: true });

let settings = load();
settings.tags.push("first");
fs.writeFileSync(path, JSON.stringify(settings));
console.log(load().port, load().tags.join());

const log = join(folder, "log.txt");
fs.appendFileSync(log, "started\n");
fs.appendFileSync(log, "stopped\n");
fs.renameSync(log, join(folder, "old.txt"));

for (const name of fs.readdirSync(folder)) {
  const stats = fs.statSync(join(folder, name));
  if (stats.isFile()) console.log(`${name}: ${stats.size} bytes`);
}
console.log(lengthOf(path), lengthOf(log));

fs.unlinkSync(path);
fs.unlinkSync(join(folder, "old.txt"));
