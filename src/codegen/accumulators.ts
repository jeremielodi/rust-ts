// The type of the accumulator of reduce. In JavaScript a total starts at 0, whatever the numbers
// are: the initial value takes the type that the callback gives back.
//   prices.reduce((a, b) => a + b, 0)              →  prices.iter().fold(0.0, |a, &b| a + b)
//   orders.reduce((sum, o) => sum + o.total, 0)    →  orders.iter().fold(0.0, |sum, o| sum + o.total)
import { CompileError } from "../diagnostics.js";
import type { CallExpr, Expr } from "../ast.js";
import type { Ctx } from "./context.js";
import { callbackType, inferType } from "./expr.js";
import { isLiteralArithmetic } from "./numbers.js";
import { F64, I32, UNKNOWN, isNumeric, resolveType, ty, type Ty } from "./types.js";

/** 0, -1: a literal without a decimal point, which can also be a long or a double. */
const isWhole = (e: Expr, ctx: Ctx): boolean => isLiteralArithmetic(e) && inferType(e, ctx).name === "i32";

/** The accumulator of `list.reduce(callback, initial)`, for elements of this type. */
export function accumulatorType(e: CallExpr, item: Ty, ctx: Ctx): Ty {
  const [callback, seed] = e.args;
  if (!seed) return item;
  const written = inferType(seed, ctx);
  if (!callback || !isWhole(seed, ctx)) return written;
  // xs.reduce(add, 0): the function says it.
  if (callback.kind === "Identifier") {
    const first = ctx.lookup(callback.name) ? undefined : ctx.fns.get(callback.name)?.params[0]?.ty;
    return first && isNumeric(first) ? first : written;
  }
  if (callback.kind !== "ArrowExpr") return written;
  const declared = callback.params[0]?.type;
  if (declared) {
    const type = resolveType(declared, ctx.types);
    return isNumeric(type) ? type : written;
  }
  const given = (total: Ty): Ty | undefined => {
    try { return callbackType(callback, [total, item, I32], ctx); }
    catch (error) { if (error instanceof CompileError) return undefined; throw error; }
  };
  // An unknown total shows the type of what the callback adds to it.
  const added = given(UNKNOWN);
  const candidates = [...(added && isNumeric(added) && added.name !== "i32" ? [added] : []), written, F64, ty("i64"), ...(isNumeric(item) ? [item] : [])];
  return candidates.find(type => given(type)?.name === type.name) ?? written;
}

/** `fold(0.0_f64, |max, x| max.max(x))`: Rust needs the type of a literal before a method call on the total. */
export function typedStart(start: string, total: string, body: string, type: Ty): string {
  return /^-?\d+(?:\.\d+)?$/.test(start) && new RegExp(`(?<![\\w.])${total.replace("#", "\\#")}\\.[a-z_]`).test(body) ? `${start}_${type.name}` : start;
}
