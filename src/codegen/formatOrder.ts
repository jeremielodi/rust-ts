// `console.log(s.count, s.change())`: JavaScript reads count before change() modifies s.
// println! borrows s.count for the whole call, so the values read before are copied first:
//
//   { let arg = s.count; println!("{arg} {}", s.change()) }
//
// An object or an array is printed as it is after the call, since JavaScript passes a reference:
//
//   console.log(xs, xs.pop())   →   { let arg = xs.pop(); println!("{xs:?} {arg:?}") }
import type { Expr } from "../ast.js";
import { modified } from "./argumentOrder.js";
import type { Ctx } from "./context.js";
import { emitOwned, inferType } from "./expr.js";
import { overlaps, path } from "./lending.js";
import { isCopy, isString } from "./types.js";

/** The parts to write in the format, with the lines to write before it. */
export function orderFormat<P extends { text: string } | { expr: Expr }>(parts: P[], ctx: Ctx, emit: (parts: P[]) => string): string {
  const exprs = parts.map(p => "expr" in p ? p.expr : undefined);
  const plain = (e: Expr | undefined) => !e || e.kind === "Literal" || !!path(e);
  if (exprs.every(plain)) return emit(parts);
  const value = (e: Expr) => { const t = inferType(e, ctx); return isCopy(t) || isString(t); };
  let last = -1;
  exprs.forEach((e, i) => {
    if (plain(e)) return;
    const changes = modified(e!, ctx);
    if (!changes.length) return;
    exprs.slice(0, i).forEach((before, j) => {
      const place = before && path(before);
      if (place && changes.some(c => overlaps(c, place))) last = Math.max(last, value(before) ? j : i);
    });
  });
  if (last < 0) return emit(parts);
  ctx.pushScope();
  const lets: string[] = [];
  const ordered = parts.map((p, i): P => {
    if (i > last || !("expr" in p) || p.expr.kind === "Literal" || (path(p.expr) && !value(p.expr))) return p;
    const ty = inferType(p.expr, ctx);
    const name = ctx.freshName("arg");
    lets.push(`let ${name} = ${emitOwned(p.expr, ctx)};`);
    ctx.declare(name, { rustName: name, ty, mutable: false });
    return { ...p, expr: { kind: "Identifier", name, pos: p.expr.pos } };
  });
  const code = emit(ordered);
  ctx.popScope();
  return `{ ${lets.join(" ")} ${code} }`;
}
