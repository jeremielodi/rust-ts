// An index that reads the list it writes to: `rows[rows.length - 1].push(x)`, `xs[xs.length - 1] = 5`.
// Rust borrows the list for the change before it computes the index, and refuses the program.
// The index is computed first, as JavaScript does:
//   xs[xs.length - 1] = 5;  →  { let index = ((xs.len() as i32) - 1) as usize; xs[index] = 5; }
import type { AssignExpr, CallExpr, Expr } from "../ast.js";
import { blockCalls } from "./argumentOrder.js";
import type { Ctx } from "./context.js";
import { indexCode, inferType } from "./expr.js";
import { forEachNode } from "./lending.js";
import { ty } from "./types.js";

type IndexExpr = Expr & { kind: "IndexExpr" };

/** The indices on the way to a place that is written, when they read the variable that it starts from. */
function readingIndices(place: Expr, ctx: Ctx): IndexExpr[] {
  const found: IndexExpr[] = [];
  let root = place;
  for (;;) {
    if (root.kind === "MemberExpr" || root.kind === "IndexExpr") {
      if (root.kind === "IndexExpr" && inferType(root.object, ctx).name === "Vec" && !inferType(root.object, ctx).size) found.unshift(root);
      root = root.object;
    } else if (root.kind === "CastExpr") root = root.value;
    else break;
  }
  if (root.kind !== "Identifier" && root.kind !== "ThisExpr") return [];
  const same = (n: { kind: string }): boolean => n.kind === root.kind && (root.kind === "ThisExpr" || (n as { name?: string }).name === (root as { name?: string }).name);
  return found.filter(e => {
    let reads = false;
    forEachNode(e.index, n => { if (same(n)) reads = true; return undefined; });
    return reads && !ctx.firstIndices.has(e);
  });
}

/** Emits with the indices of `places` in variables; `lets` declares the ones that the code uses. */
export function withIndices(places: Expr[], ctx: Ctx, emit: () => string): { lets: string[]; code: string } {
  const indices = places.flatMap(p => readingIndices(p, ctx));
  if (!indices.length) return { lets: [], code: emit() };
  ctx.pushScope();
  const lets: [string, string][] = [];
  for (const e of indices) {
    const value = indexCode(e, ctx), name = ctx.freshName("index");
    ctx.declare(name, { rustName: name, ty: ty("usize"), mutable: false });
    ctx.firstIndices.set(e, name);
    lets.push([name, `let ${name} = ${value};`]);
  }
  try {
    const code = emit();
    return { lets: lets.filter(([name]) => new RegExp(`\\b${name}\\b`).test(code)).map(([, text]) => text), code };
  } finally {
    ctx.popScope();
    for (const e of indices) ctx.firstIndices.delete(e);
  }
}

/** `rows[rows.length - 1].push(x)`, `add(rows[rows.length - 1])`. */
export function callIndicesFirst(e: CallExpr, ctx: Ctx, emit: () => string): string {
  const places = [...e.callee.kind === "MemberExpr" ? [e.callee.object] : [], ...e.args].filter(x => ctx.writes.has(x));
  const discarded = ctx.discarded === e;
  const { lets, code } = withIndices(places, ctx, emit);
  if (!lets.length) return code;
  blockCalls.add(e);
  return `{ ${lets.join(" ")} ${code}${discarded && !code.endsWith("}") ? ";" : ""} }`;
}

/** `xs[xs.length - 1] = 5`, `rows[rows.length - 1].total += 2`. */
export function assignIndicesFirst(e: AssignExpr, ctx: Ctx, emit: () => string): string {
  const { lets, code } = withIndices([e.target], ctx, emit);
  return lets.length ? `{ ${lets.join(" ")} ${code}${code.endsWith("}") ? "" : ";"} }` : code;
}
