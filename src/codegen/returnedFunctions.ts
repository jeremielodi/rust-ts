// P8-9i: the errors of a function returned by another one reach a try/catch.
//
//   function above(min: int): (n: int) => int { return n => check(n, min); }
//   const read = above(3);
//   try { read(1); } catch { ... }
//     →  fn above(min: i32) -> impl Fn(i32) -> Result<i32, crate::RustTsError> {
//            move |n: i32| -> Result<i32, crate::RustTsError> { ... }
//        }
//
// The function returned has its own signature in the analysis (callbackParams.ts): it owns the
// errors of the arrow function written after `return`, and `read(1)` is a call to it.
import type { ArrowExpr, Expr, LetDecl } from "../ast.js";
import { givenTo, giveArrow, heldFunction, holdFunction } from "./callbackParams.js";
import { fail, type Ctx, type ErrorFlow, type FnSig } from "./context.js";
import { emitClosure, emitExpr, inferType } from "./expr.js";
import { ERROR, ty, type Ty } from "./types.js";

/** `return check;`, `return above(3);`: the value, with the function that returns it. */
const returned = new WeakMap<object, FnSig>();
/** `const g = n => n + k; return g;`: the closure leaves the function, and owns what it reads. */
const leaving = new WeakSet<object>();

/** The parts of a returned value that are functions: both branches of a ternary. */
export function returnedParts(value: Expr): Expr[] {
  return value.kind === "ConditionalExpr" ? [...returnedParts(value.then), ...returnedParts(value.else)] : [value];
}

/** Remembers that the function `to` returns this value. */
export function giveReturned(value: Expr, to: FnSig | undefined): void {
  if (value.kind === "ArrowExpr") giveArrow(value, to);
  else if (to) returned.set(value, to);
  if (to && value.kind === "CallExpr") for (const a of value.args) if (a.kind === "Identifier") lastUse.add(a);
}

/** `return then(f, g);`: the last use of f and g. */
const lastUse = new WeakSet<object>();

/** `then(parse, between(1, 9))`: the function returned keeps the one made here, which has no other owner. */
export const movesFunction = (a: Expr, sig: FnSig, ctx: Ctx): boolean =>
  sig.ret.name === "Fn" && (a.kind === "CallExpr" || (lastUse.has(a) && a.kind === "Identifier" && !!ctx.lookup(a.name)));

/** True when this is new: the analysis starts again. */
export function markLeaving(decl: object | undefined): boolean {
  const d = decl as Partial<LetDecl> | undefined;
  if (d?.kind !== "LetDecl" || d.mutable || d.init?.kind !== "ArrowExpr" || leaving.has(d)) return false;
  leaving.add(d);
  return true;
}

export const leaves = (s: LetDecl): boolean => leaving.has(s);

/** The function that a call returns: `above(3)`. */
export function madeBy(e: Expr | undefined, ctx: Ctx): FnSig | undefined {
  if (e?.kind !== "CallExpr" || e.awaited) return undefined;
  const callee = ctx.errors.byNode.get(e)?.callee;
  return callee && (callee.origin ?? callee).returns;
}

/** The result type of a function: `(n: int) => int` returns a Result when its errors go on. */
export function returnedTy(sig: FnSig, flow: ErrorFlow, t = sig.ret): Ty {
  const own = (sig.origin ?? sig).returns;
  return t.name === "Fn" && own && flow.results.has(own)
    ? { ...t, args: [...t.args.slice(0, -1), ty("Result", t.args.at(-1)!, ERROR)] } : t;
}

/** `const g = (n: int): int => n + k;` returned later. */
export function leavingArrow(s: LetDecl, code: string, ctx: Ctx): string {
  if (!leaving.has(s) || !/^\|/.test(code)) return code;
  if (ctx.mutated.has(s.init!)) fail("a function that modifies a variable is returned where it is written", s.pos, "return (...) => { ... };");
  return "move " + code;
}

/** `return check;`, `return above(3);`: adapted when only one of the two returns its errors. */
export function emitReturnedFunction(value: Expr, ret: Ty, ctx: Ctx): string | undefined {
  const to = returned.get(value);
  if (!to || ret.name !== "Fn") return undefined;
  const local = value.kind === "Identifier" ? ctx.lookup(value.name) : undefined;
  const from = value.kind !== "Identifier" ? madeBy(value, ctx) : local ? heldFunction(local.decl) : ctx.fns.get(value.name);
  const results = ctx.errors.results, fails = results.has(to), returns = !!from && results.has(from);
  if (fails === returns) return !fails ? undefined : value.kind !== "Identifier" ? emitExpr(value, ctx) : local?.rustName ?? ctx.functionPath(value.name);
  const pos = value.pos;
  const params = ret.args.slice(0, -1).map((_, i) => ({ name: "arg" + i, type: undefined, pos }));
  const args = params.map((p): Expr => ({ kind: "Identifier", name: p.name, pos }));
  const wrapped = (callee: Expr): string => "move " + emitClosure({ kind: "ArrowExpr", pos, params, returnType: undefined,
    body: { kind: "CallExpr", callee, args, pos } } as ArrowExpr, ctx, ret, undefined, undefined, fails, true);
  if (value.kind === "Identifier") return wrapped(value);
  return adaptMade(value, from, ctx, wrapped);
}

/** `apply(above(3))`: the function is made once, before the closure that calls it. */
export function adaptMade(value: Expr, from: FnSig | undefined, ctx: Ctx, wrapped: (callee: Expr) => string): string {
  const name = ctx.freshName("made"), decl = {};
  holdFunction(decl, from);
  ctx.pushScope();
  try {
    const made = emitExpr(value, ctx);
    ctx.declare(name, { rustName: name, ty: inferType(value, ctx), mutable: false, decl });
    return `{\n    let ${name} = ${made};\n    ${wrapped({ kind: "Identifier", name, pos: value.pos }).replace(/\n/g, "\n    ")}\n}`;
  } finally {
    ctx.popScope();
  }
}

/** The arrow function returns its errors. */
export const arrowFails = (arrow: ArrowExpr, ctx: Ctx): boolean => {
  const sig = givenTo(arrow);
  return !!sig && ctx.errors.results.has(sig);
};
