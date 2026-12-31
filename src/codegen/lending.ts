// P8-5c1: associated types that borrow (`@lends Item`), Rust's generic associated types.
//
//   /** @associatedType Item
//    *  @lends Item */
//   interface Lending<Item> { next(): Item | undefined; }
//     →  trait Lending { type Item<'a> where Self: 'a; fn next(&mut self) -> Option<Self::Item<'_>>; }
//
// A class returns a part of itself, without a copy: `type Item<'a> = &'a Vec<String>;`, or
// `&'a [String]` for every implementation once one of them returns a subarray. A bound names
// the item for any lifetime: `L: for<'a> Lending<Item<'a> = &'a Vec<String>>`.
//
// The value read by a caller is borrowed until its last use. Kept longer (pushed, returned,
// stored), it is copied, as every borrowed value of rust-ts; still read once its source has
// moved on, it is refused: JavaScript would see the source's new content.
import type { CallExpr, ClassDecl, Expr, LetDecl, Program, Stmt, TypeNode, TypeParam } from "../ast.js";
import { fail, rustName, type Ctx, type MethodInfo, type VarInfo } from "./context.js";
import { emitExpr, emitSlice, inferType, wrap, ATOM } from "./expr.js";
import { emitCondition } from "./truthiness.js";
import { isNone, noneTest } from "./optional.js";
import { isCopy, renderType, type Ty } from "./types.js";

export interface Lending {
  /** The associated type, whose `slices` tells how arrays are lent. */
  param: TypeParam;
  /** `Item | undefined`. */
  optional: boolean;
}

/** The returned values of the implementations, with what they lend. */
const lentReturns = new WeakMap<Expr, Lending>();
/** The calls emitted as the borrow itself, by the code that holds it. */
const raw = new WeakSet<Expr>();

/** `&'a Vec<T>`, or `&'a [T]` when the trait lends slices. */
export function lentType(t: Ty, param: TypeParam, uses?: Set<string>, lifetime = "'a "): string {
  return "&" + lifetime + (param.slices && t.name === "Vec" ? `[${renderType(t.args[0]!, uses)}]` : renderType(t, uses));
}

/**
 * The return type of a lending method: the reference, or the associated type in the trait and
 * in a generic class (rustc then knows that the class outlives the borrow).
 */
export function lentReturnType(lends: Lending, ret: Ty, projected: boolean, ctx: Ctx): string {
  const item = lends.optional ? ret.args[0]! : ret;
  const code = projected ? `Self::${lends.param.name}<'_>` : lentType(item, lends.param, ctx.uses, "");
  return " -> " + (lends.optional ? `Option<${code}>` : code);
}

/** Every node of a tree. */
export function forEachNode(node: unknown, visit: (node: { kind: string }, parent?: object) => boolean | void, parent?: object): void {
  if (Array.isArray(node)) return node.forEach(n => forEachNode(n, visit, parent));
  if (!node || typeof node !== "object") return;
  const n = node as { kind: string };
  if (typeof n.kind === "string" && visit(n, parent) === false) return;
  for (const value of Object.values(node)) forEachNode(value, visit, n);
}

// ---------- discovery ----------

/** Finds the lending methods, and checks that each implementation returns a part of itself. */
export function discoverLending(program: Program, ctx: Ctx): void {
  for (const s of program.body) {
    if (s.kind !== "InterfaceDecl") continue;
    for (const param of s.typeParams ?? []) {
      if (!param.lends) continue;
      if (param.bounds) fail(`the lent type ${param.name} cannot have a bound yet`, param.pos, "remove the bound, or remove @lends");
      const names = (t: Ty): boolean => t.name === param.name || t.args.some(names);
      let used = false;
      for (const m of s.methods) {
        const info = ctx.types.get(s.name)!.methods.get(m.name)!;
        if (info.params.some(p => names(p.ty) || (p.input && names(p.input))))
          fail(`the lent type ${param.name} can only be returned`, m.pos, "take the parameter with another type");
        if (!names(info.ret)) continue;
        const optional = info.ret.name === "Option" && info.ret.args[0]!.name === param.name;
        if ((!optional && info.ret.name !== param.name) || info.async)
          fail(`the lent type ${param.name} is returned alone, or with undefined`, m.pos, `${m.name}(): ${param.name} | undefined`);
        info.lends = { param, optional };
        used = true;
      }
      if (!used) fail(`no method returns the lent type ${param.name}`, param.pos, `add a method such as next(): ${param.name} | undefined`);
    }
  }
  const lending = (name: string): TypeParam | undefined => ctx.types.get(name)?.typeParams?.find(p => p.lends);
  if (![...ctx.types.keys()].some(lending)) return;
  refuseObjects(program, ctx, name => lending(name) && "lends its values");
  for (const s of program.body) if (s.kind === "ClassDecl")
    for (const p of s.typeParams ?? []) for (const bound of p.bounds ?? []) {
      const param = lending(bound);
      if (param) param.held = true;
    }
  const classes = program.body.filter((s): s is ClassDecl => s.kind === "ClassDecl" && s.implements.some(t => lending(t.name)));
  for (const s of classes) {
    const cls = ctx.types.get(s.name)!;
    for (const ref of s.implements) for (const [name, spec] of ctx.types.get(ref.name)!.methods)
      if (spec.lends) cls.methods.get(name)!.lends = spec.lends;
  }
  // The values returned, once every lending method is known: one may return the value of another.
  for (let changed = true; changed;) {
    changed = false;
    for (const s of classes) {
      ctx.currentClass = ctx.types.get(s.name)!;
      for (const p of s.typeParams ?? []) enterParam(p, ctx);
      for (const m of s.methods) {
        const lends = ctx.currentClass.methods.get(m.name)?.lends;
        if (!lends || !m.body) continue;
        if (m.body.contracts?.some(c => c.kind !== "requires"))
          fail("ensures is not supported on a method that lends its value yet", m.pos, "use requires, or remove @lends");
        forEachNode(m.body, n => {
          if (n.kind === "ArrowExpr") return false;
          const r = n as Stmt;
          if (r.kind === "ReturnStmt" && r.value && lendValue(r.value, lends, ctx)) changed = true;
        });
      }
      for (const p of s.typeParams ?? []) ctx.types.delete(p.name);
      ctx.currentClass = undefined;
    }
  }
  refuseBareSlices(program, lending);
  mergeLoops(program, ctx);
}

/** The bounds of a class parameter give the methods of `this.source.next()`. */
function enterParam(p: TypeParam, ctx: Ctx): void {
  const methods = new Map<string, MethodInfo>();
  for (const bound of p.bounds ?? [])
    for (const [name, m] of ctx.types.get(bound)?.methods ?? []) methods.set(name, m);
  ctx.types.set(p.name, { name: p.name, parameter: p, isClass: false, isTrait: false, traits: new Set(p.bounds),
    privateMembers: new Set(), fields: new Map(), methods, ctor: undefined });
}

/** Marks a returned value; true when the trait must now lend slices. */
function lendValue(e: Expr, lends: Lending, ctx: Ctx): boolean {
  if (e.kind === "ConditionalExpr") {
    lentReturns.set(e, lends);
    const then = lendValue(e.then, lends, ctx);
    return lendValue(e.else, lends, ctx) || then;
  }
  lentReturns.set(e, lends);
  if (isNone(e, ctx) || (path(e)?.[0] === "this" && path(e)!.length > 1)) return false;
  if (e.kind === "CallExpr" && e.callee.kind === "MemberExpr" && path(e.callee.object)?.[0] === "this") {
    const { object, property } = e.callee;
    const inner = lendingCall(e, ctx);
    let slices = !!inner?.param.slices;
    if (!inner) {
      if (property === "subarray" && inferType(object, ctx).name === "Vec") slices = true;
      else if (!isLookup(e, ctx)) refuse(e, lends);
    } else if (inner.optional && !lends.optional) refuse(e, lends);
    if (!slices || lends.param.slices) return false;
    return lends.param.slices = true;
  }
  return refuse(e, lends);
}

function refuse(e: Expr, lends: Lending): never {
  return fail(`${lends.param.name} is lent: the method must return a part of this`, e.pos,
    "return a field, an element (this.rows[i]), a subarray, or the value lent by a field; a new value or a local variable needs an interface without @lends");
}

/** `this.byId.get(id)`, `this.rows.find(...)`: they already give a reference in Rust. */
function isLookup(e: CallExpr, ctx: Ctx): boolean {
  if (e.callee.kind !== "MemberExpr") return false;
  const t = inferType(e.callee.object, ctx).name;
  return (t === "HashMap" && e.callee.property === "get") || (t === "Vec" && e.callee.property === "find");
}

/** Some traits cannot be trait objects (`why`: a lifetime in their type, a generic method): only a bound can name them. */
export function refuseObjects(program: Program, ctx: Ctx, why: (name: string) => string | undefined): void {
  const allowed = new Set<object>();
  forEachNode(program.body, n => {
    const decl = n as Partial<ClassDecl>;
    if (n.kind === "ClassDecl") decl.implements!.forEach(t => allowed.add(t));
    if ("typeParams" in n) decl.typeParams?.forEach(p => p.boundTypes?.forEach(t => t && allowed.add(t)));
    const members = n as { methods?: { typeParams?: TypeParam[] }[] };
    if (n.kind === "ClassDecl" || n.kind === "InterfaceDecl")
      members.methods?.forEach(m => m.typeParams?.forEach(p => p.boundTypes?.forEach(t => t && allowed.add(t))));
    const t = n as TypeNode;
    if (t.kind !== "TypeRef" || allowed.has(t) || !why(t.name) || ctx.types.get(t.name)?.parameter) return;
    const args = t.args.length ? "<...>" : "";
    fail(`${t.name} ${why(t.name)}: it cannot be the type of a value`, t.pos,
      `use a type parameter: function read<S extends ${t.name}${args}>(source: S)`);
  });
}

/** `S extends Lending<T>` with any T cannot match a slice, whose size is unknown. */
function refuseBareSlices(program: Program, lending: (name: string) => TypeParam | undefined): void {
  const check = (refs: (TypeNode | undefined)[], params: Set<string>) => {
    for (const t of refs) {
      if (t?.kind !== "TypeRef" || !lending(t.name)?.slices) continue;
      const arg = t.args[0];
      if (arg?.kind === "TypeRef" && params.has(arg.name))
        fail(`${t.name} lends slices here (a class returns a subarray): its item must be an array`, t.pos, `${t.name}<${arg.name}[]>`);
    }
  };
  forEachNode(program.body, n => {
    const decl = n as Partial<ClassDecl>;
    const own = decl.typeParams ?? [];
    const lists = [own, ...(decl.methods ?? []).map(m => [...own, ...(m.typeParams ?? [])])];
    for (const list of lists) check(list.flatMap(p => p.boundTypes ?? []), new Set(list.map(p => p.name)));
    if (n.kind === "ClassDecl") check(decl.implements!, new Set(own.map(p => p.name)));
  });
}

/**
 * `let row = s.next(); while (row !== undefined) { ...; row = s.next(); }`
 * → `while (true) { const row = s.next(); if (row === undefined) break; ... }`: the same
 * steps, with a value that lives for one turn.
 */
function mergeLoops(program: Program, ctx: Ctx): void {
  const names = new Set<string>();
  for (const t of ctx.types.values()) for (const [name, m] of t.methods) if (m.lends) names.add(name);
  const text = (e: Expr) => JSON.stringify(e, (k, v) => k === "pos" ? undefined : v);
  const lists = (n: unknown, visit: (list: Stmt[]) => void): void => {
    if (Array.isArray(n)) {
      if (n.some(s => s?.kind === "LetDecl")) visit(n as Stmt[]);
      n.forEach(x => lists(x, visit));
    } else if (n && typeof n === "object") Object.values(n).forEach(x => lists(x, visit));
  };
  lists(program, list => {
    for (let i = 0; i + 1 < list.length; i++) {
      const decl = list[i]!, loop = list[i + 1]!;
      if (decl.kind !== "LetDecl" || !decl.mutable || decl.pattern || decl.init?.kind !== "CallExpr" || decl.exported) continue;
      const callee = decl.init.callee;
      if (callee.kind !== "MemberExpr" || !names.has(callee.property)) continue;
      if (loop.kind !== "LoopStmt" || loop.init || loop.update || !loop.test || loop.body.kind !== "Block") continue;
      const test = noneTest(loop.test);
      if (!test?.present || test.subject.kind !== "Identifier" || test.subject.name !== decl.name) continue;
      const last = loop.body.body.at(-1);
      if (last?.kind !== "ExprStmt" || last.expr.kind !== "AssignExpr" || last.expr.op !== "=" || last.comments || last.after) continue;
      const { target, value } = last.expr;
      if (target.kind !== "Identifier" || target.name !== decl.name || text(value) !== text(decl.init)) continue;
      const rest = loop.body.body.slice(0, -1);
      if (writesName(rest, decl.name) || continues(rest) || mentions(list.slice(i + 2), decl.name)) continue;
      const pos = decl.pos;
      const read: LetDecl = { ...decl, mutable: false };
      delete read.comments;
      delete read.after;
      loop.comments = [...(decl.comments ?? []), ...(decl.after ?? []), ...(loop.comments ?? [])];
      if (!loop.comments.length) delete loop.comments;
      loop.test = { kind: "Literal", litKind: "boolean", value: true, raw: "true", pos } as Expr;
      const none: Expr = { kind: "BinaryExpr", op: "===", left: { kind: "Identifier", name: decl.name, pos }, right: { kind: "Identifier", name: "undefined", pos }, pos };
      loop.body.body = [read, { kind: "IfStmt", test: none, then: { kind: "Block", body: [{ kind: "LoopControl", op: "break", pos }], pos }, else: undefined, pos } as Stmt, ...rest];
      list.splice(i, 1);
    }
  });
}

function mentions(node: unknown, name: string): boolean {
  let found = false;
  forEachNode(node, n => { if (n.kind === "Identifier" && (n as { name?: string }).name === name) found = true; });
  return found;
}

function writesName(node: unknown, name: string): boolean {
  let found = false;
  forEachNode(node, n => { if (n.kind === "AssignExpr" && path((n as unknown as { target: Expr }).target)?.[0] === name) found = true; });
  return found;
}

function continues(node: unknown): boolean {
  let found = false;
  // continue outer, in an inner loop (../labels.ts).
  forEachNode(node, n => { if (n.kind === "LoopControl" && (n as { label?: string }).label) found = true; });
  forEachNode(node, n => {
    if (n.kind === "LoopStmt" || n.kind === "ForOfStmt" || n.kind === "ArrowExpr") return false;
    if (n.kind === "LoopControl" && (n as unknown as { op: string }).op === "continue") found = true;
    return undefined;
  });
  return found;
}

// ---------- implementations ----------

/** The returned value of an implementation: a reference into `self`. */
export function emitLentReturn(e: Expr, ctx: Ctx): string | undefined {
  const lends = lentReturns.get(e);
  if (!lends) return undefined;
  const some = (code: string) => lends.optional ? `Some(${code})` : code;
  if (e.kind === "ConditionalExpr")
    return `if ${emitCondition(e.test, ctx)} { ${emitLentReturn(e.then, ctx)} } else { ${emitLentReturn(e.else, ctx)} }`;
  if (isNone(e, ctx)) return "None";
  if (e.kind === "CallExpr") {
    const inner = lendingCall(e, ctx);
    if (inner) {
      raw.add(e);
      const code = emitExpr(e, ctx);
      if (!inner.optional) return some(code);
      const array = inferType(e, ctx).args[0]!.name === "Vec";
      return array && lends.param.slices && !inner.param.slices ? code + ".map(Vec::as_slice)" : code;
    }
    if (isLookup(e, ctx)) {
      const code = emitExpr(e, ctx).replace(/\.(?:cloned|copied)\(\)$/, "");
      return lends.param.slices && inferType(e, ctx).args[0]!.name === "Vec" ? code + ".map(Vec::as_slice)" : code;
    }
    const object = (e.callee as Expr & { kind: "MemberExpr" }).object;
    return some(emitSlice(e, wrap(object, ctx, ATOM), inferType(e, ctx).args[0]!, ctx, true));
  }
  const t = inferType(e, ctx);
  if (t.name === "Option") return `${emitExpr(e, ctx)}.${lends.param.slices && t.args[0]!.name === "Vec" ? "as_deref" : "as_ref"}()`;
  return some("&" + emitExpr(e, ctx));
}

// ---------- calls ----------

/** What a call lends: the method of an implementation, or of the bound of a type parameter. */
export function lendingCall(e: Expr, ctx: Ctx): Lending | undefined {
  if (e.kind !== "CallExpr" || e.callee.kind !== "MemberExpr") return undefined;
  const { object, property } = e.callee;
  const owner = object.kind === "ThisExpr" ? ctx.currentClass : ctx.types.get(inferType(object, ctx).name);
  return owner?.methods.get(property)?.lends;
}

/** A lent value used where an owned one is needed: a copy. */
export function lentCallCode(e: CallExpr, code: string, lends: Lending | undefined, ret: Ty, ctx: Ctx, bound: (t: Ty) => void): string {
  if (!lends || raw.has(e) || ctx.discarded === e) return code;
  const item = lends.optional ? ret.args[0]! : ret;
  bound(item);
  const slice = lends.param.slices && item.name === "Vec";
  if (!lends.optional) return code + (slice ? ".to_vec()" : ".clone()");
  return code + (slice ? ".map(<[_]>::to_vec)" : isCopy(item) ? ".copied()" : ".cloned()");
}

/** `shelf.first().title`: the field is read through the borrow. */
export function readLent(object: Expr, ctx: Ctx): void {
  if (lendingCall(object, ctx)?.optional === false) raw.add(object);
}

/** `["this", "rows"]` for `this.rows[0]`: the variable and the fields of a place. */
export function path(e: Expr): string[] | undefined {
  if (e.kind === "Identifier") return [e.name];
  if (e.kind === "ThisExpr") return ["this"];
  if (e.kind === "IndexExpr") return path(e.object);
  if (e.kind !== "MemberExpr") return undefined;
  const base = path(e.object);
  return base && [...base, e.property];
}

export const overlaps = (a: string[], b: string[]) => a.every((name, i) => i >= b.length || name === b[i]);

/** The places read or written by the code after a declaration, with the loops around them. */
function places(node: unknown, visit: (e: Expr, loops: object[]) => void, loops: object[] = []): void {
  if (Array.isArray(node)) return node.forEach(n => places(n, visit, loops));
  if (!node || typeof node !== "object") return;
  const n = node as Expr | Stmt;
  if (n.kind === "CallExpr" && n.callee.kind === "MemberExpr") {
    places(n.callee.object, visit, loops);
    return places(n.args, visit, loops);
  }
  if ((n.kind === "Identifier" || n.kind === "ThisExpr" || n.kind === "MemberExpr" || n.kind === "IndexExpr") && path(n)) {
    visit(n, loops);
    for (let e: Expr = n; e.kind === "MemberExpr" || e.kind === "IndexExpr"; e = e.object)
      if (e.kind === "IndexExpr") places(e.index, visit, loops);
    return;
  }
  const inner = n.kind === "LoopStmt" || n.kind === "ForOfStmt" || n.kind === "ArrowExpr" ? [...loops, n] : loops;
  for (const value of Object.values(node)) places(value, visit, inner);
}

/**
 * `const row = source.next();` whose value is only read: the borrow itself. The variable
 * holds a reference, copied where an owned value is needed.
 */
export function lentLet(s: LetDecl, ctx: Ctx): { code: string; lends: Lending; info: Partial<VarInfo> } | undefined {
  if (s.pattern || s.init?.kind !== "CallExpr" || s.init.awaited || ctx.handlerGuards || (s.mutable && ctx.mutated.has(s))) return undefined;
  const lends = lendingCall(s.init, ctx);
  if (!lends) return undefined;
  const callee = s.init.callee as Expr & { kind: "MemberExpr" };
  const source = path(callee.object);
  const ret = inferType(s.init, ctx);
  const item = lends.optional ? ret.args[0]! : ret;
  if (!source || isCopy(item)) return undefined;
  const following = ctx.following.get(s) ?? [];
  let threaded = false;
  forEachNode(following, n => { if (n.kind === "CallExpr" && ctx.spawns.has(n as CallExpr)) threaded ||= mentions(n, s.name); });
  if (threaded) return undefined;
  checkKept(s, source, callee, following, ctx);
  raw.add(s.init);
  const code = emitExpr(s.init, ctx);
  return { code, lends, info: { mode: "ref", ...(lends.param.slices && item.name === "Vec" && { sliceView: true }) } };
}

export function checkKept(s: LetDecl, source: string[], callee: Expr & { kind: "MemberExpr" }, following: Stmt[], ctx: Ctx): void {
  const receiver = callee.object.kind === "ThisExpr" ? ctx.currentClass : ctx.types.get(inferType(callee.object, ctx).name);
  const advances = receiver?.methods.get(callee.property)?.receiver === "mut";
  const reads: { pos: number; loops: object[] }[] = [];
  const changes: { pos: number; loops: object[] }[] = [];
  places(following, (e, loops) => {
    const p = path(e)!;
    if (p[0] === s.name) reads.push({ pos: e.pos, loops });
    else if (overlaps(p, source) && (advances || ctx.writes.has(e))) changes.push({ pos: e.pos, loops });
  });
  const name = source.join(".");
  for (const change of changes) {
    const kept = reads.find(r => r.pos > change.pos || r.loops.some(l => change.loops.includes(l)));
    if (kept) fail(`\`${s.name}\` is lent by \`${name}\`, which is used again before the last read of \`${s.name}\``, change.pos,
      `finish with ${s.name} first, or keep only what you need of it in a const`);
  }
}

/** The block after `const row = source.next();` reads it only inside `if (row !== undefined) { ... }`. */
export function onlyPresent(s: LetDecl, ctx: Ctx): boolean {
  const [guard, ...rest] = ctx.following.get(s) ?? [];
  if (guard?.kind !== "IfStmt") return false;
  const test = noneTest(guard.test);
  return !!test?.present && test.subject.kind === "Identifier" && test.subject.name === s.name &&
    !mentions(guard.else, s.name) && !mentions(rest, s.name);
}

/** `const row = source.next();` as a borrow, when the code after it can read one. */
export function emitLentLet(s: LetDecl, declared: Ty | undefined, ctx: Ctx): string | undefined {
  const lends = s.init && lendingCall(s.init, ctx);
  if (!lends || (lends.optional && !onlyPresent(s, ctx))) return undefined;
  const ty = inferType(s.init!, ctx);
  if (declared && renderType(declared) !== renderType(ty)) return undefined;
  const lent = lentLet(s, ctx);
  if (!lent) return undefined;
  const rn = rustName(s.name);
  ctx.declare(s.name, { rustName: rn, ty, mutable: s.mutable, decl: s, ...lent.info });
  return `let ${rn} = ${lent.code};`;
}

/** `while (true) { const row = s.next(); if (row === undefined) break; ... }` → `while let Some(row) = s.next()`. */
export function lentLoop(body: Stmt, ctx: Ctx): string | undefined {
  if (body.kind !== "Block") return undefined;
  const [read, guard] = body.body;
  if (read?.kind !== "LetDecl" || guard?.kind !== "IfStmt" || guard.else || read.comments || read.after || guard.comments || guard.after) return undefined;
  const test = noneTest(guard.test);
  if (!test || test.present || test.subject.kind !== "Identifier" || test.subject.name !== read.name) return undefined;
  const leave = guard.then.kind === "Block" ? guard.then.body : [guard.then];
  if (leave.length !== 1 || leave[0]!.kind !== "LoopControl" || leave[0]!.op !== "break" || leave[0]!.label || leave[0]!.comments || leave[0]!.after) return undefined;
  const lent = lentLet(read, ctx);
  if (!lent?.lends.optional) return undefined;
  const rn = rustName(read.name);
  ctx.declare(read.name, { rustName: rn, ty: inferType(read.init!, ctx).args[0]!, mutable: false, decl: read, ...lent.info });
  ctx.absorbed.add(read);
  ctx.absorbed.add(guard);
  return `while let Some(${rn}) = ${lent.code}`;
}
