// `bag.size(bag.put(1))`: JavaScript computes the argument, which modifies bag, then calls
// size. Rust borrows bag for the whole call, so such arguments are computed first:
//
//   { let arg = bag.put(1); bag.size(arg) }
import type { CallExpr, Expr } from "../ast.js";
import { mutators, type Ctx, type FnSig } from "./context.js";
import { callSig, emitOwned, inferType } from "./expr.js";
import { forEachNode, overlaps, path } from "./lending.js";
import { isKnown, type Ty } from "./types.js";

/** The calls written as a block, parenthesized inside a larger expression. */
export const blockCalls = new WeakSet<Expr>();

/** The places that evaluating `e` modifies. */
export function modified(e: Expr, ctx: Ctx): string[][] {
  const found: string[][] = [];
  const add = (target: Expr) => { const p = path(target); if (p) found.push(p); };
  forEachNode(e, n => {
    const x = n as Expr;
    if (x.kind === "ArrowExpr") return false;
    if (x.kind === "AssignExpr") add(x.target);
    if (x.kind !== "CallExpr") return undefined;
    const callee = x.callee;
    if (callee.kind === "MemberExpr" && path(callee.object)) {
      const owner = callee.object.kind === "ThisExpr" ? ctx.currentClass : ctx.types.get(inferType(callee.object, ctx).name);
      if (owner ? owner.methods.get(callee.property)?.receiver === "mut" : mutators.has(callee.property)) add(callee.object);
    }
    if (callee.kind === "Identifier" || callee.kind === "MemberExpr")
      callSig(x, ctx)?.params.forEach((p, i) => { if (p.mode === "mut" && x.args[i]) add(x.args[i]); });
    return undefined;
  });
  return found;
}

/**
 * The arguments of a call that borrows `receiver`, and what to write around it. Without an
 * argument that modifies a borrowed place, nothing changes.
 */
export function orderArguments(e: CallExpr, receiver: Expr | undefined, sig: FnSig, ctx: Ctx, emit: (args: Expr[]) => string): string {
  const simple = (a: Expr) => a.kind === "Identifier" || a.kind === "Literal" || a.kind === "ThisExpr" || a.kind === "ArrowExpr" || a.kind === "SpreadExpr";
  if (sig.params.some(p => p.rest) || e.args.every(simple)) return emit(e.args);
  const held = [receiver, ...e.args.filter((_, i) => ["ref", "mut"].includes(sig.params[i]?.mode ?? ""))]
    .map(a => a && path(a)).filter(p => !!p);
  const last = held.length ? e.args.map(a => !simple(a) && modified(a, ctx).some(p => held.some(h => overlaps(p, h)))).lastIndexOf(true) : -1;
  if (last < 0) return emit(e.args);
  ctx.pushScope();
  const lets: string[] = [];
  const args = e.args.map((a, i): Expr => {
    if (i > last || simple(a)) return a;
    const p = sig.params[i];
    const found = inferType(a, ctx);
    const ty: Ty = isKnown(found) || !p ? found : p.input ?? p.ty;
    const name = ctx.freshName("arg");
    lets.push(`let ${p?.mode === "mut" ? "mut " : ""}${name} = ${emitOwned(a, ctx, ty)};`);
    ctx.declare(name, { rustName: name, ty, mutable: true });
    return { kind: "Identifier", name, pos: a.pos };
  });
  const call = emit(args);
  ctx.popScope();
  blockCalls.add(e);
  return `{ ${lets.join(" ")} ${call}${ctx.discarded === e ? ";" : ""} }`;
}
