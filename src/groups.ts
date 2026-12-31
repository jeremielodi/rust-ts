// Object.groupBy(list, x => key) and Map.groupBy(list, x => key), prepared while parsing: the
// function gives the pairs [key, x], which codegen/groupBy.ts puts in the groups.
//
//   Object.groupBy(users, u => u.city)   →   Object.groupBy(users.map(u => [u.city, u]))
import type { ArrowExpr, Block, CallExpr, Expr, Stmt } from "./ast.js";
import { CompileError } from "./diagnostics.js";

const USAGE = "Object.groupBy(users, u => u.city)";

export function lowerGroups(e: CallExpr): CallExpr {
  const c = e.callee;
  // reduce<Record<string, int>>((counts, x) => ..., {}): the type goes to the first parameter.
  if (c.kind === "MemberExpr" && c.property === "reduce" && e.typeArgs?.length === 1 && e.args[0]?.kind === "ArrowExpr" && e.args[0].params[0]) {
    const [callback, ...others] = e.args, [total, ...params] = callback.params;
    return { ...e, typeArgs: undefined, args: [{ ...callback, params: [{ ...total!, type: total!.type ?? e.typeArgs[0] }, ...params] }, ...others] };
  }
  if (c.kind !== "MemberExpr" || c.property !== "groupBy" || c.object.kind !== "Identifier" || !["Object", "Map"].includes(c.object.name)) return e;
  const [list, arrow] = e.args;
  if (!list || arrow?.kind !== "ArrowExpr" || e.args.length !== 2) throw new CompileError(`${c.object.name}.groupBy takes a list and an arrow function`, e.pos, USAGE);
  const pairs: CallExpr = { kind: "CallExpr", callee: { kind: "MemberExpr", object: list, property: "map", pos: list.pos }, args: [pairing(arrow)], pos: e.pos };
  return { ...e, args: [pairs] };
}

/** The same function, which gives its element with its key. */
function pairing(arrow: ArrowExpr): ArrowExpr {
  const [first, ...others] = arrow.params, pos = arrow.pos;
  // ({ city }) => city: the element needs a name.
  const name = first?.pattern || !first ? "grouped" : first.name;
  const param = first && !first.pattern ? first : { name, type: first?.type, pos };
  const pair = (key: Expr): Expr => ({ kind: "ArrayExpr", tuple: true, endComments: [], pos: key.pos,
    items: [key, { kind: "Identifier" as const, name, pos }].map(value => ({ comments: [], value })) });
  const opened: Stmt[] = first?.pattern ? [{ kind: "LetDecl", name: "", pattern: first.pattern, type: undefined, mutable: false, init: { kind: "Identifier", name, pos }, pos }] : [];
  const result = (s: Stmt): Stmt => {
    switch (s.kind) {
      case "ReturnStmt": return s.value ? { ...s, value: pair(s.value) } : s;
      case "Block": return { ...s, body: s.body.map(result) };
      case "IfStmt": return { ...s, then: result(s.then), else: s.else && result(s.else) };
      case "LoopStmt": case "ForOfStmt": return { ...s, body: result(s.body) };
      case "SwitchStmt": case "TryStmt": throw new CompileError("the function of groupBy returns its key outside switch and try", s.pos, "write a function that gives the key, and call it here");
      default: return s;
    }
  };
  const body: Expr | Block = arrow.body.kind === "Block" ? { ...arrow.body, body: [...opened, ...arrow.body.body.map(result)] }
    : opened.length ? { kind: "Block", body: [...opened, { kind: "ReturnStmt", value: pair(arrow.body), pos }], pos } : pair(arrow.body);
  return { ...arrow, params: [param, ...others], returnType: undefined, body };
}
