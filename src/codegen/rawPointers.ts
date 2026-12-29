import type { CallExpr } from "../ast.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { checkFieldValue, emitExpr, emitOwned, inferType } from "./expr.js";
import { BOOL, I32, UNIT, isCopy, isInt, renderType, resolveType, ty, type Ty } from "./types.js";

export function rawSig(e: CallExpr, name: string, ctx: Ctx): FnSig | undefined {
  if (name === "unsafe") return { params: [], ret: UNIT };
  if (name === "ptrOf" || name === "mutPtrOf") {
    const a = e.args[0];
    if (a?.kind !== "Identifier" || e.args.length !== 1 || e.typeArgs)
      fail(name + " requires one named array", e.pos);
    const t = inferType(a, ctx);
    if (t.name !== "Vec" && !t.size) fail(name + " requires an array", a.pos);
    const mut = name === "mutPtrOf";
    return { params: [{ name: "values", ty: t, mode: mut ? "mut" : "ref" }],
      ret: ty(mut ? "$MutPtr" : "$Ptr", t.args[0]!) };
  }
  if (name === "nullPtr" || name === "nullMutPtr") {
    if (e.args.length || e.typeArgs?.length !== 1) fail("expected " + name + "<T>()", e.pos);
    return { params: [], ret: ty(name === "nullPtr" ? "$Ptr" : "$MutPtr", resolveType(e.typeArgs[0]!, ctx.types)) };
  }
  if (name === "transmute") {
    if (e.typeArgs?.length !== 2 || e.args.length !== 1) fail("expected transmute<From, To>(value)", e.pos);
    const from = resolveType(e.typeArgs[0]!, ctx.types);
    const ret = resolveType(e.typeArgs[1]!, ctx.types);
    // Every bit pattern is valid for these types. Size equality alone would permit invalid bools.
    const bits = (t: Ty) => /^(?:[iu](8|16|32|64|128)|f(32|64))$/.exec(t.name)?.slice(1).find(Boolean);
    if (!bits(from) || bits(from) !== bits(ret)) fail("transmute requires equal-width fixed-size numeric types", e.pos);
    return { params: [{ name: "value", ty: from }], ret };
  }
}

export function emitRaw(e: CallExpr, name: string, ctx: Ctx): string | undefined {
  const sig = rawSig(e, name, ctx);
  if (!sig) return;
  if (name === "unsafe") fail("unsafe must be a standalone statement", e.pos);
  if (!ctx.unsafeBlock || e.awaited) fail(name + " requires an explicit unsafe block", e.pos);
  const a = e.args[0]!;
  if (name === "mutPtrOf" && a.kind === "Identifier") {
    const v = ctx.lookup(a.name);
    if (!v?.mutable && v?.mode !== "mut" && !v?.ty.typedBytes)
      fail("mutPtrOf requires a mutable array declared with let", a.pos);
  }
  if (name === "transmute") {
    const from = sig.params[0]!.ty;
    checkFieldValue(a, from, name, ctx);
    return `std::mem::transmute::<${from.name}, ${sig.ret.name}>(${emitOwned(a, ctx, from)})`;
  }
  if (name === "ptrOf" || name === "mutPtrOf")
    return emitExpr(a, ctx) + (name === "ptrOf" ? ".as_ptr()" : ".as_mut_ptr()");
  const op = name === "nullPtr" ? "null" : "null_mut";
  return `std::ptr::${op}::<${renderType(sig.ret.args[0]!, ctx.uses)}>()`;
}

export function pointerSig(t: Ty, method: string, pos: number): FnSig {
  const inner = t.args[0]!;
  if (method === "isNull") return { params: [], ret: BOOL };
  if (method === "offset") return { params: [{ name: "elements", ty: I32 }], ret: t };
  if (!isCopy(inner)) fail("pointer reads and writes require Copy elements", pos);
  if (method === "read") return { params: [], ret: inner };
  if (method === "write" && t.name === "$MutPtr") return { params: [{ name: "value", ty: inner }], ret: UNIT };
  fail("invalid pointer operation (write requires MutPtr)", pos);
}

export function emitPointer(e: CallExpr, t: Ty, ctx: Ctx): string {
  const c = e.callee;
  if (c.kind !== "MemberExpr" || !ctx.unsafeBlock || e.awaited) fail("pointer operations require an explicit unsafe block", e.pos);
  const sig = pointerSig(t, c.property, e.pos);
  if (e.args.length !== sig.params.length) fail("wrong pointer argument count", e.pos);
  const obj = emitExpr(c.object, ctx);
  const a = e.args[0];
  if (!a) return obj + (c.property === "read" ? ".read()" : ".is_null()");
  if (c.property === "offset") {
    if (!isInt(inferType(a, ctx))) fail("offset requires an integer", a.pos);
    return obj + ".offset(<isize as std::convert::TryFrom<_>>::try_from(" + emitExpr(a, ctx) + ").expect(\"offset overflow\"))";
  }
  checkFieldValue(a, sig.params[0]!.ty, "write", ctx);
  return obj + ".write(" + emitOwned(a, ctx, sig.params[0]!.ty) + ")";
}
