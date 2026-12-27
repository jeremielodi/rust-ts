// P7-5: shared ownership with Rust's smart pointers.
//   new Rc(v)          → Rc::new(v)          rc.value → (*rc), copies share the value
//   new Arc(v)         → Arc::new(v)         the same, between threads
//   rc.downgrade()     → Rc::downgrade(&rc)  weak.upgrade() → Option<Rc<T>>
//   new Weak<T>()      → Weak::new()         a reference to nothing yet
//   new RefCell(v)     → RefCell::new(v)     get, set, update, borrow(f), borrowMut(f)

import type { CallExpr, Expr, MemberExpr, NewExpr } from "../ast.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { checkFieldValue, emitExpr, emitOwned, inferType } from "./expr.js";
import { requireBound } from "./generics.js";
import { isSharedPointer, isSharedType } from "./sharedTypes.js";
import { emitLocked, lockedSet } from "./threads.js";
import { BOOL, I32, UNIT, UNKNOWN, containsTrait, isCopy, isKnown, renderType, resolveType, ty, type Ty } from "./types.js";

export { isSharedPointer, isSharedType, isThreadLocal } from "./sharedTypes.js";

const CONSTRUCTED = ["Rc", "Arc", "Weak", "RefCell"];

export function isSharedNew(e: NewExpr, ctx: Ctx): boolean {
  return CONSTRUCTED.includes(e.className) && !ctx.types.has(e.className);
}

export function sharedNewType(e: NewExpr, ctx: Ctx): Ty {
  if (e.typeArgs?.length === 1) return ty(e.className, resolveType(e.typeArgs[0]!, ctx.types));
  return ty(e.className, e.args[0] ? inferType(e.args[0], ctx) : UNKNOWN);
}

export function emitSharedNew(e: NewExpr, ctx: Ctx, expected?: Ty): string {
  const name = e.className;
  if (e.typeArgs && e.typeArgs.length > 1) fail(`\`${name}\` expects one type argument`, e.pos);
  const t = sharedNewType(e, ctx);
  const inner = t.args[0]!;
  if (name === "Weak") {
    if (e.args.length) fail("`new Weak` takes no value: it refers to nothing until it is replaced", e.pos, "new Weak<Node>(), or rc.downgrade()");
    if (!isKnown(inner)) fail("`new Weak` needs the type it refers to", e.pos, "new Weak<Node>()");
    const rendered = renderType(t, ctx.uses);
    // A field or an annotated variable gives the type; elsewhere Rust needs it written.
    return expected && renderType(expected) === rendered ? "Weak::new()" : `Weak::<${renderType(inner, ctx.uses)}>::new()`;
  }
  if (e.args.length !== 1) fail(`\`new ${name}\` expects the value`, e.pos, `new ${name}(value)`);
  if (!isKnown(inner)) fail(`the type of this ${name} is unknown`, e.pos, `new ${name}<int>(0)`);
  if (containsTrait(inner)) fail(`a ${name} of trait objects is not supported yet`, e.pos);
  checkFieldValue(e.args[0]!, inner, `the value of the ${name}`, ctx);
  renderType(t, ctx.uses);
  return `${name}::new(${emitOwned(e.args[0]!, ctx, inner)})`;
}

// ---------- rc.value ----------

/** `rc.value`, the shared value of an Rc or an Arc. */
export function isSharedValue(e: Expr, ctx: Ctx): boolean {
  return e.kind === "MemberExpr" && e.property === "value" && e.object.kind !== "ThisExpr" && isSharedPointer(inferType(e.object, ctx));
}

export function sharedMemberType(e: MemberExpr, objTy: Ty): Ty | undefined {
  if (!isSharedType(objTy)) return undefined;
  if (isSharedPointer(objTy) && e.property === "value") return objTy.args[0] ?? UNKNOWN;
  const hint = isSharedPointer(objTy) ? `read it through the shared value: x.value.${e.property}`
    : objTy.name === "Weak" ? "upgrade it first: w.upgrade()" : "borrow it: cell.borrow(v => v." + e.property + ")";
  return fail(`a ${objTy.name} has no field \`${e.property}\``, e.pos, hint);
}

/** `rc.value` → `(*rc)`: fields and methods are read through the pointer. */
export function emitSharedValue(e: MemberExpr, ctx: Ctx): string {
  return `(*${emitExpr(e.object, ctx)})`;
}

/** Changing `rc.value` in place: refused, as Rust refuses `&mut` through an Rc. */
export function refuseSharedChange(e: MemberExpr, ctx: Ctx): void {
  if (!isSharedValue(e, ctx)) return;
  const name = inferType(e.object, ctx).name;
  fail(`the value of an ${name} is shared and cannot be changed in place`, e.pos,
    `put a RefCell inside: new ${name}(new RefCell(value)), then x.value.borrowMut(v => ...)`);
}

// ---------- methods ----------

export function sharedMethodSig(e: CallExpr, c: MemberExpr, t: Ty, ctx: Ctx): FnSig | undefined {
  const inner = t.args[0] ?? UNKNOWN;
  if (isSharedPointer(t)) {
    if (c.property === "strongCount") return { params: [], ret: I32 };
    if (c.property === "ptrEq") return { params: [], ret: BOOL };
    if (c.property === "downgrade" && t.name === "Rc") return { params: [], ret: ty("Weak", inner) };
    return undefined;
  }
  if (t.name === "Weak") return c.property === "upgrade" ? { params: [], ret: ty("Option", ty("Rc", inner)) } : undefined;
  if (t.name === "RefCell") {
    switch (c.property) {
      case "get": return { params: [], ret: inner };
      case "set": case "update": return { params: [], ret: UNIT };
      case "borrow": case "borrowMut": {
        const arrow = e.args[0];
        if (arrow?.kind !== "ArrowExpr") return { params: [], ret: UNKNOWN };
        ctx.pushScope();
        try {
          const p = arrow.params[0];
          if (p) ctx.declare(p.name, { rustName: p.name, ty: inner, mutable: false, ...(!isCopy(inner) && { mode: "ref" as const }) });
          if (arrow.body.kind !== "Block") return { params: [], ret: inferType(arrow.body, ctx) };
          const last = arrow.body.body.at(-1);
          return { params: [], ret: last?.kind === "ReturnStmt" && last.value ? inferType(last.value, ctx) : UNIT };
        } finally {
          ctx.popScope();
        }
      }
    }
  }
  return undefined;
}

function available(t: Ty): string {
  if (t.name === "Rc") return "value, downgrade, strongCount, ptrEq";
  if (t.name === "Arc") return "value, strongCount, ptrEq";
  if (t.name === "Weak") return "upgrade";
  return "get, set, update, borrow, borrowMut";
}

export function emitSharedCall(e: CallExpr, c: MemberExpr, recv: string, t: Ty, ctx: Ctx): string {
  const arity = (n: number, usage: string): void => {
    if (e.args.length !== n) fail(`\`${c.property}\` expects ${n} argument(s), ${e.args.length} given`, e.pos, usage);
  };
  const unknown = (): never => fail(`\`${t.name}\` has no method \`${c.property}\``, c.pos, "available: " + available(t));
  const inner = t.args[0] ?? UNKNOWN;
  if (isSharedPointer(t)) {
    switch (c.property) {
      case "strongCount": arity(0, "x.strongCount()"); return `(${t.name}::strong_count(&${recv}) as i32)`;
      case "ptrEq": {
        arity(1, "a.ptrEq(b)");
        const other = inferType(e.args[0]!, ctx);
        if (renderType(other) !== renderType(t)) fail(`\`ptrEq\` compares two ${renderType(t)}, not ${renderType(other)}`, e.args[0]!.pos);
        return `${t.name}::ptr_eq(&${recv}, &${emitExpr(e.args[0]!, ctx)})`;
      }
      case "downgrade":
        if (t.name !== "Rc") unknown();
        arity(0, "rc.downgrade()");
        ctx.uses.add("use std::rc::Weak;");
        return `Rc::downgrade(&${recv})`;
    }
    return unknown();
  }
  if (t.name === "Weak") {
    if (c.property !== "upgrade") unknown();
    arity(0, "w.upgrade()");
    ctx.uses.add("use std::rc::Rc;");
    return `${recv}.upgrade()`;
  }
  // RefCell: borrowed for the call only, like a Mutex locked by one thread.
  switch (c.property) {
    case "get":
      arity(0, "cell.get()");
      requireBound(inner, "Clone", ctx);
      return isCopy(inner) ? `*${recv}.borrow()` : `${recv}.borrow().clone()`;
    case "set":
      arity(1, "cell.set(value)");
      if (ctx.discarded !== e) fail("`set` returns nothing", e.pos, "write it as a statement: cell.set(value);");
      checkFieldValue(e.args[0]!, inner, "the value of RefCell.set", ctx);
      return lockedSet(e.args[0]!, `${recv}.borrow_mut()`, inner, ctx);
    case "update": case "borrowMut":
      return emitLocked(e, c, `${recv}.borrow_mut()`, inner, ctx);
    case "borrow": {
      const param = e.args[0]?.kind === "ArrowExpr" ? e.args[0].params[0] : undefined;
      if (param && ctx.mutated.has(param)) fail("`borrow` cannot modify the value", c.pos, "use borrowMut(...) to change it in place");
      return emitLocked(e, c, `${recv}.borrow()`, inner, ctx);
    }
  }
  return unknown();
}

/** Messages for print errors. */
export function sharedPrintError(t: Ty): [string, string] {
  if (isSharedPointer(t)) return [`an ${t.name} cannot be printed`, "print its value: console.log(x.value)"];
  if (t.name === "Weak") return ["a Weak cannot be printed", "upgrade it first: w.upgrade()"];
  return ["a RefCell cannot be printed", "print a copy of its value: cell.get()"];
}
