// `bag.size(bag.put(1))`: JavaScript computes the argument, which modifies bag, then calls
// size. Rust borrows bag for the whole call, so such arguments are computed first:
//
//   { let arg = bag.put(1); bag.size(arg) }
import type { AssignExpr, CallExpr, Expr } from "../ast.js";
import { fail, mutators, type Ctx, type FnSig } from "./context.js";
import { callSig, emitOwned, inferType } from "./expr.js";
import { forEachNode, overlaps, path } from "./lending.js";
import { isKnown, isString, type Ty } from "./types.js";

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

/** `last(xs).add(xs.length)`, `xs[0].tags.push(xs[1].name)`: the argument reads what the receiver borrows for writing. */
export function readBeforeWrite(e: CallExpr, ctx: Ctx, emit: (call: CallExpr) => string): string {
  const c = e.callee;
  if (c.kind !== "MemberExpr" || !ctx.writes.has(c.object) || e.args.every(a => a.kind === "Literal" || a.kind === "ArrowExpr")) return emit(e);
  const reads = readsOf(c.object, ctx);
  const last = !reads ? -1 : e.args.map(a => a.kind !== "ArrowExpr" && a.kind !== "SpreadExpr" && isKnown(inferType(a, ctx)) && reads(a)).lastIndexOf(true);
  // `last(xs).add(xs.push(x))`: JavaScript chooses the element before the argument changes xs.
  const changing = reads && holdsCall(c.object) ? e.args.find(a => a.kind !== "ArrowExpr" && modified(a, ctx).some(p => reads.roots.has(p[0]!))) : undefined;
  if (changing) fail("this argument changes the value that the call modifies", changing.pos, "compute it first: const x = ...;");
  if (last < 0) return emit(e);
  ctx.pushScope();
  const lets: string[] = [];
  const args = e.args.map((a, i) => i > last || a.kind === "Literal" || a.kind === "ArrowExpr" || a.kind === "SpreadExpr" ? a : computed(a, lets, ctx));
  const call: CallExpr = { ...e, args };
  if (ctx.writes.has(e)) ctx.writes.add(call);
  if (ctx.readInPlace.has(e)) ctx.readInPlace.add(call);
  const discarded = ctx.discarded === e;
  if (discarded) ctx.discarded = call;
  const code = emit(call);
  ctx.popScope();
  blockCalls.add(e);
  return `{ ${lets.join(" ")} ${code}${discarded && !code.endsWith("}") ? ";" : ""} }`;
}

/** `xs[0].name += xs[1].name`: the same for a text added to an element. */
export function appendBeforeWrite(e: AssignExpr, ctx: Ctx, emit: (assign: AssignExpr) => string): string {
  if (e.op !== "+=" || e.value.kind === "Literal" || !isString(inferType(e.target, ctx)) || !isString(inferType(e.value, ctx)) || !readsOf(e.target, ctx)?.(e.value)) return emit(e);
  ctx.pushScope();
  const lets: string[] = [];
  const code = emit({ ...e, value: computed(e.value, lets, ctx) });
  ctx.popScope();
  return `{ ${lets.join(" ")} ${code}; }`;
}

function computed(a: Expr, lets: string[], ctx: Ctx): Expr {
  const ty = inferType(a, ctx), name = ctx.freshName("arg");
  lets.push(`let ${name} = ${emitOwned(a, ctx, ty)};`);
  ctx.declare(name, { rustName: name, ty, mutable: true });
  return { kind: "Identifier", name, pos: a.pos };
}

/** Does an expression read the value that `target` is a part of? Undefined when Rust borrows it only for the change. */
function readsOf(target: Expr, ctx: Ctx): (((a: Expr) => boolean) & { roots: Set<string> }) | undefined {
  // `v.push(v.length)` compiles: only an element or a returned value is borrowed before the arguments.
  const roots = new Set<string>();
  let through = false;
  const walk = (x: Expr): void => {
    if (x.kind === "Identifier") roots.add(x.name);
    else if (x.kind === "ThisExpr") roots.add("this");
    else if (x.kind === "MemberExpr") walk(x.object);
    else if (x.kind === "CastExpr") walk(x.value);
    else if (x.kind === "IndexExpr") { through = true; walk(x.object); }
    else if (x.kind === "CallExpr") {
      through = true;
      if (x.callee.kind === "MemberExpr") walk(x.callee.object);
      else x.args.forEach(a => { if (ctx.writes.has(a)) walk(a); });
    }
  };
  walk(target);
  if (!through || !roots.size) return undefined;
  return Object.assign((a: Expr): boolean => {
    let found = false;
    forEachNode(a, n => {
      if (n.kind === "Identifier" && roots.has((n as { name?: string }).name ?? "") || (n.kind === "ThisExpr" && roots.has("this"))) found = true;
      return undefined;
    });
    return found;
  }, { roots });
}

function holdsCall(e: Expr): boolean {
  return e.kind === "CallExpr" || ((e.kind === "MemberExpr" || e.kind === "IndexExpr") && holdsCall(e.object)) || (e.kind === "CastExpr" && holdsCall(e.value));
}
