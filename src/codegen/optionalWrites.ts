// `if (f !== undefined) { f.n = 8; f.bump(); }`: the test gives a mutable reference to the value,
// `if let Some(f) = &mut f { ... }`, so the change stays in the optional variable.
import type { CallExpr, MemberExpr, Stmt } from "../ast.js";
import { nonNullTarget } from "../nonNull.js";
import { forEachExpr, type Ctx, type MethodInfo, type VarInfo } from "./context.js";
import { isAlias } from "./mutableAliases.js";
import { isBoxed, isCopy, isString, type Ty } from "./types.js";

/** Methods that read the variable as an `Option`, even inside the test. */
const OF_OPTION = new Set(["try", "unwrap", "unwrapOr", "unwrapOrElse", "unwrapOrDefault", "expect", "isSome", "isNone", "okOr", "andThen",
  "isSomeAnd", "map", "filter", "or", "orElse", "take", "replace", "insert", "getOrInsertWith"]);

/** The branch changes the value, never the variable: `f = other` needs the whole Option. */
export function changesValue(name: string, v: VarInfo, inner: Ty, body: Stmt[], ctx: Ctx): boolean {
  if (!v.mutable && v.mode !== "mut" || v.mode === "ref" || v.place || isCopy(inner) || isString(inner)) return false;
  const named = (e: { kind: string }): boolean => e.kind === "Identifier" && (e as { name?: string }).name === name;
  let changed = false;
  let whole = false;
  forEachExpr(body, e => {
    if (named(e) && ctx.writes.has(e)) changed = true;
    if (e.kind === "AssignExpr" && named(e.target)) whole = true;
    if (e.kind === "OptionalExpr" && named(e.value)) whole = true;
    if (e.kind === "BinaryExpr" && e.op === "??" && named(e.left)) whole = true;
    if (e.kind === "CallExpr" && e.callee.kind === "MemberExpr" && named(e.callee.object) && OF_OPTION.has(e.callee.property) &&
        !(ctx.types.get(inner.name)?.methods.has(e.callee.property) || (inner.name === "Vec" && ["map", "filter"].includes(e.callee.property)))) whole = true;
  });
  return changed && !whole;
}

/** The mutable reference and the variable of the branch. `chained`: a `.filter(...)` follows. */
export function writableBinding(v: VarInfo, inner: Ty, chained = false): { source: string; info: VarInfo } {
  const source = v.decl && isAlias(v.decl) && v.mode !== "mut" ? `${v.rustName}.as_deref_mut()`
    : chained ? `${v.rustName}.as_mut()` : v.mode === "mut" ? v.rustName : `&mut ${v.rustName}`;
  return { source, info: { rustName: v.rustName, ty: inner, mutable: true, mode: "mut", ...(isBoxed(inner) && { boxRef: true }) } };
}

/** The method of the value held by an optional variable: `f.bump()` after `f !== undefined`. */
export function heldMethod(t: Ty, method: string, ctx: Ctx): MethodInfo | undefined {
  return t.name === "Option" && t.args[0] && !OF_OPTION.has(method) ? ctx.types.get(t.args[0].name)?.methods.get(method) : undefined;
}

/** `u.home.city` after `if (u.home)`, where the optional value is still an `Option`: read as `u.home!.city`. */
export const heldField = (t: Ty, field: string, ctx: Ctx): boolean =>
  t.name === "Option" && !!t.args[0] && !!ctx.types.get(t.args[0].name)?.fields.has(field);

/** `a.bump()` where `a` is still an `Option`: `a!.bump()`. */
export function heldCall(e: CallExpr, c: MemberExpr, t: Ty, ctx: Ctx, emit: (e: CallExpr) => string): string | undefined {
  const method = heldMethod(t, c.property, ctx);
  if (!method) return undefined;
  const pos = c.object.pos;
  const object = { kind: "CastExpr" as const, value: c.object, target: nonNullTarget(pos), pos };
  ctx.readInPlace.add(object);
  if (method.receiver === "mut") ctx.writes.add(object);
  // The call keeps its identity: the analysis knows it by its node.
  e.callee = { ...c, object };
  try {
    return emit(e);
  } finally {
    e.callee = c;
  }
}
