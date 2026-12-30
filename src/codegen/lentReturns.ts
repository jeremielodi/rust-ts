// P8-1g: more functions and methods that return a reference instead of a copy.
//
//   top(): Row { return this.rows[0]; }        →  fn top(&self) -> &Row { &self.rows[0] }
//   grid.top().tags.length                     →  grid.top().tags.len()          (no copy)
//   const r = grid.top();                      →  let r = grid.top().clone();    (as before)
//
// The returned value can be a ternary, the variable of a loop or a literal text. A method lends
// only when the program reads a part of its result: elsewhere the copy would only move.
import type { CallExpr, Expr, ForOfStmt, LetDecl, MethodDecl, Program, Stmt } from "../ast.js";
import { borrowOf, type BorrowedReturn } from "./borrows.js";
import type { Ctx, FnSig, MethodInfo, TypeInfo } from "./context.js";
import { ATOM, emitExpr, inferType, rustStringLiteral, wrap } from "./expr.js";
import { forEachNode } from "./lending.js";
import { methodOf, writableResult } from "./mutableReturns.js";
import { containsTrait, isCopy, isString, renderType, type Ty } from "./types.js";

/** `p.a`, `names[i]`, `this.grid.rows[i].cells`: where the value is, and its type. */
interface Place { root: string; ty: Ty }

const names = (t: Ty, name: string): boolean => t.name === name || t.args.some(a => names(a, name));
const isText = (e: Expr): boolean => e.kind === "Literal" && e.litKind === "string";
const leaves = (e: Expr): Expr[] => e.kind === "ConditionalExpr" ? [...leaves(e.then), ...leaves(e.else)] : [e];

/** A value that a function can return as a reference: a text, an array or a plain structure. */
export function lendable(t: Ty, ctx: Ctx): boolean {
  if (isString(t)) return true;
  if (isCopy(t) || containsTrait(t) || t.typedBytes || t.size) return false;
  const info = ctx.types.get(t.name);
  return t.name === "Vec" || (!!info && !info.nativeType && !info.isTrait && !info.parameter && !info.unionInfo && !t.closed);
}

/** The returned values, when they all are parts of one argument (or of `this`). */
export function lentValues(body: Stmt, params: string[], sig: FnSig, ctx: Ctx, cls?: TypeInfo): { root: string; values: Set<Expr> } | undefined {
  const values: Expr[] = [], loops = new Map<string, ForOfStmt>(), declared: string[] = [];
  let clear = true;
  forEachNode(body, n => {
    if (n.kind === "ArrowExpr" || n.kind === "TryStmt" || n.kind === "MatchExpr" || n.kind === "SwitchStmt") clear = false;
    if (n.kind === "LetDecl") declared.push((n as LetDecl).name);
    if (n.kind === "ForOfStmt") {
      const loop = n as ForOfStmt;
      if (!loop.pattern && !loop.mutable && !loops.has(loop.name)) loops.set(loop.name, loop);
      declared.push(loop.name);
    }
    if (n.kind === "ReturnStmt") {
      const value = (n as Stmt & { kind: "ReturnStmt" }).value;
      if (value) values.push(...leaves(value));
    }
    return undefined;
  });
  if (!clear || declared.some((name, i) => params.includes(name) || declared.indexOf(name) !== i)) return undefined;
  const place = (e: Expr): Place | undefined => {
    if (e.kind === "ThisExpr") return cls && { root: "this", ty: { name: cls.name, args: [] } };
    if (e.kind === "Identifier") {
      const loop = loops.get(e.name), list = loop && place(loop.iterable);
      if (list) return list.ty.name === "Vec" && !list.ty.size && !list.ty.typedBytes ? { root: list.root, ty: list.ty.args[0]! } : undefined;
      const p = declared.includes(e.name) ? undefined : sig.params.find(p => p.name === e.name);
      return p && p.mode === "ref" && !p.ty.trait ? { root: p.name, ty: p.ty } : undefined;
    }
    if ((e.kind !== "MemberExpr" && e.kind !== "IndexExpr") || e.optional || (e.kind === "MemberExpr" && e.nonNull)) return undefined;
    const from = place(e.object);
    if (!from) return undefined;
    if (e.kind === "IndexExpr") return from.ty.name === "Vec" && !from.ty.size && !from.ty.typedBytes ? { root: from.root, ty: from.ty.args[0]! } : undefined;
    const info = ctx.types.get(from.ty.name), field = info?.fields.get(e.property);
    return field && !field.optional && !field.boxedLink && !field.generatorShared && !info!.typeParams?.some(p => names(field.ty, p.name)) && !info!.layout ? { root: from.root, ty: field.ty } : undefined;
  };
  const roots = new Set<string>();
  for (const v of values) {
    if (isText(v) && isString(sig.ret)) continue;
    const found = v.kind === "Identifier" && !loops.has(v.name) || v.kind === "ThisExpr" ? undefined : place(v);
    if (!found || renderType(found.ty) !== renderType(sig.ret)) return undefined;
    roots.add(found.root);
  }
  const [root] = roots;
  return root !== undefined && roots.size === 1 ? { root, values: new Set(values) } : undefined;
}

/** `return ok ? this.a : this.b;` in a function that lends. */
export function emitLentValue(value: Expr, values: Set<Expr>, ctx: Ctx): string | undefined {
  if (value.kind === "ConditionalExpr" && leaves(value).every(v => values.has(v)))
    return `if ${emitExpr(value.test, ctx)} { ${emitLentValue(value.then, values, ctx)} } else { ${emitLentValue(value.else, values, ctx)} }`;
  if (!values.has(value)) return undefined;
  if (isText(value)) return rustStringLiteral(String((value as Expr & { kind: "Literal" }).value));
  if (value.kind === "Identifier") return emitExpr(value, ctx);
  return value.kind === "MemberExpr" || value.kind === "IndexExpr" ? "&" + wrap(value, ctx, ATOM) : undefined;
}

// ---------- methods ----------

interface Home { decl: MethodDecl; cls: TypeInfo; ctx: Ctx }
const homes = new WeakMap<MethodInfo, Home>();
/** The methods whose result is read in place somewhere. */
const wanted = new WeakSet<MethodInfo>();
const plans = new WeakMap<MethodInfo, BorrowedReturn | null>();

export function recordMethods(program: Program, ctx: Ctx): void {
  for (const s of program.body) if (s.kind === "ClassDecl" && !s.typeParams?.length) {
    const cls = ctx.types.get(s.name);
    for (const decl of s.methods) {
      const sig = cls?.methods.get(decl.name);
      if (sig) homes.set(sig, { decl, cls: cls!, ctx });
    }
  }
}

/** `grid.top().tags`: the ownership pass reads a part of the result. */
export function wantLentMethod(e: CallExpr, ctx: Ctx): void {
  const sig = methodOf(e, ctx)?.sig;
  if (sig && homes.has(sig)) wanted.add(sig);
}

/** The method returns a reference. Asked once the modes of the whole program are known. */
export function lentMethod(sig: MethodInfo): BorrowedReturn | undefined {
  if (!wanted.has(sig)) return undefined;
  const known = plans.get(sig);
  if (known !== undefined) return known ?? undefined;
  const { decl, cls, ctx } = homes.get(sig)!;
  const fits = decl.body && sig.receiver === "ref" && !decl.isStatic && !decl.async && !decl.generator && !decl.typeParams?.length && !decl.body.contracts?.length &&
    !sig.lends && !cls.operators && !cls.layout && !ctx.errors.results.has(sig) && lendable(sig.ret, ctx) && !writableResult(sig, "") &&
    !sig.params.some(p => p.input || p.rest) && ![...cls.traits].some(t => ctx.types.get(t)?.methods.has(decl.name));
  const found = fits ? lentValues(decl.body!, decl.params.map(p => p.name), sig, ctx, cls) : undefined;
  const plan: BorrowedReturn | undefined = found?.root === "this" ? { kind: "field", param: -1, value: [...found.values][0]!, others: found.values } : undefined;
  plans.set(sig, plan ?? null);
  return plan;
}

export function lentMethodCall(e: CallExpr, ctx: Ctx): BorrowedReturn | undefined {
  if (e.callee.kind !== "MemberExpr" || e.optional) return undefined;
  const sig = methodOf(e, ctx)?.sig;
  return sig && lentMethod(sig);
}

// ---------- texts that are shown or compared ----------

/** Reads that leave every object as it is. */
const READS = new Set(["toUpperCase", "toLowerCase", "trim", "startsWith", "endsWith", "includes", "join", "toFixed", "toString", "get", "has", "indexOf", "slice"]);

/** Nothing in `e` changes, moves or locks a value: a reference can be kept beside it. */
function calm(e: Expr, ctx: Ctx): boolean {
  let quiet = true;
  forEachNode(e, n => {
    if (["ArrowExpr", "AssignExpr", "AwaitExpr", "NewExpr", "MatchExpr"].includes(n.kind as string)) quiet = false;
    if (n.kind !== "CallExpr" || !quiet) return undefined;
    const call = n as Expr & { kind: "CallExpr" }, c = call.callee;
    const sig = c.kind === "Identifier" && !ctx.lookup(c.name) ? ctx.fns.get(c.name) : methodOf(call, ctx)?.sig;
    if (sig) quiet = (!("receiver" in sig) || sig.receiver === "ref") && !sig.async && !sig.params.some(p => p.mode === "mut" || (p.mode === "owned" && !isCopy(p.ty)));
    else quiet = c.kind === "MemberExpr" && READS.has(c.property);
    return undefined;
  });
  return quiet;
}

function local(e: Expr, ctx: Ctx): boolean {
  // `s.first().key()`: a part of a local value too.
  if (e.kind === "CallExpr") return borrowOf(e, ctx)?.kind === "field" && (e.callee.kind !== "MemberExpr" || local(e.callee.object, ctx));
  return e.kind === "ThisExpr" || (e.kind === "Identifier" ? !!ctx.lookup(e.name) : (e.kind === "MemberExpr" || e.kind === "IndexExpr") && local(e.object, ctx));
}

/** `console.log(t.label())`, `t.label() === "main"`: the text itself, without a copy. */
export function readTexts(parts: Expr[], ctx: Ctx): void {
  if (parts.length > 1 && !parts.every(e => calm(e, ctx))) {
    // `console.log(t.top().name, t.hit())`: the reference would live through the change, a copy does not.
    for (const part of parts) forEachNode(part, n => {
      if (n.kind === "CallExpr" && ctx.readInPlace.has(n as Expr) && borrowOf(n as CallExpr, ctx)) ctx.readInPlace.delete(n as Expr);
      return undefined;
    });
    return;
  }
  const lent = parts.filter((e): e is CallExpr => e.kind === "CallExpr" && !ctx.readInPlace.has(e) &&
    (e.callee.kind !== "MemberExpr" || local(e.callee.object, ctx)) && isString(inferType(e, ctx)) && borrowOf(e, ctx)?.kind === "field");
  if (lent.length && parts.every(e => calm(e, ctx))) lent.forEach(e => ctx.readInPlace.add(e));
}

/** `show(t.top())`: the reference itself, when the call changes and moves nothing else. */
export function lendsArgument(a: Expr, args: Expr[], sig: FnSig, ctx: Ctx): boolean {
  if (a.kind !== "CallExpr" || !local(a, ctx) || ("receiver" in sig && sig.receiver !== "ref")) return false;
  if (sig.params.some(p => p.mode === "mut" || (p.mode === "owned" && !isCopy(p.ty))) || !args.every(x => calm(x, ctx))) return false;
  ctx.readInPlace.add(a);
  return true;
}

/** The same, for the ownership pass: the methods that would lend. */
export function wantTexts(parts: Expr[], ctx: Ctx): void {
  for (const e of parts) if (e.kind === "CallExpr" && isString(inferType(e, ctx))) wantLentMethod(e, ctx);
}
