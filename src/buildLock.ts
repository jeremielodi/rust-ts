// The lock of the Cargo builds: a folder that holds the pid of its owner.
//
// A process that ends without releasing its lock (Ctrl+C) leaves it behind, and the next build
// takes it away. That must never remove the lock of a build that runs: between the moment a pid is
// read and the moment it is found dead, its owner may have released the lock, and another build
// may have taken it. So one process cleans at a time, and it reads the pid again before removing:
// a dead owner no longer releases anything, and nobody else cleans.
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const HOUR = 3600_000;
const age = (path: string): number => Date.now() - statSync(path).mtimeMs;
const owner = (lock: string): string => readFileSync(join(lock, "pid"), "utf8");

function ended(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}

/** Left by a process that ended, or older than an hour. A lock without its pid yet is being taken. */
function stale(lock: string): boolean {
  try {
    if (age(lock) > HOUR) return true;
    const pid = owner(lock);
    return Number(pid) > 0 && ended(Number(pid)) && owner(lock) === pid;
  } catch {
    return false; // released meanwhile
  }
}

export function ownLock(lock: string): void {
  writeFileSync(join(lock, "pid"), String(process.pid));
}

/** Removes a lock that its owner left behind. */
export function removeStaleLock(lock: string): boolean {
  if (!stale(lock)) return false;
  const cleaning = lock + "-cleaning";
  try {
    mkdirSync(cleaning);
  } catch {
    // Another process cleans; one that ended while it did so is forgotten after a minute.
    try { if (age(cleaning) > 60_000) rmSync(cleaning, { recursive: true, force: true }); } catch { /* done */ }
    return false;
  }
  try {
    if (!stale(lock)) return false;
    rmSync(lock, { recursive: true, force: true });
    return true;
  } finally {
    rmSync(cleaning, { recursive: true, force: true });
  }
}
