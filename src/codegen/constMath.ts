// P8-6 follow-ups: Math and enums in @const functions.
//
//   Math.max(a, b)         →  { let (a, b) = (a, b); if a > b { a } else { b } }   (Ord::max is not const)
//   Math.abs(n)            →  n.abs()
//   color === Color.Red    →  matches!(color, Color::Red)                          (nor is PartialEq::eq)
import type { BinaryExpr, CallExpr, Expr } from "../ast.js";
import type { Ctx } from "./context.js";
import { inferType } from "./expr.js";
import { mathFunction, mathType } from "./math.js";
import { isInt, type Ty } from "./types.js";

/** Math functions that Rust can call at compile time, on these types. */
export function isConstMath(e: CallExpr, name: string, ctx: Ctx): boolean {
  if (e.args.some(a => a.kind === "SpreadExpr")) return false;
  if (["max", "min"].includes(name)) return e.args.length > 0;
  if (["abs", "floor", "ceil", "trunc"].includes(name)) return true;
  return (name === "sign" || name === "pow") && isInt(mathType(e, name, ctx));
}

/** Math.max of integers in a `const fn`: a block. */
export function isConstExtremum(e: Expr, ctx: Ctx): boolean {
  if (!ctx.inConst || e.kind !== "CallExpr" || e.args.length < 2) return false;
  const name = mathFunction(e, ctx);
  return (name === "max" || name === "min") && isInt(mathType(e, name, ctx));
}

export function emitConstExtremum(values: string[], name: string): string {
  return values.slice(1).reduce((left, right) =>
    `{ let (left, right) = (${left}, ${right}); if left ${name === "max" ? ">" : "<"} right { left } else { right } }`, values[0]!);
}

/** `Color.Red`: a member of an enum. */
export function isEnumMember(e: Expr, ctx: Ctx): boolean {
  return e.kind === "MemberExpr" && e.object.kind === "Identifier" && !ctx.lookup(e.object.name) && !!ctx.types.get(e.object.name)?.enumInfo?.members.has(e.property);
}

/** The value and the member of a comparison that a `const fn` writes with matches!. */
export function constEnumTest(e: BinaryExpr, ctx: Ctx): { value: Expr; member: Expr; negated: boolean } | undefined {
  if (!["==", "===", "!=", "!=="].includes(e.op) || !(inferType(e.left, ctx) as Ty).enum) return undefined;
  const negated = e.op.startsWith("!");
  if (isEnumMember(e.right, ctx)) return { value: e.left, member: e.right, negated };
  return isEnumMember(e.left, ctx) ? { value: e.right, member: e.left, negated } : undefined;
}
