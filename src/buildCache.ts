import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, homedir } from "node:os";
import { join } from "node:path";

const compilerVersion: string = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

function hash(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

// Keep receipts outside the project: an executable and a matching file from a
// downloaded project are not evidence that this user compiled the program.
export function buildCache(rust: string, exe: string, args: string[], native: boolean) {
  const version = spawnSync("rustc", ["-vV"], { encoding: "utf8" });
  if (version.status !== 0) return;
  const dir = join(homedir(), ".cache", "rust-ts", "build-v1");
  const receipt = join(dir, hash(exe));
  const key = hash(JSON.stringify([compilerVersion, rust, args, version.stdout, native && cpus()[0]?.model]));
  const fingerprint = () => key + " " + hash(readFileSync(exe));
  let hit = false;
  try {
    const saved = readFileSync(receipt, "utf8");
    hit = saved.startsWith(key + " ") && saved === fingerprint();
  } catch {
    // Missing or unreadable cache entries always trigger compilation.
  }
  return {
    hit,
    save() {
      try {
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        writeFileSync(receipt, fingerprint(), { mode: 0o600 });
      } catch {
        // The binary is still usable if the cache is read-only.
      }
    },
  };
}
