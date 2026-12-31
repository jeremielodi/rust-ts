// Boolean(x) is !!x, and xs.filter(Boolean) is xs.filter(x => !!x): the truthiness of JavaScript
// (src/codegen/truthiness.ts), written while parsing.
import type { CallExpr, Expr } from "./ast.js";

const PREDICATES = new Set(["filter", "some", "every", "find", "findIndex", "findLast", "findLastIndex"]);

const isBoolean = (e: Expr | undefined): boolean => e?.kind === "Identifier" && e.name === "Boolean";
const twice = (operand: Expr): Expr =>
  ({ kind: "UnaryExpr", op: "!", operand: { kind: "UnaryExpr", op: "!", operand, pos: operand.pos }, pos: operand.pos });

/** `property`: the method called; `source`: a program can declare a Boolean of its own. */
export function lowerBoolean(call: CallExpr, property: string | undefined, source: string): Expr {
  const [only] = call.args;
  if (call.args.length !== 1 || !only || !(isBoolean(call.callee) || isBoolean(only))) return call;
  if (/\b(?:function|const|let|class|import)\b[^;=(]*\bBoolean\b/.test(source)) return call;
  if (isBoolean(call.callee)) return { ...twice(only), pos: call.pos } as Expr;
  if (!property || !PREDICATES.has(property)) return call;
  const x: Expr = { kind: "Identifier", name: "x", pos: only.pos };
  return { ...call, args: [{ kind: "ArrowExpr", params: [{ name: "x", type: undefined, pos: only.pos }], pos: only.pos, body: twice(x) }] };
}
