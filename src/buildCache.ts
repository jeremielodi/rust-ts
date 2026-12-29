import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { cpus, homedir } from "node:os";
import { join } from "node:path";

const compilerVersion: string = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

function hash(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

/**
 * Runs a Cargo build in the target directory shared by rust-ts builds: the
 * dependencies (Tokio, Axum, SQLx...) compile once. One build at a time, also
 * across processes, so that each copies its own executable out of the target.
 */
export function withCargoTarget<T>(build: (target: string) => T): T {
  const dir = join(homedir(), ".cache", "rust-ts", "cargo-v1");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const lock = join(dir, "lock");
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (let refused = 0; ;) {
    try {
      mkdirSync(lock);
      break;
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      // Windows refuses the name for a moment while another process removes the lock.
      if (code === "EPERM" && process.platform === "win32" && ++refused <= 25) {
        Atomics.wait(pause, 0, 0, 200);
        continue;
      }
      if (code !== "EEXIST") throw error;
      if (staleLock(lock)) rmSync(lock, { recursive: true, force: true });
      else Atomics.wait(pause, 0, 0, 200);
    }
  }
  try {
    writeFileSync(join(lock, "pid"), String(process.pid));
    return build(join(dir, "target"));
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

/** A lock left by a process that ended, or older than an hour. */
function staleLock(lock: string): boolean {
  try {
    if (Date.now() - statSync(lock).mtimeMs > 3600_000) return true;
    const pid = Number(readFileSync(join(lock, "pid"), "utf8"));
    if (!pid) return false;
    process.kill(pid, 0);
    return false;
  } catch (error) {
    // ESRCH: no such process. A lock without its pid file yet is being taken.
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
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
