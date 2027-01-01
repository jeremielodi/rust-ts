// `await browser?.close();` alone in a statement: the call is made, and awaited, when there is a value.
//
//   await browser?.close();   →  if (browser) { await browser.close(); }
//
// Elsewhere (`const x = await a?.f()`), the await of an optional chain is still refused.
import type * as O from "oxc-parser";
import type { Expr, Stmt } from "./ast.js";

/** A value that can be read twice: a variable, or a field of one. */
const isPlace = (e: O.Expression): boolean => e.type === "Identifier" || e.type === "ThisExpression" ||
  (e.type === "MemberExpression" && !e.optional && !e.computed && isPlace(e.object));

/** Undefined: the statement is not one of these. */
export function awaitedChain(s: O.Expression, expr: (e: O.Expression) => Expr): Stmt | undefined {
  if (s.type !== "AwaitExpression" || s.argument.type !== "ChainExpression") return undefined;
  const call = s.argument.expression;
  if (call.type !== "CallExpression" || call.optional || call.callee.type !== "MemberExpression") return undefined;
  const callee = call.callee;
  if (!callee.optional || callee.computed || !isPlace(callee.object)) return undefined;
  const pos = s.start, made = expr({ ...call, callee: { ...callee, optional: false } } as O.Expression);
  if (made.kind !== "CallExpr") return undefined;
  return { kind: "IfStmt", test: expr(callee.object), then: { kind: "Block", body: [{ kind: "ExprStmt", expr: { ...made, awaited: true, pos }, pos }], pos }, else: undefined, pos };
}
