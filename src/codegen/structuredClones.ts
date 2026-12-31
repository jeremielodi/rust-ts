// structuredClone(value) → value.clone(): a value of rust-ts holds its fields and its elements,
// so its copy is already a deep one. What JavaScript cannot clone is refused: functions, and
// the objects of classes, which would lose their methods.
import type { CallExpr } from "../ast.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { ATOM, emitExpr, inferType, wrap } from "./expr.js";
import { requireBound } from "./generics.js";
import { containsTrait, isCopy, isKnown, isString, type Ty } from "./types.js";

const isClone = (e: CallExpr, ctx: Ctx): boolean => e.callee.kind === "Identifier" && e.callee.name === "structuredClone" && ctx.unbound("structuredClone");

const CONTAINERS = new Set(["Vec", "HashMap", "HashSet", "Option", "Tuple", "Date"]);

/** Why JavaScript, or rust-ts, cannot clone a value of this type. */
function refused(t: Ty, ctx: Ctx, seen = new Set<string>()): string | undefined {
  if (t.name === "Fn" || t.stored) return "a function cannot be cloned";
  if (containsTrait(t)) return "a value behind an interface with methods cannot be cloned";
  const info = ctx.types.get(t.name);
  if (info?.isClass) return `an object of the class \`${t.name}\` would lose its methods`;
  if (!info && !isCopy(t) && !isString(t) && !CONTAINERS.has(t.name)) return `a value of type \`${t.name}\` cannot be cloned`;
  const fields = !info || seen.has(t.name) ? [] :
    [...info.fields.values(), ...[...info.unionInfo?.variants.values() ?? []].flatMap(v => [...v.fields.values()])].map(f => f.ty);
  seen.add(t.name);
  for (const part of [...t.args, ...fields]) {
    const why = refused(part, ctx, seen);
    if (why) return why;
  }
  return undefined;
}

export const structuredCloneSig = (e: CallExpr, ctx: Ctx): FnSig | undefined =>
  isClone(e, ctx) && e.args[0] ? { params: [], ret: inferType(e.args[0], ctx) } : undefined;

export function emitStructuredClone(e: CallExpr, ctx: Ctx): string | undefined {
  if (!isClone(e, ctx)) return undefined;
  const [value] = e.args;
  if (!value || e.args.length !== 1) return fail("structuredClone expects one value", e.pos);
  const t = inferType(value, ctx);
  if (!isKnown(t)) fail("structuredClone needs a value of a known type", value.pos);
  const why = refused(t, ctx);
  if (why) fail(why, e.pos, "copy the fields that you need: { ...value }");
  if (isCopy(t)) return emitExpr(value, ctx);
  requireBound(t, "Clone", ctx);
  return wrap(value, ctx, ATOM) + (isString(t) ? ".to_string()" : ".clone()");
}
