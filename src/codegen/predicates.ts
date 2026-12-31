// P8-9w: xs.filter(x => x.name), xs.some(x => x.count), xs.find(x => x.tags.length): the function
// of these methods gives any value, and JavaScript keeps the items for which it is true.
// The value becomes !!value as soon as its type is known, and truthiness.ts writes the test.
import type { Expr } from "../ast.js";
import type { Ctx } from "./context.js";
import { markCondition } from "./plainTruth.js";
import { isTruthyCondition } from "./truthiness.js";
import { inferType } from "./expr.js";
import type { Ty } from "./types.js";

const PREDICATES = new Set(["filter", "some", "every", "find", "findIndex", "findLast", "findLastIndex"]);

/** A method of arrays and iterators that tests its items. */
export const isPredicate = (method: string, list: Ty): boolean => PREDICATES.has(method) && ["Vec", "Iterator"].includes(list.name);

/** The value that a predicate gives, as a boolean. */
export function testedValue(e: Expr, ctx: Ctx): Expr {
  if (e.kind === "UnaryExpr" && e.op === "!") return e;
  // s => s.kind === "circle" && s.radius: the type of the radius is known after the first test.
  markCondition(e);
  // user => user.admin with `admin?: boolean`, x => x.a && x.b with values of any type.
  if (!isTruthyCondition(e, ctx)) return e;
  return { kind: "UnaryExpr", op: "!", operand: { kind: "UnaryExpr", op: "!", operand: e, pos: e.pos }, pos: e.pos };
}
