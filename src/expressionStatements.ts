// Expressions written as statements, and in the header of a for:
//
//   for (let i = 0, j = n; i < j; i++, j--) ...   the updates run in order
//   a = 1, b = 2;                                  the same as a = 1; b = 2;
//   ++i;                                           the same as i++;
//
// A sequence is a BinaryExpr "," while it is compiled, so that every analysis visits both sides.
import type * as O from "oxc-parser";
import type { BinaryExpr, Expr } from "./ast.js";

/** The expression of a statement: its value is not read. */
export function lowerDiscarded(n: O.Expression, read: (e: O.Expression) => Expr): Expr {
  if (n.type === "ParenthesizedExpression") return lowerDiscarded(n.expression, read);
  if (n.type === "UpdateExpression" && n.prefix) return read({ ...n, prefix: false } as unknown as O.Expression);
  if (n.type !== "SequenceExpression") return read(n);
  return n.expressions.map(e => lowerDiscarded(e, read))
    .reduce((left, right): Expr => ({ kind: "BinaryExpr", op: ",", left, right, pos: n.start }));
}

export const isSequence = (e: Expr): e is BinaryExpr => e.kind === "BinaryExpr" && e.op === ",";
