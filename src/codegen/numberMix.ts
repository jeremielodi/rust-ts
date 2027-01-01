// The numeric types of Rust do not mix: `total += n` with a double `total` and an int `n` is
// refused here, with the conversion to write, as `total + n` is.
import type { Expr } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { inferType } from "./expr.js";
import { mathFunction } from "./math.js";
import { isLiteralArithmetic } from "./numbers.js";
import { isInt, isNumeric, renderType, type Ty } from "./types.js";

/** The types of a number whose type is not written. */
const DEFAULTS = new Set(["i32", "f64"]);
const SOURCE_NAMES: Record<string, string> = { f64: "double", f32: "float", i32: "int", i64: "long" };
const sourceName = (t: Ty): string => SOURCE_NAMES[t.name] ?? renderType(t);

/** `let n = 0` has the integer type that rustc finds from its uses: only a written type is sure. */
function written(e: Expr, ctx: Ctx): boolean {
  if (e.kind === "MemberExpr") return true;
  if (e.kind === "CastExpr") return true;
  const decl = e.kind === "Identifier" ? ctx.lookup(e.name)?.decl as { type?: unknown; ty?: unknown } | undefined : undefined;
  return !!decl && !!(decl.type ?? decl.ty);
}

/** The part of a numeric value whose type is not `wanted`. A literal takes the type of its place. */
function otherNumber(e: Expr, wanted: Ty, exact: boolean, ctx: Ctx): { at: Expr; found: Ty } | undefined {
  if (isLiteralArithmetic(e)) {
    const literal = inferType(e, ctx);
    return isInt(wanted) && isNumeric(literal) && !isInt(literal) ? { at: e, found: literal } : undefined;
  }
  if (e.kind === "ConditionalExpr") return otherNumber(e.then, wanted, exact, ctx) ?? otherNumber(e.else, wanted, exact, ctx);
  if (e.kind === "BinaryExpr" && ["+", "-", "*", "%"].includes(e.op))
    return otherNumber(e.left, wanted, exact, ctx) ?? otherNumber(e.right, wanted, exact, ctx);
  if (e.kind === "UnaryExpr" && e.op === "-") return otherNumber(e.operand, wanted, exact, ctx);
  // const n: int = Math.floor(x), const x: double = first(3): the place gives the type.
  if (e.kind === "CallExpr" && ((isInt(wanted) && mathFunction(e, ctx)) ||
      (e.callee.kind === "Identifier" && ctx.fns.get(e.callee.name)?.typeParams?.length))) return undefined;
  const found = inferType(e, ctx);
  if (!isNumeric(found) || found.name === wanted.name) return undefined;
  return isInt(found) !== isInt(wanted) || (exact && written(e, ctx)) ? { at: e, found } : undefined;
}

/** `total = n`, `const total: double = n`, `add(n)`, and `total += n` with its `target`: one numeric type on both sides. */
export function refuseNumberMix(value: Expr, wanted: Ty | undefined, ctx: Ctx, op?: string, target?: Expr): void {
  if (!wanted || !isNumeric(wanted)) return;
  const other = otherNumber(value, wanted, (!!target && written(target, ctx)) || !DEFAULTS.has(wanted.name), ctx);
  if (!other) return;
  const { at, found } = other, name = sourceName(wanted);
  fail(op ? `operation \`${op}\` between \`${wanted.name}\` and \`${found.name}\`` : `mismatched types: expected \`${wanted.name}\`, found \`${found.name}\``,
    at.pos, `convert the value: ${at.kind === "Identifier" ? at.name : "(value)"} as ${name}`);
}

/** `Math.floor(x * 6) + 1` where an int is expected: each Math call gives an int there, as alone. */
export function countsRounded(e: Expr, expected: Ty | undefined, ctx: Ctx): boolean {
  if (e.kind !== "BinaryExpr" || !["+", "-", "*", "%"].includes(e.op) || !expected || !isInt(expected)) return false;
  let rounded = false;
  const counts = (x: Expr): boolean => {
    if (x.kind === "BinaryExpr" && ["+", "-", "*", "%"].includes(x.op)) return counts(x.left) && counts(x.right);
    if (x.kind === "UnaryExpr" && x.op === "-") return counts(x.operand);
    if (x.kind === "CallExpr" && ["floor", "ceil", "round", "trunc"].includes(mathFunction(x, ctx) ?? "")) return rounded = true;
    return inferType(x, ctx).name === (isLiteralArithmetic(x) ? "i32" : expected.name);
  };
  return counts(e) && rounded;
}
