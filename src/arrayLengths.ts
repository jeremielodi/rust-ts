// Array.from with a function, written with map while parsing:
//
//   Array.from({ length: n }, (_, i) => i * 2)   →  Array.from(new Array(n).keys()).map(i => i * 2)
//   Array.from(xs, x => x + 1)                   →  Array.from(xs).map(x => x + 1)
//   [...Array(n).keys()]                         →  Array.from(new Array(n).keys())
//
// new Array(n).keys() is the range 0..n in Rust (codegen/lazyChains.ts): no array is built for it.
import type { CallExpr, Expr } from "./ast.js";
import { CompileError } from "./diagnostics.js";

const USAGE = "Array.from({ length: n }, (_, i) => i * 2)";

const isArray = (e: Expr): boolean => e.kind === "Identifier" && e.name === "Array";

function reads(node: unknown, name: string): boolean {
  if (!node || typeof node !== "object") return false;
  const n = node as { kind?: string; name?: string };
  return (n.kind === "Identifier" && n.name === name) || Object.values(node).some(value => reads(value, name));
}

const call = (object: Expr, property: string, args: Expr[], pos: number): CallExpr =>
  ({ kind: "CallExpr", callee: { kind: "MemberExpr", object, property, pos }, args, pos });

/** The n of { length: n }. */
function lengthOf(e: Expr): Expr | undefined {
  return e.kind === "ObjectExpr" && e.fields.length === 1 && e.fields[0]!.name === "length" ? e.fields[0]!.value : undefined;
}

export function lowerArrayLength(e: CallExpr, source: string): CallExpr {
  const c = e.callee;
  if (c.kind !== "MemberExpr" || /\b(?:class|const|let|function|import)\s+Array\b/.test(source)) return e;
  // Array(n).keys() → new Array(n).keys()
  const made = c.object;
  if (c.property === "keys" && made.kind === "CallExpr" && isArray(made.callee) && made.args.length === 1)
    return { ...e, callee: { ...c, object: { kind: "NewExpr", className: "Array", args: made.args, pos: made.pos } } };
  if (c.property !== "from" || !isArray(c.object)) return e;
  const [from, arrow] = e.args, length = from && lengthOf(from);
  if (!from || e.args.length > 2 || (!length && !arrow)) return e;
  if (!length) return call({ ...e, args: [from] }, "map", [arrow!], e.pos);
  if (!arrow) throw new CompileError("the elements of the array need a value", e.pos, USAGE);
  if (arrow.kind !== "ArrowExpr") throw new CompileError("Array.from({ length }) expects an arrow function", arrow.pos, USAGE);
  const [none, ...params] = arrow.params;
  if (none && reads(arrow.body, none.name)) throw new CompileError(`\`${none.name}\` is always undefined here`, none.pos, `the index is the second parameter: ${USAGE}`);
  // A negative length gives an empty array here, and an error in new Array(n).
  const range = call({ kind: "NewExpr", className: "Array", args: [length], anyLength: true, pos: length.pos }, "keys", [], length.pos);
  return call({ ...e, args: [range] }, "map", [{ ...arrow, params }], e.pos);
}
