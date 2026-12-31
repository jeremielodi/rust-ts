// [key, value] pairs: an array literal is a tuple where a list of entries is expected.
//
//   new Map(users.map(u => [u.id, u]))              Object.fromEntries(users.map(u => [u.name, u.age]))
//   [name, count] as [string, int]                  [name, count] as const
//
// Found while parsing: the literal keeps its place in the tree, marked with `tuple`.
import type { Block, CallExpr, Expr, NewExpr, Stmt, TypeNode } from "./ast.js";

/** The values of the returns of a callback, without those of the functions declared in it. */
function returned(body: Stmt): Expr[] {
  switch (body.kind) {
    case "ReturnStmt": return body.value ? [body.value] : [];
    case "Block": return body.body.flatMap(returned);
    case "IfStmt": return [...returned(body.then), ...(body.else ? returned(body.else) : [])];
    default: return [];
  }
}

const values = (body: Expr | Block): Expr[] => (body.kind === "Block" ? returned(body) : [body]);

function markPair(e: Expr): void {
  if (e.kind === "ConditionalExpr") { markPair(e.then); markPair(e.else); }
  if (e.kind === "ArrayExpr" && !e.tuple && e.items.length === 2 && e.items.every(i => i.value.kind !== "SpreadExpr")) e.tuple = true;
}

/** The entries given to `new Map(...)` or `Object.fromEntries(...)`. */
function markEntries(e: Expr): void {
  if (e.kind === "ArrayExpr") return e.items.forEach(i => (i.value.kind === "SpreadExpr" ? markEntries(i.value.value) : markPair(i.value)));
  if (e.kind === "ConditionalExpr") { markEntries(e.then); markEntries(e.else); return; }
  if (e.kind !== "CallExpr" || e.callee.kind !== "MemberExpr") return;
  const { object, property } = e.callee, callback = e.args[0];
  if ((property === "map" || property === "flatMap") && callback?.kind === "ArrowExpr")
    return values(callback.body).forEach(property === "map" ? markPair : markEntries);
  // The entries keep their type through these methods.
  if (["filter", "slice", "sort", "reverse", "concat", "toSorted", "toReversed", "toArray", "take", "drop"].includes(property)) markEntries(object);
}

export function lowerEntries<E extends CallExpr | NewExpr>(e: E): E {
  const first = e.args[0];
  if (!first) return e;
  if (e.kind === "NewExpr") { if (e.className === "Map") markEntries(first); }
  else if (e.callee.kind === "MemberExpr" && e.callee.property === "fromEntries" && e.callee.object.kind === "Identifier" && e.callee.object.name === "Object") markEntries(first);
  return e;
}

/** `[a, b] as [string, int]` and `[a, b] as const` are tuples. */
export function lowerTupleCast(value: Expr, target: TypeNode): Expr | undefined {
  if (value.kind !== "ArrayExpr" || value.items.some(i => i.value.kind === "SpreadExpr")) return undefined;
  if (target.kind === "TupleType") return { ...value, tuple: target };
  return target.kind === "TypeRef" && target.name === "const" && value.items.length > 1 ? { ...value, tuple: true } : undefined;
}
