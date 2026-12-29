// P7-4: channels, RwLock and atomics, shared between threads like Mutex.
//   const [tx, rx] = channel<int>()  → let (tx, rx) = mpsc::channel::<i32>();
//   new RwLock(v)                    → Arc::new(RwLock::new(v))
//   new AtomicI32(0)                 → Arc::new(AtomicI32::new(0)), SeqCst by default

import type { CallExpr, ForOfStmt, MemberExpr, NewExpr } from "../ast.js";
import { fail, rustName, type Ctx, type FnSig } from "./context.js";
import { checkFieldValue, emitExpr, emitOwned, inferType } from "./expr.js";
import type { IterSource } from "./iteration.js";
import { emitLocked, emitMutexCall, lockedSet } from "./threads.js";
import { varOf } from "./unions.js";
import { UNIT, UNKNOWN, containsTrait, isCopy, isKnown, isInt, renderType, resolveType, ty, type Ty } from "./types.js";
import { requireBound } from "./generics.js";

import { ATOMICS, isAtomic, isSyncType } from "./syncTypes.js";
export { isSyncType } from "./syncTypes.js";

// ---------- creation ----------

export function isSyncNew(e: NewExpr, ctx: Ctx): boolean {
  return (["RwLock", "SpinLock", "UnsafeCell"].includes(e.className) || Object.hasOwn(ATOMICS, e.className)) && !ctx.types.has(e.className);
}

export function syncNewType(e: NewExpr, ctx: Ctx): Ty {
  if (Object.hasOwn(ATOMICS, e.className)) return ty(e.className);
  if (e.typeArgs?.length === 1) return ty(e.className, resolveType(e.typeArgs[0]!, ctx.types));
  return ty(e.className, e.args[0] ? inferType(e.args[0], ctx) : UNKNOWN);
}

/** `new RwLock(v)` → `Arc::new(RwLock::new(v))`; `new AtomicI32(0)` → `Arc::new(AtomicI32::new(0))`. */
export function emitSyncNew(e: NewExpr, ctx: Ctx): string {
  const t = syncNewType(e, ctx);
  const example = !isAtomic(t) ? `new ${e.className}<int>(0)` : `new ${e.className}(${e.className === "AtomicBool" ? "false" : "0"})`;
  if (isAtomic(t) && e.typeArgs?.length) fail(`\`${e.className}\` takes no type arguments`, e.pos, example);
  if (e.typeArgs && e.typeArgs.length > 1) fail(e.className + " expects one type argument", e.pos, example);
  if (e.args.length !== 1) fail(`\`new ${e.className}\` expects the initial value`, e.pos, example);
  const value = isAtomic(t) ? ty(ATOMICS[t.name]!) : t.args[0]!;
  if (!isKnown(value)) fail("the type of this " + e.className + " is unknown", e.pos, example);
  if (isSyncType(value) || value.name === "Mutex" || value.name === "JoinHandle")
    fail(`a ${e.className} cannot contain a lock, an atomic, a channel or a thread handle`, e.pos);
  checkFieldValue(e.args[0]!, value, `the value of the ${e.className}`, ctx);
  renderType(t, ctx.uses);
  if (t.name === "UnsafeCell") {
    if (!isCopy(value)) fail("UnsafeCell requires Copy values", e.pos);
    return `core::cell::UnsafeCell::new(${emitOwned(e.args[0]!, ctx, value)})`;
  }
  if (t.name === "SpinLock") {
    ctx.features.add("spin");
    return `Arc::new(spin::Mutex::new(${emitOwned(e.args[0]!, ctx, value)}))`;
  }
  return `Arc::new(${e.className}::new(${emitOwned(e.args[0]!, ctx, value)}))`;
}

/** `channel<T>()`, unless the file declares its own `channel`. */
export function isChannelCall(e: CallExpr, ctx: Ctx): boolean {
  return e.callee.kind === "Identifier" && e.callee.name === "channel" && ctx.unbound("channel");
}

function channelItem(e: CallExpr, ctx: Ctx): Ty {
  if (e.args.length) fail("`channel` takes no arguments", e.pos, "const [tx, rx] = channel<int>();");
  if (e.typeArgs?.length !== 1) fail("`channel` needs the type of its messages", e.pos, "const [tx, rx] = channel<int>();");
  return resolveType(e.typeArgs[0]!, ctx.types);
}

export function channelSig(e: CallExpr, ctx: Ctx): FnSig {
  const item = channelItem(e, ctx);
  return { params: [], ret: ty("Tuple", ty("Sender", item), ty("Receiver", item)) };
}

export function emitChannel(e: CallExpr, ctx: Ctx): string {
  const item = channelItem(e, ctx);
  if (containsTrait(item) || isSyncType(item) || item.name === "JoinHandle")
    fail("the messages of a channel are plain values", e.pos);
  ctx.uses.add("use std::sync::mpsc;");
  return `mpsc::channel::<${renderType(item, ctx.uses)}>()`;
}

// ---------- methods ----------

const ATOMIC_INT_METHODS = ["fetchAdd", "fetchSub", "fetchMax", "fetchMin"];

export function syncMethodSig(e: CallExpr, c: MemberExpr, t: Ty, ctx: Ctx): FnSig | undefined {
  const inner = t.args[0] ?? UNKNOWN;
  if (t.name === "UnsafeCell") return { params: [], ret: c.property === "read" ? inner : UNIT };
  if (t.name === "RwLock" || t.name === "SpinLock") {
    switch (c.property) {
      case "get": return { params: [], ret: inner };
      case "set": case "update": return { params: [], ret: UNIT };
      case "read": case "write": case "lock": {
        const arrow = e.args[0];
        if (arrow?.kind !== "ArrowExpr") return { params: [], ret: UNKNOWN };
        return { params: [], ret: lockedType(arrow, inner, ctx) };
      }
    }
    return undefined;
  }
  if (t.name === "Sender") return ["send", "close"].includes(c.property) ? { params: [], ret: UNIT } : undefined;
  if (t.name === "Receiver") return ["recv", "tryRecv"].includes(c.property) ? { params: [], ret: ty("Option", inner) } : undefined;
  if (isAtomic(t)) {
    const value = ty(ATOMICS[t.name]!);
    if (c.property === "store") return { params: [], ret: UNIT };
    if (["load", "swap"].includes(c.property) || ATOMIC_INT_METHODS.includes(c.property)) return { params: [], ret: value };
    if (c.property === "compareExchange") return { params: [], ret: ty("Result", value, value) };
  }
  return undefined;
}

function lockedType(arrow: import("../ast.js").ArrowExpr, inner: Ty, ctx: Ctx): Ty {
  ctx.pushScope();
  try {
    const p = arrow.params[0];
    if (p) ctx.declare(p.name, { rustName: rustName(p.name), ty: inner, mutable: false, ...(!isCopy(inner) && { mode: "ref" as const }) });
    if (arrow.body.kind !== "Block") return inferType(arrow.body, ctx);
    const last = arrow.body.body.at(-1);
    return last?.kind === "ReturnStmt" && last.value ? inferType(last.value, ctx) : UNIT;
  } finally {
    ctx.popScope();
  }
}

/** Whether the call moves its receiver: `tx.close()` drops the sender. */
export function syncConsumes(t: Ty, method: string): boolean {
  return t.name === "Sender" && method === "close";
}

function available(t: Ty): string {
  if (t.name === "RwLock") return "get, set, update, read, write";
  if (t.name === "Sender") return "send, close";
  if (t.name === "Receiver") return "recv, tryRecv, or for...of";
  return t.name === "AtomicBool" ? "load, store, swap, compareExchange" : "load, store, swap, compareExchange, " + ATOMIC_INT_METHODS.join(", ");
}

export function emitSyncCall(e: CallExpr, c: MemberExpr, recv: string, t: Ty, ctx: Ctx): string {
  if (t.name === "SpinLock") return emitMutexCall(e, c, recv, t, ctx);
  if (t.name === "UnsafeCell") {
    if (!ctx.unsafeBlock) fail("UnsafeCell access requires an explicit unsafe block", e.pos);
    const inner = t.args[0]!;
    if (!isCopy(inner)) fail("UnsafeCell requires Copy values", e.pos);
    if (c.property === "read" && !e.args.length) return `core::ptr::read(${recv}.get())`;
    if (c.property === "write" && e.args.length === 1) {
      checkFieldValue(e.args[0]!, inner, "UnsafeCell.write", ctx);
      return `core::ptr::write(${recv}.get(), ${emitOwned(e.args[0]!, ctx, inner)})`;
    }
    fail("expected UnsafeCell.read() or UnsafeCell.write(value)", e.pos);
  }
  const unknown = (): never => fail(`\`${t.name}\` has no method \`${c.property}\``, c.pos, "available methods: " + available(t));
  const arity = (n: number, usage: string): void => {
    if (e.args.length !== n) fail(`\`${c.property}\` expects ${n} argument(s), ${e.args.length} given`, e.pos, usage);
  };
  const inner = t.args[0] ?? UNKNOWN;
  if (t.name === "RwLock") {
    switch (c.property) {
      case "get":
        arity(0, "lock.get()");
        if (containsTrait(inner)) fail("cannot copy a trait object out of a RwLock", c.pos);
        requireBound(inner, "Clone", ctx);
        const snapshot = isCopy(inner) ? `*${recv}.read().unwrap()` : `${recv}.read().unwrap().clone()`;
        return `{ let snapshot = ${snapshot}; snapshot }`;
      case "set": {
        arity(1, "lock.set(value)");
        if (ctx.discarded !== e) fail("`set` returns nothing", e.pos, "write it as a statement: lock.set(value);");
        checkFieldValue(e.args[0]!, inner, "the value of RwLock.set", ctx);
        return lockedSet(e.args[0]!, `${recv}.write().unwrap()`, inner, ctx);
      }
      case "update": case "write":
        return emitLocked(e, c, `${recv}.write().unwrap()`, inner, ctx);
      case "read": {
        const param = e.args[0]?.kind === "ArrowExpr" ? e.args[0].params[0] : undefined;
        if (param && ctx.mutated.has(param))
          fail("`read` cannot modify the value", c.pos, "use write(...) to change it in place");
        return emitLocked(e, c, `${recv}.read().unwrap()`, inner, ctx);
      }
    }
    return unknown();
  }
  if (t.name === "Sender") {
    if (c.property === "send") {
      arity(1, "tx.send(value)");
      checkFieldValue(e.args[0]!, inner, "the message", ctx);
      return `${recv}.send(${emitOwned(e.args[0]!, ctx, inner)}).unwrap()`;
    }
    if (c.property === "close") {
      arity(0, "tx.close()");
      const tx = c.object;
      const v = tx.kind === "Identifier" ? varOf(tx, ctx) : undefined;
      if (!v || v.mode === "ref" || v.mode === "mut")
        fail("`close` needs the sender itself", c.pos, "close the local variable that holds the sender");
      if (ctx.reused.has(tx)) fail(`\`${tx.kind === "Identifier" ? tx.name : "the sender"}\` is used after close`, c.pos, "send every message before close()");
      return `drop(${emitExpr(tx, ctx)})`;
    }
    return unknown();
  }
  if (t.name === "Receiver") {
    if (c.property === "recv") { arity(0, "rx.recv()"); return `${recv}.recv().ok()`; }
    if (c.property === "tryRecv") { arity(0, "rx.tryRecv()"); return `${recv}.try_recv().ok()`; }
    return unknown();
  }
  // Omitted orders preserve the original sequentially consistent API.
  const value = ty(ATOMICS[t.name]!);
  const cas = c.property === "compareExchange";
  const base = cas ? 2 : c.property === "load" ? 0 : 1;
  if (e.args.length < base || e.args.length > base + (cas ? 2 : 1))
    fail("invalid argument count for " + c.property, e.pos);
  const order = ordering(e.args[base], c.property);
  const failure = cas ? ordering(e.args[3], "failure",
    order === "Ordering::Release" ? "Ordering::Relaxed" : order === "Ordering::AcqRel" ? "Ordering::Acquire" : order) : "";
  ctx.uses.add("use std::sync::atomic::Ordering;");
  const arg = (i: number): string => {
    checkFieldValue(e.args[i]!, value, `the value of ${t.name}.${c.property}`, ctx);
    return emitOwned(e.args[i]!, ctx, value);
  };
  switch (c.property) {
    case "load": return `${recv}.load(${order})`;
    case "store": return `${recv}.store(${arg(0)}, ${order})`;
    case "swap": return `${recv}.swap(${arg(0)}, ${order})`;
    case "compareExchange":
      return `${recv}.compare_exchange(${arg(0)}, ${arg(1)}, ${order}, ${failure})`;
  }
  if (ATOMIC_INT_METHODS.includes(c.property)) {
    if (!isInt(value)) unknown();
    return `${recv}.${c.property.replace(/[A-Z]/g, m => "_" + m.toLowerCase())}(${arg(0)}, ${order})`;
  }
  return unknown();
}

function ordering(arg: CallExpr["args"][number] | undefined, op: string, fallback = "Ordering::SeqCst"): string {
  if (!arg) return fallback;
  const order = arg.kind === "Literal" && arg.litKind === "string" ? String(arg.value) : "";
  if (!["Relaxed", "Acquire", "Release", "AcqRel", "SeqCst"].includes(order) ||
      ((op === "load" || op === "failure") && ["Release", "AcqRel"].includes(order)) ||
      (op === "store" && ["Acquire", "AcqRel"].includes(order)) ||
      (op === "fence" && order === "Relaxed"))
    fail("invalid memory ordering for " + op, arg.pos);
  return "Ordering::" + order;
}

export function emitFence(e: CallExpr, ctx: Ctx): string {
  if (e.args.length !== 1 || e.typeArgs || e.awaited) fail("expected atomicFence(order)", e.pos);
  ctx.uses.add("use std::sync::atomic::Ordering;");
  return `std::sync::atomic::fence(${ordering(e.args[0], "fence")})`;
}

// ---------- for...of over a Receiver ----------

/** `for (const v of rx)` gives each message until every sender is closed. */
export function receiverSource(t: Ty, e: import("../ast.js").Expr): IterSource | undefined {
  return t.name === "Receiver" ? { kind: "channel", collection: e, type: t, item: t.args[0] ?? UNKNOWN } : undefined;
}

/** The loop owns each message: `for v in rx.iter()`. */
export function receiverHeader(s: ForOfStmt, source: IterSource, recv: string, ctx: Ctx): string {
  if (s.pattern) fail("destructure each message inside the loop", s.pos, "for (const m of rx) { const [a, b] = m; ... }");
  const rn = rustName(s.name);
  const mutated = ctx.mutated.has(s);
  ctx.declare(s.name, { rustName: rn, ty: source.item, mutable: s.mutable });
  return `for ${mutated ? "mut " : ""}${rn} in ${recv}.iter()`;
}

/** Messages for print errors. */
export function syncPrintError(t: Ty): [string, string] {
  if (t.name === "SpinLock") return ["a SpinLock cannot be printed", "print its value: lock.get()"];
  if (t.name === "UnsafeCell") return ["an UnsafeCell cannot be printed", "read its value in a documented unsafe block"];
  if (isAtomic(t)) return [`an ${t.name} cannot be printed`, "print its value: n.load()"];
  if (t.name === "RwLock") return ["a RwLock cannot be printed", "print the value it holds: lock.get()"];
  return [`a ${t.name} cannot be printed`, t.name === "Receiver" ? "print the messages: for (const m of rx) console.log(m)" : "print the values you send"];
}

