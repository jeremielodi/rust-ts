// Array.isArray(x), known at compile time as `typeof` is (typeofCheck.ts): true for an array or a
// tuple, a presence test for an optional array, false for the other types.
import type { CallExpr, Expr } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { inferType } from "./expr.js";
import { isKnown, renderType, type Ty } from "./types.js";

const isTest = (e: Expr): e is CallExpr => e.kind === "CallExpr" && e.callee.kind === "MemberExpr" && e.callee.property === "isArray" &&
  e.callee.object.kind === "Identifier" && e.callee.object.name === "Array";

/** `Array.isArray(x)` → x. */
export const arrayTestOperand = (e: Expr): Expr | undefined => (isTest(e) && e.args.length === 1 ? e.args[0] : undefined);

const isArray = (t: Ty): boolean => t.name === "Vec" || t.name === "Tuple";

/** true, false, or "optional" when the array may be absent. Undefined: Array is a class of the program. */
export function arrayTest(e: Expr, ctx: Ctx): boolean | "optional" | undefined {
  if (!isTest(e) || !ctx.unbound("Array") || ctx.types.has("Array")) return undefined;
  const operand = e.args[0];
  if (!operand || e.args.length !== 1) return fail("Array.isArray takes one value", e.pos);
  if (operand.kind === "CallExpr" || operand.kind === "NewExpr" || operand.kind === "AssignExpr")
    fail("Array.isArray reads a variable or a field", operand.pos, "store the value in a constant first: const value = f(); Array.isArray(value)");
  const t = inferType(operand, ctx);
  const info = ctx.types.get(t.name);
  if (!isKnown(t) || info?.parameter || info?.unionInfo || t.name === "serde_json::Value")
    fail(`Array.isArray needs a value whose type is known at compile time${isKnown(t) ? `, not \`${renderType(t)}\`` : ""}`, operand.pos,
      "rust-ts gives its result from the static type of the value");
  if (t.name === "Option") return isArray(t.args[0]!) ? "optional" : false;
  return isArray(t);
}
