// Forms of JavaScript written with others while parsing:
//
//   for (const key in record) ...        → for (const key of Object.keys(record)) ...
//   { [key]: 1, a: 2, ...others }        → Object.fromEntries([[key, 1], ["a", 2], ...Object.entries(others)])
//   [a, b] = [b, a];                     → { const held1 = b; const held2 = a; a = held1; b = held2; }
//
// The object of a computed key is a Record: its keys are known when the program runs.
import type * as O from "oxc-parser";
import type { Expr, ObjectSpreadExpr, Stmt } from "./ast.js";
import { CompileError } from "./diagnostics.js";
import { lowerEntries } from "./entryPairs.js";

const object = (name: string, arg: Expr, pos: number): Expr & { kind: "CallExpr" } =>
  ({ kind: "CallExpr", callee: { kind: "MemberExpr", object: { kind: "Identifier", name: "Object", pos }, property: name, pos }, args: [arg], pos });

/** What `for (const key in value)` goes through. */
export const keysOf = (value: Expr): Expr => object("keys", value, value.pos);

type Part = ObjectSpreadExpr["parts"][number] | { key: Expr; value: Expr; pos: number };

/** An object literal with a computed key. */
export function computedObject(parts: Part[], pos: number): Expr {
  const items = parts.map(p => {
    if ("spread" in p) return { comments: p.comments, value: { kind: "SpreadExpr" as const, value: object("entries", p.spread, p.pos), pos: p.pos } };
    const key: Expr = "key" in p ? p.key : { kind: "Literal", litKind: "string", value: p.name, raw: JSON.stringify(p.name), pos: p.pos };
    const pair = [key, p.value].map(value => ({ comments: [], value }));
    return { comments: "comments" in p ? p.comments : [], value: { kind: "ArrayExpr" as const, items: pair, endComments: [], pos: p.pos } };
  });
  return lowerEntries(object("fromEntries", { kind: "ArrayExpr", items, endComments: [], pos }, pos));
}

export const isExchange = (n: O.Expression): n is O.AssignmentExpression & { left: O.ArrayPattern } =>
  n.type === "AssignmentExpression" && n.operator === "=" && n.left.type === "ArrayPattern";

/** `[a, b] = [b, a]`, `[a, b] = pair()`: the values are held before the first assignment. */
export function lowerExchange(n: O.AssignmentExpression & { left: O.ArrayPattern }, source: string, read: (e: O.Expression) => Expr, target: (n: O.AssignmentTarget) => Expr): Stmt {
  const pos = n.start;
  const places = n.left.elements.map(p => {
    if (!p || (p.type as string) === "RestElement" || p.type === "AssignmentPattern" || p.type === "ObjectPattern" || p.type === "ArrayPattern")
      throw new CompileError("[a, b] = ... assigns variables, fields and indexes", p?.start ?? pos, "[a, b] = [b, a];");
    return target(p as unknown as O.AssignmentTarget);
  });
  let count = 0;
  const names = places.map(() => {
    do count++; while (source.includes("held" + count));
    return "held" + count;
  });
  const held = { kind: "LetDecl" as const, type: undefined, mutable: false, pos };
  const list = n.right.type === "ArrayExpression" ? n.right.elements : undefined;
  if (list && (list.length !== places.length || list.some(x => !x || x.type === "SpreadElement")))
    throw new CompileError(`${places.length} values are expected`, n.right.start, "one value for each place: [a, b] = [b, a];");
  const reads: Stmt[] = list ? list.map((x, i) => ({ ...held, name: names[i]!, init: read(x as O.Expression) }))
    : [{ ...held, name: "", pattern: { kind: "ArrayPattern", elems: names.map(name => ({ name, pos })), pos }, init: read(n.right) }];
  const writes = places.map((place, i): Stmt =>
    ({ kind: "ExprStmt", expr: { kind: "AssignExpr", op: "=", target: place, value: { kind: "Identifier", name: names[i]!, pos }, pos }, pos }));
  return { kind: "Block", body: [...reads, ...writes], pos };
}
