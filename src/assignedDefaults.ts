// x ??= value, x ||= value and x &&= value, as statements: a test, then an ordinary assignment.
//
//   options.limit ??= 10;   →   if (options.limit === undefined) options.limit = 10;
//   name ||= "guest";       →   if (!name) name = "guest";
//   total &&= total + tax;  →   if (total) total = total + tax;
//
// The target is written twice, so it holds no call. As in JavaScript, the value is evaluated
// only when it is assigned. Written while parsing.
import type * as O from "oxc-parser";
import type { Expr, Stmt } from "./ast.js";
import { CompileError } from "./diagnostics.js";

const OPERATORS = new Set(["??=", "||=", "&&="]);

export const isAssignedDefault = (operator: string): boolean => OPERATORS.has(operator);

/** A value that costs nothing to make when it is not used: [], {}, 0, "", new Map(). */
export const isFresh = (n: O.Expression): boolean => n.type === "Literal" || (n.type === "ArrayExpression" && !n.elements.length) ||
  (n.type === "ObjectExpression" && !n.properties.length) || (n.type === "NewExpression" && !n.arguments.length && n.callee.type === "Identifier" && ["Map", "Set"].includes(n.callee.name));

/** A place that can be read twice without an effect. */
function steady(e: Expr): boolean {
  switch (e.kind) {
    case "Identifier": case "ThisExpr": case "Literal": return true;
    case "MemberExpr": return steady(e.object);
    case "IndexExpr": return steady(e.object) && steady(e.index);
    case "CastExpr": return steady(e.value); // user!.name
    case "TemplateExpr": return e.spans.every(s => steady(s.expr));
    default: return false;
  }
}

/** `place`: gives a new tree of the target at each call. */
export function lowerAssignedDefault(n: O.AssignmentExpression, place: () => Expr, value: Expr): Stmt {
  const pos = n.start, target = place();
  if (!steady(target)) throw new CompileError(`the target of ${n.operator} is written without a call`, pos, "store its parts in constants first");
  const test: Expr = n.operator === "&&=" ? place() : n.operator === "||=" ? { kind: "UnaryExpr", op: "!", operand: place(), pos }
    : { kind: "BinaryExpr", op: "===", left: place(), right: { kind: "Identifier", name: "undefined", pos }, pos };
  return { kind: "IfStmt", test, then: { kind: "ExprStmt", expr: { kind: "AssignExpr", op: "=", target, value, pos }, pos }, else: undefined, pos };
}
