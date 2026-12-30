// Threads: `spawn(() => ...)` → `thread::spawn(move || ...)`, `h.join()` → `h.join().unwrap()`,
// and `Mutex<T>` → `Arc<Mutex<T>>` shared between threads (`get`, `set`, `update`, `lock`).

import type { ArrowExpr, CallExpr, Expr, MemberExpr, NewExpr } from "../ast.js";
import { requireBound } from "./generics.js";
import { fail, rustName, type Ctx, type FnSig, type VarInfo } from "./context.js";
import { callbackType, checkFieldValue, emitAssign, emitClosure, emitExpr, emitOwned, inferType } from "./expr.js";
import { varOf } from "./unions.js";
import { isSyncType } from "./syncTypes.js";
import { isThreadLocal } from "./sharedTypes.js";
import { holdsStored } from "./storedFunctions.js";
import { UNIT, UNKNOWN, containsTrait, isCopy, isKnown, isString, renderType, resolveType, ty, type Ty } from "./types.js";

/** Values that cannot be printed, compared or stored in a struct yet. */
export const isThreadType = (t: Ty): boolean => t.name === "Mutex" || t.name === "JoinHandle" || isSyncType(t) || t.args.some(isThreadType);

/** What the ownership pass learns about a `spawn` call. */
export interface SpawnInfo {
  /** Variables still used after the call. */
  live: Set<string>;
  /** Variables declared outside the loop that contains the call (used again by the next iteration). */
  crossing: Set<string>;
}

/** `spawn(...)`, unless the file declares its own `spawn`. */
export function isSpawn(e: CallExpr, ctx: Ctx): boolean {
  return e.callee.kind === "Identifier" && e.callee.name === "spawn" && ctx.unbound("spawn");
}

/** `new Mutex(v)`, unless the file declares its own `Mutex`. */
export function isMutexNew(e: NewExpr, ctx: Ctx): boolean {
  return e.className === "Mutex" && !ctx.types.has("Mutex");
}

export function mutexNewType(e: NewExpr, ctx: Ctx): Ty {
  if (e.typeArgs?.length === 1) return ty("Mutex", resolveType(e.typeArgs[0]!, ctx.types));
  return ty("Mutex", e.args[0] ? inferType(e.args[0], ctx) : UNKNOWN);
}

/** `new Mutex(0)` → `Arc::new(Mutex::new(0))`. */
export function emitMutexNew(e: NewExpr, ctx: Ctx): string {
  if (e.typeArgs && e.typeArgs.length !== 1) fail("`Mutex` expects one type argument", e.pos, "new Mutex<int>(0)");
  if (e.args.length !== 1) fail("`new Mutex` expects the initial value", e.pos, "new Mutex<int>(0)");
  const t = mutexNewType(e, ctx);
  const inner = t.args[0]!;
  if (!isKnown(inner)) fail("the type of this Mutex is unknown", e.pos, "new Mutex<int>(0)");
  if (isThreadType(inner)) fail("a Mutex cannot contain a Mutex or a thread handle", e.pos);
  checkFieldValue(e.args[0]!, inner, "the value of the Mutex", ctx);
  renderType(t, ctx.uses);
  return `Arc::new(Mutex::new(${emitOwned(e.args[0]!, ctx, inner)}))`;
}

function spawnBody(e: CallExpr): ArrowExpr {
  const body = e.args[0];
  if (e.args.length !== 1 || body?.kind !== "ArrowExpr")
    fail("`spawn` expects an arrow function", e.pos, "spawn(() => work(data))");
  if (body.params.length) fail("the function given to `spawn` takes no parameters", body.pos, "capture the values instead: spawn(() => work(data))");
  return body;
}

/** `spawn(() => value)` returns a `JoinHandle<T>`. */
export function spawnSig(e: CallExpr, ctx: Ctx): FnSig {
  return { params: [], ret: ty("JoinHandle", spawnResult(e, ctx)) };
}

/** Type of the thread's result: written (`spawn<int>`, `(): int =>`) or inferred from the body. */
function spawnResult(e: CallExpr, ctx: Ctx): Ty {
  const arrow = spawnBody(e);
  if (e.typeArgs?.length === 1) return resolveType(e.typeArgs[0]!, ctx.types);
  if (arrow.returnType) return resolveType(arrow.returnType, ctx.types);
  return callbackType(arrow, [], ctx, true);
}

/** Methods of `Mutex<T>` and `JoinHandle<T>`. */
export function threadMethodSig(e: CallExpr, c: MemberExpr, recvTy: Ty, ctx: Ctx): FnSig | undefined {
  const inner = recvTy.args[0] ?? UNKNOWN;
  if (recvTy.name === "JoinHandle") return c.property === "join" ? { params: [], ret: inner } : undefined;
  if (recvTy.name !== "Mutex") return undefined;
  switch (c.property) {
    case "get": return { params: [], ret: inner };
    case "set": case "update": return { params: [], ret: UNIT };
    case "lock": {
      const arrow = e.args[0];
      return { params: [], ret: arrow?.kind === "ArrowExpr" ? callbackType(arrow, [inner], ctx, true) : UNKNOWN };
    }
    default: return undefined;
  }
}

/** Every name declared inside `node` (variables, patterns, parameters). */
function declaredNames(node: unknown, names = new Set<string>()): Set<string> {
  if (!node || typeof node !== "object") return names;
  if (Array.isArray(node)) {
    for (const item of node) declaredNames(item, names);
    return names;
  }
  const n = node as { kind?: string; name?: string; params?: { name: string }[]; pattern?: unknown };
  if ((n.kind === "LetDecl" || n.kind === "ForOfStmt") && n.name) names.add(n.name);
  if (n.kind === "TryStmt" && "param" in n && typeof n.param === "string") names.add(n.param);
  if (n.kind === "ArrowExpr") n.params?.forEach(p => names.add(p.name));
  if (n.pattern && typeof n.pattern === "object") {
    const p = n.pattern as { kind: string; elems?: ({ name: string } | undefined)[]; props?: { name: string }[]; binding?: string };
    p.elems?.forEach(b => b && names.add(b.name));
    p.props?.forEach(b => names.add(b.name));
    if (typeof p.binding === "string") names.add(p.binding);
  }
  for (const [key, value] of Object.entries(node)) if (key !== "comments" && key !== "after") declaredNames(value, names);
  return names;
}

const onceArrows = new WeakSet<object>();

/** Identifier and `this` nodes inside `node`; `repeated` collects those inside a loop or a callback. */
function references(node: unknown, found: Expr[] = [], repeated?: Set<Expr>, inLoop = false): Expr[] {
  if (!node || typeof node !== "object") return found;
  if (Array.isArray(node)) {
    for (const item of node) references(item, found, repeated, inLoop);
    return found;
  }
  const n = node as Expr | { kind?: string };
  if (n.kind === "Identifier" || n.kind === "ThisExpr") {
    found.push(n as Expr);
    if (inLoop) repeated?.add(n as Expr);
  }
  // Callbacks may run many times, except those of Mutex.update / Mutex.lock (run once).
  const once = n.kind === "CallExpr" && (n as CallExpr).callee.kind === "MemberExpr" &&
    ["update", "lock", "read", "write"].includes(((n as CallExpr).callee as MemberExpr).property);
  const loop = inLoop || n.kind === "LoopStmt" || n.kind === "ForOfStmt" || (n.kind === "ArrowExpr" && !onceArrows.has(n));
  if (once) (n as CallExpr).args.forEach(arg => onceArrows.add(arg));
  for (const [key, value] of Object.entries(node)) if (key !== "comments" && key !== "after") references(value, found, repeated, loop);
  return found;
}

/**
 * `spawn(() => work(data))` → `thread::spawn(move || work(&data))`. A captured value still used
 * after the call (or by the next iteration of a loop, or only borrowed here) is cloned first;
 * a `Mutex` clone shares the same value (`Arc`).
 */
export function emitSpawn(e: CallExpr, ctx: Ctx): string {
  const arrow = spawnBody(e);
  const info = ctx.spawns.get(e);
  const local = declaredNames(arrow.body);
  const captured = new Map<string, VarInfo>();
  const repeated = new Set<Expr>();
  const refs = references(arrow.body, [], repeated);
  for (const r of refs) {
    if (r.kind === "ThisExpr") fail("a thread cannot use `this`", r.pos, "copy the fields you need into local variables before spawn");
    if (r.kind !== "Identifier" || local.has(r.name)) continue;
    const v = varOf(r, ctx);
    if (!v) continue;
    if (v.ty.name === "UnsafeCell") fail("UnsafeCell stays local to its thread", r.pos);
    if (ctx.writes.has(r)) {
      fail(`a thread cannot modify the captured variable \`${r.name}\``, r.pos,
        `share it with a Mutex: const ${r.name} = new Mutex(...); then ${r.name}.update(...) or ${r.name}.lock(...)`);
    }
    if (isThreadLocal(v.ty)) fail(`a thread cannot use \`${r.name}\`: an Rc, a Weak or a RefCell stays in its thread`, r.pos,
      "share it with Arc and Mutex: new Arc(...) for a read-only value, new Mutex(...) to change it");
    captured.set(r.name, v);
  }
  const lets: string[] = [];
  ctx.pushScope();
  try {
    for (const [name, v] of captured) {
      if (isCopy(v.ty)) continue;
      const callbacks = holdsStored(v.ty, ctx) && (v.ty.name !== "Fn" || v.ty.stored);
      if (containsTrait(v.ty) && !callbacks) fail(`a thread cannot capture the trait object \`${name}\``, arrow.pos);
      // The thread owns its value: a single use, outside loops and callbacks, moves it.
      const uses = refs.filter(r => r.kind === "Identifier" && r.name === name);
      if (uses.length === 1 && !repeated.has(uses[0]!)) ctx.reused.delete(uses[0]!);
      const borrowed = v.mode === "ref" || v.mode === "mut";
      const shared = borrowed || info?.live.has(name) || info?.crossing.has(name);
      if (!shared) continue;
      if (callbacks) fail(`a stored function cannot be shared with a thread: \`${name}\``, arrow.pos,
        "move it into one thread at its last use");
      if (v.ty.name === "JoinHandle") fail(`a thread handle cannot be shared: \`${name}\``, arrow.pos, "join it in the thread that created it");
      if (v.ty.name === "Receiver") fail(`a Receiver cannot be shared: \`${name}\``, arrow.pos, "give it to one thread, and receive every message there");
      if (v.ty.name !== "Mutex" && v.ty.name !== "Arc" && !isSyncType(v.ty)) requireBound(v.ty, "Clone", ctx);
      const copy = borrowed && isString(v.ty) ? `${v.rustName}.to_owned()` : `${v.rustName}.clone()`;
      lets.push(`let ${v.rustName} = ${copy};`);
      ctx.declare(name, { rustName: v.rustName, ty: v.ty, mutable: false });
    }
    const result = spawnResult(e, ctx);
    const closure = "move " + emitClosure(arrow, ctx, ty("Fn", result));
    ctx.uses.add("use std::thread;");
    if (!lets.length) return `thread::spawn(${closure})`;
    return `thread::spawn({\n${indent([...lets, closure].join("\n"))}\n})`;
  } finally {
    ctx.popScope();
  }
}

/** `h.join()` → `h.join().unwrap()`: consumes the handle (a panic in the thread is propagated). */
export function emitJoin(e: CallExpr, c: MemberExpr, ctx: Ctx): string {
  if (e.args.length) fail("`join` takes no arguments", e.pos);
  const h = c.object;
  if (h.kind === "Identifier") {
    const v = varOf(h, ctx);
    if (v?.mode === "ref" || v?.mode === "mut" || ctx.reused.has(h)) {
      fail(`\`${h.name}\` is joined, but it is still used afterwards`, c.pos,
        "a thread is joined once: join each handle a single time, e.g. for (const h of handles) total += h.join();");
    }
  } else if (h.kind !== "CallExpr") {
    fail("`join` needs the handle itself", c.pos, "store it in a variable first: const h = ...; h.join()");
  }
  return `${emitExpr(h, ctx)}.join().unwrap()`;
}

/**
 * `*m.lock().unwrap() = value`. A value with calls is computed first: in `m.set(m.get() + 1)`,
 * the guard of `get` would otherwise live until the end of the statement and block `set`.
 */
export function lockedSet(value: Expr, lock: string, inner: Ty, ctx: Ctx): string {
  const code = emitOwned(value, ctx, inner);
  if (value.kind === "Literal" || value.kind === "Identifier") return `*${lock} = ${code}`;
  const name = ctx.freshName("value", []);
  return `{\n    let ${name} = ${code};\n    *${lock} = ${name};\n}`;
}

function indent(code: string): string {
  return code.split("\n").map(l => (l ? "    " + l : l)).join("\n");
}

/** Mutex methods: `get()`, `set(v)`, `update(v => ...)`, `lock(v => ...)`. */
export function emitMutexCall(e: CallExpr, c: MemberExpr, recv: string, t: Ty, ctx: Ctx): string {
  const inner = t.args[0] ?? UNKNOWN;
  const lock = t.name === "SpinLock" ? `${recv}.lock()` : `${recv}.lock().unwrap()`;
  switch (c.property) {
    case "get":
      if (e.args.length) fail("`get` takes no arguments", e.pos);
      if (containsTrait(inner)) fail("cannot copy a trait object out of a Mutex", c.pos);
      requireBound(inner, "Clone", ctx);
      // End the guard before evaluating another argument, including a second get on this lock.
      const snapshot = isCopy(inner) ? `*${lock}` : `${lock}.clone()`;
      return `{ let snapshot = ${snapshot}; snapshot }`;
    case "set": {
      const [value] = e.args;
      if (e.args.length !== 1 || !value) fail("`set` expects the new value", e.pos, "m.set(value)");
      if (ctx.discarded !== e) fail("`set` returns nothing", e.pos, "write it as a statement: m.set(value);");
      checkFieldValue(value, inner, "the value of Mutex.set", ctx);
      return lockedSet(value, lock, inner, ctx);
    }
    case "update":
    case "lock":
      return emitLocked(e, c, lock, inner, ctx);
    default:
      return fail(`\`Mutex\` has no method \`${c.property}\``, c.pos, "available methods: get, set, update, lock");
  }
}

/**
 * `m.update(n => n + 1)` → `{ let mut guard = m.lock().unwrap(); let n = *guard; *guard = n + 1; }`;
 * `m.lock(xs => xs.push(1))` → the callback works on the locked value (`&mut *guard`) and gives its result.
 */
export function emitLocked(e: CallExpr, c: MemberExpr, lock: string, inner: Ty, ctx: Ctx): string {
  const arrow = e.args[0];
  const usage = c.property === "update" ? "m.update(n => n + 1)" : "m.lock(items => items.push(1))";
  if (e.args.length !== 1 || arrow?.kind !== "ArrowExpr" || arrow.params.length !== 1)
    fail(`\`${c.property}\` expects an arrow function with one parameter`, e.pos, usage);
  const param = arrow.params[0]!;
  if (param.type && renderType(resolveType(param.type, ctx.types)) !== renderType(inner))
    fail(`mismatched parameter type, expected type: ${renderType(inner)}`, param.pos);
  if (containsTrait(inner)) fail("a Mutex of trait objects is not supported", c.pos);
  const update = c.property === "update";
  // A statement (`m.lock(...);`): the callback's value, if any, is dropped.
  const statement = ctx.discarded === e;
  const guard = ctx.freshName("guard", [...declaredNames(arrow.body), rustName(param.name)]);
  const rn = rustName(param.name);
  const modified = ctx.mutated.has(param);
  const copy = isCopy(inner);
  // update: the callback gets a copy of the value. lock: Copy values are copied, the others borrowed.
  const byRef = !update && !copy;
  const binding: VarInfo = { rustName: rn, ty: inner, mutable: modified, mode: byRef ? (modified ? "mut" : "ref") : undefined };
  const lines = [`let ${update || (byRef && modified) ? "mut " : ""}${guard} = ${lock};`];
  if (references(arrow.body).some(r => r.kind === "Identifier" && r.name === param.name)) {
    // update replaces the value: a String or a collection is taken out (no copy), the others cloned.
    const take = update && ["String", "Vec", "HashMap", "HashSet", "Option"].includes(inner.name);
    if (!byRef && !copy && !take) requireBound(inner, "Clone", ctx);
    const value = byRef ? (modified ? `&mut *${guard}` : `&*${guard}`) : copy ? `*${guard}`
      : take ? `std::mem::take(&mut *${guard})` : `${guard}.clone()`;
    lines.push(`let ${!byRef && modified ? "mut " : ""}${rn} = ${value};`);
  }
  ctx.pushScope();
  try {
    ctx.declare(param.name, binding);
    if (update) {
      const value = arrow.body.kind === "Block"
        ? "{\n" + indent(ctx.emitArmBlock!(arrow.body, inner).join("\n")) + "\n}"
        : emitOwned(arrow.body, ctx, inner);
      lines.push(`*${guard} = ${value};`);
    } else if (arrow.body.kind === "Block") {
      lines.push(...ctx.emitArmBlock!(arrow.body, statement ? undefined : callbackType(arrow, [inner], ctx, true)));
    } else if (statement) {
      const body = arrow.body;
      if (body.kind === "AssignExpr") lines.push(emitAssign(body, ctx) + ";");
      else {
        ctx.discarded = body;
        try {
          lines.push(emitExpr(body, ctx) + ";");
        } finally {
          ctx.discarded = undefined;
        }
      }
    } else {
      lines.push(emitOwned(arrow.body, ctx));
    }
  } finally {
    ctx.popScope();
  }
  return `{\n${indent(lines.join("\n"))}\n}`;
}
