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
import { isNonNull } from "../nonNull.js";
import type { Ctx, FnSig, MethodInfo, TypeInfo } from "./context.js";
import { ATOM, emitCall, emitExpr, inferType, rustStringLiteral, wrap } from "./expr.js";
import { forEachNode } from "./lending.js";
import { fieldType } from "./generics.js";
import { methodOf, writableResult } from "./mutableReturns.js";
import { containsTrait, isCopy, isString, renderType, type Ty } from "./types.js";

/** `p.a`, `names[i]`, `this.grid.rows[i].cells`: where the value is, and its type. */
interface Place { root: string; ty: Ty }

const isText = (e: Expr): boolean => e.kind === "Literal" && e.litKind === "string";
const leaves = (e: Expr): Expr[] => e.kind === "ConditionalExpr" ? [...leaves(e.then), ...leaves(e.else)] : [e];

/** A value that a function can return as a reference: a text, an array or a plain structure. */
export function lendable(t: Ty, ctx: Ctx): boolean {
  if (isString(t)) return true;
  if (isCopy(t) || containsTrait(t) || t.typedBytes) return false;
  const info = ctx.types.get(t.name);
  return t.name === "Vec" || (!!info && !info.nativeType && !info.isTrait && !info.parameter && !info.unionInfo && !t.closed);
}

function assertedFind(e: Expr) {
  if (!isNonNull(e) || e.value.kind !== "CallExpr" || e.value.optional) return;
  const { callee, args } = e.value;
  if (callee.kind === "MemberExpr" && !callee.optional && !callee.nonNull &&
      (callee.property === "find" || callee.property === "findLast") && args.length === 1)
    return { receiver: callee.object, predicate: args[0]!, call: e.value };
}

/** The returned values, when they all are parts of one argument (or of `this`). */
export function lentValues(body: Stmt, params: string[], sig: FnSig, ctx: Ctx, cls?: TypeInfo): { root: string; values: Set<Expr> } | undefined {
  const values: Expr[] = [], loops = new Map<string, ForOfStmt>(), declared: string[] = [];
  const predicates = new Set<Expr>();
  let clear = true;
  forEachNode(body, n => {
    // Returns inside a search predicate belong to the callback.
    if (n.kind === "ArrowExpr" && predicates.has(n as Expr)) return false;
    if (n.kind === "ArrowExpr" || n.kind === "TryStmt" || n.kind === "MatchExpr" || n.kind === "SwitchStmt") clear = false;
    if (n.kind === "LetDecl") declared.push((n as LetDecl).name);
    if (n.kind === "ForOfStmt") {
      const loop = n as ForOfStmt;
      if (!loop.pattern && !loop.mutable && !loops.has(loop.name)) loops.set(loop.name, loop);
      declared.push(loop.name);
    }
    if (n.kind === "ReturnStmt") {
      const value = (n as Stmt & { kind: "ReturnStmt" }).value;
      if (value) for (const leaf of leaves(value)) {
        values.push(leaf);
        const search = assertedFind(leaf);
        if (search) predicates.add(search.predicate);
      }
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
    if (e.kind === "IndexExpr") return from.ty.name === "Vec" && !from.ty.typedBytes ? { root: from.root, ty: from.ty.args[0]! } : undefined;
    const info = ctx.types.get(from.ty.name), field = info?.fields.get(e.property);
    // Resolve each field against its receiver, e.g. Holder<Row>.items is Row[].
    if (!field || field.optional || field.boxedLink || field.generatorShared || info?.layout) return undefined;
    return { root: from.root, ty: fieldType(from.ty, e.property, ctx) };
  };
  const roots = new Set<string>();
  for (const v of values) {
    if (isText(v) && isString(sig.ret)) continue;
    const search = assertedFind(v);
    const found = search ? place(search.receiver) :
      v.kind === "Identifier" && !loops.has(v.name) || v.kind === "ThisExpr" ? undefined : place(v);
    if (search && found) {
      if (found.ty.name !== "Vec" || found.ty.size || found.ty.typedBytes) return undefined;
      found.ty = found.ty.args[0]!;
    }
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
  if (value.kind === "CallExpr") return emitCall(value, ctx);
  const search = assertedFind(value);
  if (search) {
    const previous = ctx.borrowedFind;
    ctx.borrowedFind = search.call;
    try { return emitExpr(value, ctx); }
    finally { ctx.borrowedFind = previous; }
  }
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
// A trait declaration and every implementation must agree on the return type.
interface Family {
  declaration: MethodInfo;
  declarations: MethodInfo[];
  implementations: MethodInfo[];
  forward?: { plan: BorrowedReturn; targets: Set<MethodInfo> };
}
const families = new WeakMap<MethodInfo, Family>();

/** A local @blanket getter forwards its receiver's borrow through the free function and the trait. */
export function lendBlankets(program: Program, ctx: Ctx): void {
  if (!ctx.blanketSites) return;
  const { calls, indirect } = ctx.blanketSites;
  for (const rule of ctx.blankets) {
    const target = ctx.types.get(rule.target)!;
    if (target.typeParams?.length || rule.sources.length !== 1 || rule.operators.length ||
        program.body.some(s => s.kind === "InterfaceDecl" && s.name === rule.target && s.exported ||
          s.kind === "ClassDecl" && s.implements.some(t => t.name === rule.target))) continue;
    const source = ctx.types.get(rule.sources[0]!)!;
    if (source.typeParams?.length || ctx.importedTypes.has(source.name)) continue;
    for (const fn of rule.functions) {
      const method = target.methods.get(fn.name)!;
      const sig = ctx.fns.get(fn.name)!;
      if (fn.exported || fn.cAbi || fn.constant || indirect.has(fn.name) || fn.params.length !== 1 || fn.body.contracts?.length ||
          fn.body.body.length !== 1 || method.receiver !== "ref" || method.hasDefault || method.lends ||
          method.typeParams?.length || ctx.errors.results.has(sig) || writableResult(sig, "") || writableResult(method, "")) continue;
      const stmt = fn.body.body[0];
      if (stmt?.kind !== "ReturnStmt" || stmt.value?.kind !== "CallExpr") continue;
      const call = stmt.value, c = call.callee;
      if (call.args.length || call.optional || c.kind !== "MemberExpr" || c.optional ||
          c.object.kind !== "Identifier" || c.object.name !== fn.params[0]!.name) continue;
      const getter = source.methods.get(c.property);
      const sites = calls.get(fn.name) ?? [];
      if (!getter || !families.has(getter) || getter.params.length || getter.hasDefault ||
          renderType(getter.ret) !== renderType(sig.ret) ||
          !(wanted.has(method) || sites.some(site => ctx.readInPlace.has(site)))) continue;
      wanted.add(getter);
      if (!lentMethod(getter)) continue;
      const plan: BorrowedReturn = { kind: "field", param: 0, value: call, others: new Set([call]) };
      wanted.add(method);
      plans.set(method, plan);
      ctx.borrowedReturns.set(fn.name, plan);
      for (const site of sites) ctx.borrowedCalls.set(site, plan);
    }
  }
}

/** Every return path must delegate to a required method on the same receiver. */
function forwardedGetter(method: MethodDecl, trait: TypeInfo, sig: MethodInfo, ctx: Ctx) {
  const body = method.body;
  if (!body || body.contracts?.length || method.async || method.generator ||
      sig.params.some(p => p.input || p.rest) || ctx.errors.results.has(sig) || writableResult(sig, "")) return;
  const targets = new Set<MethodInfo>(), calls = new Set<Expr>();
  function visit(stmt: Stmt): boolean {
    if (stmt.kind === "Block") return stmt.body.every(visit);
    if (stmt.kind === "IfStmt") return visit(stmt.then) && (!stmt.else || visit(stmt.else));
    if (stmt.kind !== "ReturnStmt" || !stmt.value) return false;
    for (const call of leaves(stmt.value)) {
      if (call.kind !== "CallExpr" || call.optional) return false;
      const c = call.callee;
      if (c.kind !== "MemberExpr" || c.optional || c.object.kind !== "ThisExpr") return false;
      const target = trait.methods.get(c.property);
      // A bodyless target rules out cycles between defaults.
      if (!target || target.hasDefault || target.params.length !== call.args.length ||
          renderType(target.ret) !== renderType(sig.ret)) return false;
      targets.add(target);
      calls.add(call);
    }
    return true;
  }
  if (!body.body.every(visit) || !calls.size) return;
  const plan: BorrowedReturn = { kind: "field", param: -1, value: calls.values().next().value!, others: calls };
  return { plan, targets };
}

export function recordMethods(program: Program, ctx: Ctx): void {
  for (const s of program.body) if (s.kind === "ClassDecl") {
    const cls = ctx.types.get(s.name);
    for (const decl of s.methods) {
      const sig = cls?.methods.get(decl.name);
      if (sig) homes.set(sig, { decl, cls: cls!, ctx });
    }
  }
  linkMethods([{ program, ctx }]);
}

interface Unit { program: Program; ctx: Ctx }

/** Link imports by identity after the receiver modes of all modules have settled. */
export function linkMethods(units: Unit[], root?: Unit): void {
  const classesByTrait = new Map<TypeInfo, { cls: TypeInfo; ctx: Ctx }[]>();
  const blankets = new Set<TypeInfo>();
  for (const { program, ctx } of units) {
    for (const rule of ctx.blankets) {
      const trait = ctx.types.get(rule.target);
      if (trait) blankets.add(trait);
    }
    for (const s of program.body) if (s.kind === "ClassDecl") {
      const cls = ctx.types.get(s.name)!;
      for (const name of cls.traits) {
        const trait = ctx.types.get(name);
        if (!trait?.isTrait) continue;
        const list = classesByTrait.get(trait) ?? [];
        list.push({ cls, ctx });
        classesByTrait.set(trait, list);
      }
    }
  }
  const linked = new Map<MethodInfo, Family>();
  for (const { program, ctx } of units) for (const s of program.body) {
    if (s.kind !== "InterfaceDecl" || !!s.exported !== !!root || ctx === root?.ctx) continue;
    // Plain associated types can be borrowed as &Self::Item. @lends already supplies a lifetime.
    if (s.typeParams?.some(p => p.lends || p.kind)) continue;
    const trait = ctx.types.get(s.name);
    if (!trait?.isTrait || blankets.has(trait)) continue;
    const classes = classesByTrait.get(trait);
    if (!classes?.length) continue;
    for (const [name, declaration] of trait.methods) {
      if (declaration.lends || (declaration.hasDefault && declaration.typeParams?.length)) continue;
      const forward = declaration.hasDefault
        ? forwardedGetter(s.methods.find(m => m.name === name)!, trait, declaration, ctx) : undefined;
      if (declaration.hasDefault && !forward) continue;
      // Inherited defaults on a generic base are specialized copies of the declaration.
      const implementations = classes.map(({ cls }) => cls.methods.get(name)!).filter(sig => sig?.origin !== declaration && sig !== declaration);
      if (!implementations.every(sig => homes.has(sig))) continue;
      // A class may join two groups of traits. All connected signatures must agree.
      const declarations = [declaration];
      const methods = new Set(implementations);
      const groups = new Set(implementations.map(sig => linked.get(sig)));
      for (const group of groups) if (group) {
        declarations.push(...group.declarations);
        for (const sig of group.implementations) methods.add(sig);
      }
      const family = { declaration, declarations, implementations: [...methods], forward };
      for (const sig of [...declarations, ...methods]) {
        linked.set(sig, family);
        families.set(sig, family);
        if (wanted.has(sig)) wanted.add(declaration);
      }
      if (forward && wanted.has(declaration)) for (const target of forward.targets) wanted.add(target);
    }
  }
}

/** `grid.top().tags`: the ownership pass reads a part of the result. */
export function wantLentMethod(e: CallExpr, ctx: Ctx): void {
  const method = methodOf(e, ctx)?.sig;
  const sig = method && methodDeclaration(method);
  if (!sig) return;
  const family = families.get(sig);
  wanted.add(family?.declaration ?? sig);
  if (family?.forward) for (const target of family.forward.targets) wanted.add(target);
}

/** Trait headers and generic bounds specialize the signature before emission. */
function methodDeclaration(sig: MethodInfo): MethodInfo {
  return sig.origin && "receiver" in sig.origin ? sig.origin as MethodInfo : sig;
}

/** The method returns a reference. Asked once the modes of the whole program are known. */
export function lentMethod(sig: MethodInfo): BorrowedReturn | undefined {
  sig = methodDeclaration(sig);
  const family = families.get(sig);
  if (!wanted.has(family?.declaration ?? sig)) return undefined;
  const known = plans.get(sig);
  if (known !== undefined) return known ?? undefined;
  if (family) {
    const { declarations, implementations, forward } = family;
    const results = implementations.map(methodPlan);
    const lend = declarations.every(d => d.receiver === "ref") && results.every(Boolean) &&
      (!forward || [...forward.targets].every(target => lentMethod(target)));
    const header = forward?.plan ?? results[0];
    for (const declaration of declarations) plans.set(declaration, lend && header ? header : null);
    implementations.forEach((method, i) => plans.set(method, lend ? results[i]! : null));
    return plans.get(sig) ?? undefined;
  }
  if (!homes.has(sig)) return undefined;
  const plan = methodPlan(sig);
  plans.set(sig, plan ?? null);
  return plan;
}

function methodPlan(sig: MethodInfo): BorrowedReturn | undefined {
  const { decl, cls, ctx } = homes.get(sig)!;
  // Method parameters may select a field, but the field's type belongs to the receiver.
  const dependsOnMethod = (t: Ty): boolean => !!decl.typeParams?.some(p => p.name === t.name) ||
    t.args.some(dependsOnMethod) || !!(t.size && dependsOnMethod(t.size));
  if (decl.typeParams?.length && dependsOnMethod(sig.ret)) return undefined;
  const element = !sig.ret.args.length && cls.typeParams?.some(p => p.name === sig.ret.name && !p.const && !p.associated);
  const fits = decl.body && sig.receiver === "ref" && !decl.isStatic && !decl.async && !decl.generator && !decl.body.contracts?.length &&
    !sig.lends && !cls.operators && !cls.layout && !ctx.errors.results.has(sig) && (element || lendable(sig.ret, ctx)) && !writableResult(sig, "") &&
    !sig.params.some(p => p.input || p.rest) &&
    (families.has(sig) || ![...cls.traits].some(t => ctx.types.get(t)?.methods.has(decl.name)));
  const found = fits ? lentValues(decl.body!, decl.params.map(p => p.name), sig, ctx, cls) : undefined;
  if (found?.root !== "this") return undefined;
  // Source<String> requires &String for &T. A literal only provides &str.
  const declaration = families.get(sig)?.declaration;
  const stringRef = !!declaration && isString(sig.ret) && !isString(declaration.ret);
  if (stringRef && [...found.values].some(isText)) return undefined;
  return { kind: "field", param: -1, value: [...found.values][0]!, others: found.values, stringRef };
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
