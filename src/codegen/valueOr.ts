// `a || b` as a value, with the truthiness of JavaScript: the left value when JavaScript sees it as
// true, otherwise the right one. An empty string, 0 and NaN are false, as is an absent optional value.
//   process.env.HOST || "localhost"   → match crate::rust_ts_env("HOST") { Some(value) if !value.is_empty() => value, _ => String::from("localhost") }
//   Number(text) || 0                 → match ... { value if value != 0.0 && !value.is_nan() => value, _ => 0.0 }
//   a || b || "z"                     → the optional `a || b` (b as it is), then "z" when it is false
// The result has the type of the left value, without its Option when the right one is not optional.
// Between booleans, `||` keeps its meaning of a condition.

import type { BinaryExpr, Expr } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { checkFieldValue, emitOwned, inferType } from "./expr.js";
import { valueTest } from "./truthiness.js";
import { isKnown, renderType, ty, type Ty } from "./types.js";

const inner = (t: Ty): Ty => (t.name === "Option" ? t.args[0] ?? ty("_") : t);

/** `a || b` where `a` is a value that is not a boolean. */
export function isValueOr(e: Expr, ctx: Ctx): boolean {
  if (e.kind !== "BinaryExpr" || e.op !== "||") return false;
  const left = inferType(e.left, ctx);
  return isKnown(left) && left.name !== "bool";
}

/** The type of `a || b`, or undefined between booleans. */
export function valueOrType(e: BinaryExpr, ctx: Ctx): Ty | undefined {
  if (!isValueOr(e, ctx)) return undefined;
  const left = inferType(e.left, ctx);
  const right = inferType(e.right, ctx);
  return left.name === "Option" && right.name !== "Option" ? inner(left) : left;
}

export function emitValueOr(e: Expr, ctx: Ctx): string | undefined {
  if (e.kind !== "BinaryExpr" || !isValueOr(e, ctx)) return undefined;
  const left = inferType(e.left, ctx);
  const optional = left.name === "Option";
  const value = inner(left);
  const test = valueTest(value, "value", false);
  if (left.name === "Result")
    fail("a Result is not a value that || can test", e.left.pos, "parseInt gives a Result in rust-ts; Number.parseInt(text) gives NaN when the text is not a number: Number.parseInt(text) || 50");
  if (!optional && !test) fail(`\`${renderType(left)}\` is always true: the right side of || would never be used`, e.left.pos);
  const result = valueOrType(e, ctx)!;
  checkFieldValue(e.right, result, "the value on the right of ||", ctx);
  const source = emitOwned(e.left, ctx);
  const other = emitOwned(e.right, ctx, result);
  const kept = optional && result.name === "Option" ? "Some(value)" : "value";
  // The right side is evaluated only when the left value is false; a match keeps any Rust `?`.
  const pattern = optional ? "Some(value)" : "value";
  return `match ${source} { ${pattern}${test ? ` if ${test}` : ""} => ${kept}, _ => ${other} }`;
}
