// A value written with its type: `JSON.parse(text) as Config`, `await response.json() as User`,
// `{ id: 1 } as User` and `[] as int[]`. The type is the one that the value is given, as in
// `const c: Config = JSON.parse(text)`. The fields that it needs are checked.
import type { Expr } from "../ast.js";
import { isNonNull } from "../nonNull.js";
import type { Ctx } from "./context.js";
import { isErrorCast } from "./errorFields.js";

type Cast = Expr & { kind: "CastExpr" };

/** The value takes its type from the context: here, from the cast. */
function takesType(e: Expr, ctx: Ctx): boolean {
  if (e.kind === "ObjectExpr" || e.kind === "ObjectSpreadExpr" || e.kind === "ArrayExpr") return true;
  if (e.kind !== "CallExpr" || e.callee.kind !== "MemberExpr") return false;
  const { object, property } = e.callee;
  return (property === "parse" && object.kind === "Identifier" && object.name === "JSON" && ctx.unbound("JSON")) ||
    (property === "json" && !!e.awaited && !e.args.length);
}

export const isTypedValue = (e: Expr, ctx: Ctx): e is Cast & { typed: true } =>
  e.kind === "CastExpr" && !isNonNull(e) && takesType(e.value, ctx) && !isErrorCast(e, ctx);
