// The lock of the Cargo builds (src/buildLock.ts): one left behind is removed, that of a build
// that runs never is.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { ownLock, removeStaleLock } from "../src/buildLock.js";

let dir = "", lock = "", cleaning = "";
/** A process that has ended. */
const dead = String(spawnSync(process.execPath, ["-e", ""]).pid);
const held = (pid?: string): void => { mkdirSync(lock); if (pid !== undefined) writeFileSync(join(lock, "pid"), pid); };
const old = (path: string, seconds: number): void => { const t = Date.now() / 1000 - seconds; utimesSync(path, t, t); };

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-lock-")); lock = join(dir, "lock"); cleaning = lock + "-cleaning"; });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it("removes the lock of a process that ended", () => {
  held(dead);
  expect(removeStaleLock(lock)).toBe(true);
  expect(existsSync(lock)).toBe(false);
  expect(existsSync(cleaning)).toBe(false);
});

it("keeps the lock of a build that runs", () => {
  held();
  expect(removeStaleLock(lock)).toBe(false); // being taken: no pid yet
  ownLock(lock);
  expect(removeStaleLock(lock)).toBe(false);
  expect(existsSync(lock)).toBe(true);
});

it("does nothing when the lock was released meanwhile", () => {
  expect(removeStaleLock(lock)).toBe(false);
});

it("lets one process clean at a time", () => {
  held(dead);
  mkdirSync(cleaning);
  expect(removeStaleLock(lock)).toBe(false);
  expect(existsSync(lock)).toBe(true);
  // The process that cleaned has ended: forgotten after a minute.
  old(cleaning, 120);
  expect(removeStaleLock(lock)).toBe(false);
  expect(removeStaleLock(lock)).toBe(true);
});

it("removes a lock older than an hour", () => {
  held(String(process.pid));
  old(lock, 2 * 3600);
  expect(removeStaleLock(lock)).toBe(true);
});
