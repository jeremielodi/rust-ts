// Expressions written as statements, and in the header of a for:
//
//   for (let i = 0, j = n; i < j; i++, j--) ...   the updates run in order
//   a = 1, b = 2;                                  the same as a = 1; b = 2;
//   ++i;                                           the same as i++;
//
// A sequence is a BinaryExpr "," while it is compiled, so that every analysis visits both sides.
import type * as O from "oxc-parser";
import type { BinaryExpr, Expr, ThrowStmt } from "./ast.js";
import { CompileError } from "./diagnostics.js";

/** The expression of a statement: its value is not read. */
export function lowerDiscarded(n: O.Expression, read: (e: O.Expression) => Expr): Expr {
  if (n.type === "ParenthesizedExpression") return lowerDiscarded(n.expression, read);
  if (n.type === "UpdateExpression") {
    const step = read(n);
    if (step.kind === "AssignExpr") delete step.gives;
    return step;
  }
  if (n.type !== "SequenceExpression") return read(n);
  return n.expressions.map(e => lowerDiscarded(e, read))
    .reduce((left, right): Expr => ({ kind: "BinaryExpr", op: ",", left, right, pos: n.start }));
}

export const isSequence = (e: Expr): e is BinaryExpr => e.kind === "BinaryExpr" && e.op === ",";

/** `process.exit(code);` as a statement (codegen/processExit.ts). */
export function exitStatement(n: O.Expression, read: (e: O.Expression) => Expr): ThrowStmt | undefined {
  if (n.type !== "CallExpression" || n.callee.type !== "MemberExpression" || n.callee.computed || n.callee.object.type !== "Identifier" ||
    n.callee.object.name !== "process" || n.callee.property.type !== "Identifier" || n.callee.property.name !== "exit") return undefined;
  const [code] = n.arguments;
  if (n.arguments.length > 1 || code?.type === "SpreadElement") throw new CompileError("process.exit expects one exit code", n.start);
  const message: Expr = code ? read(code) : { kind: "Literal", litKind: "number", raw: "0", value: 0, pos: n.start };
  return { kind: "ThrowStmt", name: "", exit: code ? "code" : "current", message, pos: n.start };
}
