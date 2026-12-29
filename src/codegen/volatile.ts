import type { CallExpr, MemberExpr, NewExpr } from "../ast.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { checkFieldValue, emitExpr, emitOwned, inferType } from "./expr.js";
import { isInt, resolveType, ty, UNIT, type Ty } from "./types.js";

export function volatileType(e: NewExpr, ctx: Ctx): Ty {
  if (e.typeArgs?.length !== 1 || e.args.length !== 1)
    fail("expected new Volatile<T>(address or mutable pointer)", e.pos);
  const inner = resolveType(e.typeArgs[0]!, ctx.types);
  if (!/^[iu](8|16|32|64)$/.test(inner.name)) fail("Volatile requires a fixed-width integer up to 64 bits", e.pos);
  return ty("$Volatile", inner);
}

export function emitVolatile(e: NewExpr, ctx: Ctx): string {
  if (!ctx.unsafeBlock) fail("Volatile requires an explicit unsafe block", e.pos);
  const inner = volatileType(e, ctx).args[0]!;
  const a = e.args[0]!;
  const input = inferType(a, ctx);
  if (input.name === "$MutPtr" && input.args[0]?.name === inner.name) return emitExpr(a, ctx);
  if (a.kind === "Literal" && typeof a.value === "number") {
    const alignment = Number(inner.name.slice(1)) / 8;
    if (!Number.isSafeInteger(a.value) || a.value <= 0 || a.value % alignment)
      fail("Volatile address must be a positive aligned integer", a.pos);
    return `core::ptr::without_provenance_mut::<${inner.name}>(${a.value}usize)`;
  }
  if (!isInt(input) || input.name !== "usize") fail("expected a usize address or matching MutPtr", a.pos);
  return `core::ptr::without_provenance_mut::<${inner.name}>(${emitExpr(a, ctx)})`;
}

export function volatileSig(t: Ty, c: MemberExpr): FnSig {
  if (c.property === "read") return { params: [], ret: t.args[0]! };
  if (c.property === "write") return { params: [{ name: "value", ty: t.args[0]! }], ret: UNIT };
  fail("expected Volatile.read or Volatile.write", c.pos);
}

export function emitVolatileCall(e: CallExpr, c: MemberExpr, t: Ty, ctx: Ctx): string {
  if (!ctx.unsafeBlock) fail("volatile access requires an explicit unsafe block", e.pos);
  const sig = volatileSig(t, c);
  if (e.typeArgs || e.awaited || e.args.length !== sig.params.length) fail("wrong volatile argument count", e.pos);
  const ptr = emitExpr(c.object, ctx);
  const a = e.args[0];
  if (!a) return `core::ptr::read_volatile(${ptr})`;
  checkFieldValue(a, t.args[0]!, "volatile write", ctx);
  return `core::ptr::write_volatile(${ptr}, ${emitOwned(a, ctx, t.args[0]!)})`;
}
