// Types of P7-4 (sync.ts): `RwLock<T>`, `Sender<T>`, `Receiver<T>` and the atomics.
// Kept apart from sync.ts, so types.ts can load it without the code generator.

import { renderType, ty, type Ty } from "./types.js";

/** Atomic class → the type of its value. */
export const ATOMICS: Record<string, string> = { AtomicI32: "i32", AtomicI64: "i64", AtomicUsize: "usize", AtomicBool: "bool" };

export const isAtomic = (t: Ty): boolean => Object.hasOwn(ATOMICS, t.name);

/** Synchronization primitives and the thread-local UnsafeCell. */
export function isSyncType(t: Ty): boolean {
  return ["RwLock", "SpinLock", "UnsafeCell", "Sender", "Receiver"].includes(t.name) || isAtomic(t);
}

/** Names of the types of this module. */
export function isSyncName(name: string): boolean {
  return isSyncType(ty(name));
}

/** The type written in the source: `RwLock<T>`, `Sender<T>`, `Receiver<T>` or an atomic. */
export function resolveSyncType(name: string, args: Ty[], fail: (message: string) => never): Ty | undefined {
  if (["RwLock", "SpinLock", "UnsafeCell", "Sender", "Receiver"].includes(name)) {
    if (args.length !== 1) fail(`\`${name}\` expects 1 type argument(s), ${args.length} given`);
    return ty(name, args[0]!);
  }
  if (Object.hasOwn(ATOMICS, name)) {
    if (args.length) fail(`\`${name}\` takes no type arguments`);
    return ty(name);
  }
  return undefined;
}

export function renderSyncType(t: Ty, uses?: Set<string>): string | undefined {
  const inner = (): string => renderType(t.args[0] ?? ty("_"), uses);
  if (t.name === "UnsafeCell") return `core::cell::UnsafeCell<${inner()}>`;
  if (t.name === "SpinLock") {
    uses?.add("use std::sync::Arc;");
    return `Arc<spin::Mutex<${inner()}>>`;
  }
  if (t.name === "RwLock") {
    uses?.add("use std::sync::Arc;");
    uses?.add("use std::sync::RwLock;");
    return `Arc<RwLock<${inner()}>>`;
  }
  if (t.name === "Sender" || t.name === "Receiver") {
    uses?.add("use std::sync::mpsc;");
    return `mpsc::${t.name}<${inner()}>`;
  }
  if (isAtomic(t)) {
    uses?.add("use std::sync::Arc;");
    uses?.add(`use std::sync::atomic::${t.name};`);
    return `Arc<${t.name}>`;
  }
  return undefined;
}
