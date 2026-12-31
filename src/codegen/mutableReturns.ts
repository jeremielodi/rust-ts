// P8-1: a change made through a returned value reaches the value itself, as in JavaScript.
//
//   last(xs).n = 9;                 →  last_mut(&mut xs).n = 9;      fn last_mut<'a>(xs: &'a mut Vec<Item>) -> &'a mut Item
//   grid.row(1).push(4);            →  grid.row_mut(1).push(4);      fn row_mut(&mut self, i: i32) -> &mut Vec<i32>
//   b.add(1).add(2);                →  b.add(1).add(2);              fn add(&mut self, k: i32) -> &mut Self  (`return this`)
//   xs.find(x => x.id === 2)!.n = 5 →  xs.iter().position(|x| x.id == 2).map(|i| &mut xs[i]).expect(...).n = 5;
//
// The function that reads keeps its signature. The one that lends for writing is a copy of its
// declaration, added only when the program writes through its result.
import type { Block, CallExpr, Expr, FnDecl, ForOfStmt, MethodDecl, Program, Stmt } from "../ast.js";
import { isNonNull } from "../nonNull.js";
import { isCollection } from "./collectionTypes.js";
import { forEachNode } from "./lending.js";
import { fail, forEachExpr, rustName, type Ctx, type FnSig, type MethodInfo, type TypeInfo } from "./context.js";
import { ATOM, emitCall, emitExpr, emitOwned, emitRecordPlace, emitRecordRef, inferType, isRecordPlace, wrap } from "./expr.js";
import { isCopy, isInt, isString, renderType, ty, type Ty } from "./types.js";

interface Home { program: Program; ctx: Ctx; decl: FnDecl | MethodDecl; cls?: TypeInfo; owner?: { methods: MethodDecl[] } }

const homes = new WeakMap<FnSig, Home>();
/** The variant of a function or a method that lends for writing. */
const variants = new WeakMap<FnSig, string>();
/** The returned values that are lent for writing. */
const lentValues = new WeakSet<Expr>();
/** The signatures whose result is a `&mut`: the variants, and the methods that return `this`. */
const lending = new WeakMap<FnSig, { root: number; self: boolean }>();

/** Before the ownership pass: where each signature is declared. */
export function recordDeclarations(program: Program, ctx: Ctx): void {
  for (const s of program.body) {
    if (s.kind === "FnDecl") {
      const sig = ctx.fns.get(s.name);
      if (sig) homes.set(sig, { program, ctx, decl: s });
    } else if (s.kind === "ClassDecl" || s.kind === "InterfaceDecl") {
      const cls = ctx.types.get(s.name);
      for (const m of s.methods) {
        const sig = cls?.methods.get(m.name);
        if (sig) homes.set(sig, { program, ctx, decl: m, cls, owner: s });
      }
    }
  }
}

/** Is this returned value lent for writing? The ownership pass visits it as a change. */
export const lentForWriting = (value: Expr): boolean => lentValues.has(value);

// ---------- what a function returns ----------

/** `field`: a place inside a parameter or `this`; `alias`: a part of one that Rust cannot lend here. */
type Returned = { kind: "place"; root: string; ty: Ty; loop?: ForOfStmt } | { kind: "alias" } | undefined;

const CHOSEN = new Set(["find", "findLast", "at", "get"]);

/** A value that JavaScript shares when a function returns it. */
function shared(t: Ty, sig: FnSig, ctx: Ctx, cls?: TypeInfo): boolean {
  if (isCopy(t) || isString(t) || t.impl) return false;
  if (t.name === "Option") return shared(t.args[0]!, sig, ctx, cls);
  const info = ctx.types.get(t.name);
  return t.name === "Vec" || t.name === "Tuple" || isCollection(t) || (!!info && !info.nativeType) || [...sig.typeParams ?? [], ...cls?.typeParams ?? []].some(p => p.name === t.name);
}

function fieldType(t: Ty, property: string, ctx: Ctx): Ty | undefined {
  const info = ctx.types.get(t.name);
  const field = info?.fields.get(property);
  if (!field || field.boxedLink || field.generatorShared) return undefined;
  const bound = (x: Ty): Ty => {
    const i = info!.typeParams?.findIndex(p => p.name === x.name) ?? -1;
    return i >= 0 && t.args[i] ? t.args[i]! : x.args.length ? { ...x, args: x.args.map(bound) } : x;
  };
  return bound(field.ty);
}

class Reader {
  private readonly locals = new Map<string, Returned>();
  readonly values: { value: Expr; from: Returned }[] = [];
  constructor(private readonly home: Home, private readonly sig: FnSig) {}

  place(e: Expr): Returned {
    const { ctx, cls } = this.home;
    switch (e.kind) {
      case "ThisExpr": return cls && { kind: "place", root: "this", ty: ty(cls.name, ...(cls.typeParams ?? []).map(p => ty(p.name))) };
      case "Identifier": {
        if (this.locals.has(e.name)) return this.locals.get(e.name);
        const p = this.sig.params.find(p => p.name === e.name);
        return p && (p.input || p.rest || p.defaultValue ? { kind: "alias" } : { kind: "place", root: p.name, ty: p.ty });
      }
      case "MemberExpr": case "IndexExpr": {
        const from = this.place(e.object);
        if (from?.kind !== "place") return from;
        const t = e.kind === "IndexExpr" ? (from.ty.name === "Vec" && isIndex(e.index) ? from.ty.args[0] : undefined)
          : e.nonNull || e.optional ? undefined : fieldType(from.ty, e.property, ctx);
        return t ? { kind: "place", root: from.root, ty: t } : { kind: "alias" };
      }
      case "CastExpr": {
        const from = this.place(e.value);
        if (!isNonNull(e) || from?.kind !== "place" || from.ty.name !== "Option") return from;
        return { kind: "place", root: from.root, ty: from.ty.args[0]! };
      }
      case "OptionalExpr": return this.place(e.value) && { kind: "alias" };
      case "CallExpr": return this.call(e);
      default: return undefined;
    }
  }

  private call(e: CallExpr): Returned {
    const { ctx, cls } = this.home;
    const c = e.callee;
    if (c.kind === "MemberExpr") {
      const from = this.place(c.object);
      if (!from) return undefined;
      if (from.kind === "place" && CHOSEN.has(c.property) && (from.ty.name === "Vec" || from.ty.name === "HashMap")) {
        const item = from.ty.args[from.ty.name === "Vec" ? 0 : 1]!;
        return { kind: "place", root: from.root, ty: ty("Option", item) };
      }
      const method = from.kind === "place" ? (c.object.kind === "ThisExpr" ? cls : ctx.types.get(from.ty.name))?.methods.get(c.property) : undefined;
      const inner = method && returned(method, true);
      if (!method || !inner) return undefined;
      return inner !== "alias" && inner.root === "this" && from.kind === "place" ? { kind: "place", root: from.root, ty: method.ret } : { kind: "alias" };
    }
    const sig = c.kind === "Identifier" && !this.locals.has(c.name) ? ctx.fns.get(c.name) : undefined;
    const inner = sig && returned(sig, true);
    if (!sig || !inner) return undefined;
    const from = inner === "alias" ? undefined : e.args[sig.params.findIndex(p => p.name === inner.root)];
    const source = from && this.place(from);
    return inner === "alias" ? { kind: "alias" } : source?.kind === "place" ? { ...source, ty: sig.ret } : source;
  }

  read(s: Stmt): void {
    switch (s.kind) {
      case "Block": s.body.forEach(x => this.read(x)); return;
      case "IfStmt": this.read(s.then); if (s.else) this.read(s.else); return;
      case "LoopStmt": this.read(s.body); return;
      case "ForOfStmt": {
        const from = this.place(s.iterable);
        if (!s.pattern) this.locals.set(s.name, from?.kind === "place" && from.ty.name === "Vec"
          ? { kind: "place", root: from.root, ty: from.ty.args[0]!, loop: s } : from && { kind: "alias" });
        this.read(s.body);
        return;
      }
      // `const x = xs[0];` is a copy in Rust.
      case "LetDecl": if (!s.pattern) this.locals.set(s.name, s.init && this.place(s.init) && { kind: "alias" }); return;
      case "SwitchStmt": s.cases.forEach(c => c.body.forEach(x => this.read(x))); return;
      case "TryStmt":
        this.read(s.block);
        if (s.handler) this.read(s.handler);
        if (s.finalizer) this.read(s.finalizer);
        return;
      case "ReturnStmt": if (s.value) this.value(s.value); return;
      default: return;
    }
  }

  private value(e: Expr): void {
    if (e.kind === "ConditionalExpr") {
      this.value(e.then);
      this.value(e.else);
    } else this.values.push({ value: e, from: this.place(e) });
  }
}

const isIndex = (e: Expr): boolean => !(e.kind === "Literal" && e.litKind === "string");
const active = new Set<FnSig>();

/** The parameter (or `this`) that every returned value belongs to; `alias` when Rust cannot lend all of them. */
function returned(sig: FnSig, nested = false): { root: string; loops: Set<ForOfStmt>; self: boolean } | "alias" | undefined {
  const home = homes.get(sig);
  const body = home?.decl.body;
  if (!home || !body || active.has(sig) || !shared(sig.ret, sig, home.ctx, home.cls)) return undefined;
  const reader = new Reader(home, sig);
  active.add(sig);
  try {
    reader.read(body);
  } finally {
    active.delete(sig);
  }
  const values = reader.values;
  const [first] = values.filter(v => v.from);
  if (!first) return undefined;
  const loops = new Set<ForOfStmt>();
  for (const { from } of values) {
    if (from?.kind !== "place" || first.from!.kind !== "place" || from.root !== first.from!.root || renderType(from.ty) !== renderType(sig.ret)) return "alias";
    if (from.loop) loops.add(from.loop);
  }
  const root = (first.from as { root: string }).root;
  const { decl, cls } = home;
  if (sig.async || body.contracts?.length || ("generator" in decl && decl.generator) || (cls && root !== "this") || (sig as MethodInfo).lends) return "alias";
  return { root, loops, self: !nested && values.every(v => v.value.kind === "ThisExpr") };
}

/** Does JavaScript share a value of this type, where Rust copies it? */
export const sharedValue = (t: Ty, ctx: Ctx): boolean => shared(t, { params: [], ret: t }, ctx);

/** The argument (or the receiver) that the result of a call is a part of. */
export function resultPlace(e: CallExpr, ctx: Ctx): Expr | undefined {
  const c = e.callee;
  const sig = methodOf(e, ctx)?.sig ?? (c.kind === "Identifier" && !ctx.lookup(c.name) ? ctx.fns.get(c.name) : undefined);
  if (!sig) return undefined;
  const from = lending.get(sig)?.root ?? -1, found = lending.has(sig) ? undefined : returned(sig);
  if (!lending.has(sig) && !found) return undefined;
  if (c.kind === "MemberExpr") return c.object;
  return found === "alias" ? e.args.find(a => a.kind !== "Literal") : e.args[found ? sig.params.findIndex(p => p.name === found.root) : from];
}

// ---------- the call that writes ----------

const lost = (name: string, pos: number): never => fail(`\`${name}\` returns a part of its argument that rust-ts copies: this change would be lost`, pos,
  "change it where it is stored (xs[i].n = 1), or do it in a function that receives it");

export function methodOf(e: CallExpr, ctx: Ctx): { sig: MethodInfo; owner: TypeInfo } | undefined {
  if (e.callee.kind !== "MemberExpr") return undefined;
  const { object, property } = e.callee;
  if (object.kind === "Identifier" && !ctx.lookup(object.name) && ctx.types.has(object.name)) return undefined;
  const owner = object.kind === "ThisExpr" ? ctx.currentClass : ctx.types.get(inferType(object, ctx).name);
  const sig = owner?.methods.get(property);
  return sig && { sig, owner: owner! };
}

/**
 * A call whose result is changed. The callee becomes the variant that lends for writing.
 * Returns the module to analyze again, when it is not the one being analyzed.
 */
export function writeThroughCall(e: CallExpr, ctx: Ctx): { changed: boolean; other?: { program: Program; ctx: Ctx } } {
  const c = e.callee;
  const method = methodOf(e, ctx);
  const name = c.kind === "Identifier" ? c.name : c.kind === "MemberExpr" ? c.property : "";
  const sig = method?.sig ?? (c.kind === "Identifier" && !ctx.lookup(name) ? ctx.fns.get(name) : undefined);
  if (!sig || lending.has(sig)) return { changed: false };
  if (method?.owner.isTrait) {
    // The class is not known: no implementation may return a part of itself.
    for (const cls of ctx.types.values()) {
      const own = cls.traits?.has(method.owner.name) ? cls.methods.get(name) : undefined;
      if (own && returned(own)) lost(name, e.pos);
    }
  }
  const from = returned(sig);
  if (!from) return { changed: false };
  if (from === "alias" || method?.owner.isTrait) return lost(name, e.pos);
  const home = homes.get(sig)!;
  const other = home.ctx === ctx ? undefined : { program: home.program, ctx: home.ctx };
  const inTrait = [...(home.cls?.traits ?? [])].some(t => home.ctx.types.get(t)?.methods.has(name));
  if (from.self && !inTrait) {
    // return this: the method itself lends.
    lending.set(sig, { root: -1, self: true });
    (sig as MethodInfo).receiver = "mut";
    const reader = new Reader(home, sig);
    reader.read(home.decl.body!);
    reader.values.forEach(v => lentValues.add(v.value));
    return { changed: true, other };
  }
  let variant = variants.get(sig);
  let changed = false;
  if (!variant) {
    changed = true;
    variant = name + "Mut";
    const taken = (n: string) => home.cls ? home.cls.methods.has(n) || home.cls.fields.has(n) : home.ctx.fns.has(n) || home.ctx.types.has(n);
    while (taken(variant)) variant += "_";
    variants.set(sig, variant);
    const decl = structuredClone(home.decl);
    decl.name = variant;
    decl.comments = undefined;
    decl.after = undefined;
    const copy: FnSig = { ...sig, params: sig.params.map(p => p.name === from.root ? { ...p, mode: "mut", fixed: true } : { ...p, mode: undefined }) };
    if (home.cls) (copy as MethodInfo).receiver = "mut";
    lending.set(copy, { root: sig.params.findIndex(p => p.name === from.root), self: false });
    homes.set(copy, { ...home, decl });
    if (home.cls) {
      home.cls.methods.set(variant, copy as MethodInfo);
      home.owner!.methods.push(decl as MethodDecl);
    } else {
      home.ctx.fns.set(variant, copy);
      const at = home.program.body.indexOf(home.decl as FnDecl);
      home.program.body.splice(at + 1, 0, decl as FnDecl);
    }
    splitConditions(decl.body!);
    returnElements(decl.body!, { ...home, decl }, copy);
    const reader = new Reader({ ...home, decl }, copy);
    reader.read(decl.body!);
    for (const { value, from } of reader.values) {
      lentValues.add(value);
      if (from?.kind === "place" && from.loop) from.loop.mutable = true;
    }
  }
  if (c.kind === "MemberExpr") c.property = variant;
  else if (c.kind === "Identifier") {
    if (other) {
      const module = home.ctx.moduleName;
      if (!module) return lost(name, e.pos);
      let local = variant;
      while (ctx.fns.has(local) && ctx.fns.get(local) !== home.ctx.fns.get(variant)) local += "_";
      ctx.fns.set(local, home.ctx.fns.get(variant)!);
      ctx.importedFns.set(local, { name: variant, source: module, rust: `crate::${module}::${rustName(variant)}`, module: true });
      c.name = local;
    } else c.name = variant;
  }
  return { changed, other: changed ? other : undefined };
}

/** `return b ? xs[0] : xs[1];` → `if (b) { return xs[0]; } else { return xs[1]; }`. */
function splitConditions(s: Stmt, free = ""): void {
  // `return xs[xs.length - 1];`: Rust computes the index before it borrows xs for writing.
  let base = free || "index";
  if (!free) for (const text = JSON.stringify(s); text.includes(`"name":"${base}"`); ) base += "_";
  const indexed = (x: Stmt): Stmt[] | undefined => {
    if (x.kind !== "ReturnStmt" || !x.value) return undefined;
    const lets: Stmt[] = [];
    for (let e: Expr = x.value; ; ) {
      if (e.kind === "IndexExpr" && e.index.kind !== "Literal" && e.index.kind !== "Identifier") {
        const { pos } = e.index;
        const name = base + (lets.length || "");
        lets.unshift({ kind: "LetDecl", name, type: undefined, init: e.index, mutable: false, exported: false, pos });
        e.index = { kind: "Identifier", name, pos };
      }
      if (e.kind === "IndexExpr" || e.kind === "MemberExpr") e = e.object;
      else if (e.kind === "CastExpr") e = e.value;
      else break;
    }
    return lets.length ? [...lets, x] : undefined;
  };
  const block = (value: Expr): Block => {
    const b: Block = { kind: "Block", body: [{ kind: "ReturnStmt", value, pos: value.pos }], pos: value.pos };
    splitConditions(b, base);
    return b;
  };
  const each = (list: Stmt[]): void => [...list].forEach((x, i) => {
    const hoisted = indexed(x);
    // A return ends its list.
    if (hoisted) list.splice(i, 1, ...hoisted);
    else if (x.kind === "ReturnStmt" && x.value?.kind === "ConditionalExpr")
      list[i] = { kind: "IfStmt", test: x.value.test, then: block(x.value.then), else: block(x.value.else), pos: x.pos, comments: x.comments, after: x.after };
    else splitConditions(x, base);
  });
  const branch = (x: Stmt): Stmt => {
    const list = [x];
    each(list);
    return list.length === 1 ? list[0]! : { kind: "Block", body: list, pos: x.pos };
  };
  if (s.kind === "Block") each(s.body);
  else if (s.kind === "IfStmt") {
    s.then = branch(s.then) as typeof s.then;
    if (s.else) s.else = branch(s.else) as typeof s.else;
  } else if (s.kind === "LoopStmt" || s.kind === "ForOfStmt") s.body = branch(s.body) as typeof s.body;
  else if (s.kind === "SwitchStmt") s.cases.forEach(c => each(c.body));
  else if (s.kind === "TryStmt") {
    splitConditions(s.block, base);
    if (s.handler) splitConditions(s.handler, base);
    if (s.finalizer) splitConditions(s.finalizer, base);
  }
}

const elementRoots = new WeakSet<Expr>();

/** In a loop over xs, is xs borrowed for writing only by `return xs[position]`, which leaves the loop? */
export function leavesWithElement(list: Expr, body: Stmt, ctx: Ctx): boolean {
  let found = false, other = false;
  forEachExpr([body], e => {
    if (e.kind !== "Identifier" || list.kind !== "Identifier" || e.name !== list.name || !ctx.writes.has(e)) return;
    if (elementRoots.has(e)) found = true;
    else other = true;
  });
  return found && !other;
}

/**
 * `for (const x of xs) { if (x.id === id) return x; } return xs[0];`: the loop reads the elements and
 * the return borrows one by its position, since Rust would hold a borrowed element for the whole body.
 */
function returnElements(body: Block, home: Home, sig: FnSig): void {
  const reader = new Reader(home, sig);
  reader.read(body);
  const text = JSON.stringify(body);
  let position = "position";
  while (text.includes(`"name":"${position}"`)) position += "_";
  const loops = new Map<ForOfStmt, { name: string; list: Expr }>();
  for (const { value, from } of reader.values) {
    const loop = from?.kind === "place" ? from.loop : undefined;
    if (!loop || value.kind !== "Identifier" || loop.mutable) continue;
    const found = loops.get(loop) ?? { name: position + (loops.size || ""), list: structuredClone(loop.iterable) };
    loops.set(loop, found);
    const { pos } = value;
    Object.assign(value, { kind: "IndexExpr", object: structuredClone(found.list), index: { kind: "Identifier", name: found.name, pos } });
    delete (value as { name?: string }).name;
    let base = value as Expr;
    while (base.kind === "IndexExpr" || base.kind === "MemberExpr") base = base.object;
    elementRoots.add(base);
  }
  for (const [loop, { name, list }] of loops) {
    const { pos } = loop;
    loop.pattern = { kind: "ArrayPattern", elems: [{ name, pos }, { name: loop.name, pos }], pos };
    loop.name = "";
    loop.iterable = { kind: "CallExpr", callee: { kind: "MemberExpr", object: list, property: "entries", pos }, args: [], pos };
  }
}

// ---------- find, at and get ----------

/** `xs.find(f)`, `xs.at(i)`, `m.get(k)` whose value is changed: `xs.find(f)!.n = 5`. */
export function chosenPlace(e: Expr, ctx: Ctx): e is CallExpr | Expr & { kind: "MemberExpr" | "IndexExpr" } {
  if (isRecordPlace(e, ctx)) return !isString(inferType(e, ctx).args[0]!); // r[key] (recordValues.ts)
  if (e.kind !== "CallExpr" || e.callee.kind !== "MemberExpr" || !CHOSEN.has(e.callee.property)) return false;
  const t = inferType(e.callee.object, ctx);
  const item = t.name === "Vec" && e.callee.property !== "get" ? t.args[0] : t.name === "HashMap" && e.callee.property === "get" ? t.args[1] : undefined;
  return !!item && !isCopy(item) && !isString(item);
}

/** The `Option<&mut T>` of such a call. */
export function emitChosen(e: Expr, ctx: Ctx): string {
  if (e.kind !== "CallExpr") return emitRecordPlace(e, ctx);
  const c = e.callee as Expr & { kind: "MemberExpr" };
  let root: Expr = c.object;
  while (root.kind === "MemberExpr" || root.kind === "IndexExpr") root = root.object;
  const v = root.kind === "Identifier" ? ctx.lookup(root.name) : undefined;
  if (v && !v.mutable) fail(`cannot modify an element of \`${(root as { name: string }).name}\`: it is a constant`, e.pos, `declare it with \`let ${(root as { name: string }).name}\``);
  const recv = wrap(c.object, ctx, ATOM);
  const [arg] = e.args;
  if (c.property === "get") {
    // The key is written as in a reading call.
    const read = emitCall(e, ctx);
    const at = recv + ".get(";
    if (!read.startsWith(at) || !read.endsWith(".cloned()")) return fail("this value of a Map cannot be changed in place", e.pos, "read it, change it, and set it again");
    return recv + ".get_mut(" + read.slice(at.length, -".cloned()".length);
  }
  if (root.kind !== "Identifier" && root.kind !== "ThisExpr")
    return fail(`the element found by ${c.property} belongs to a temporary array: this change would be lost`, e.pos, "store the array in a variable first");
  if (c.property === "at") {
    if (!arg || e.args.length !== 1 || !isInt(inferType(arg, ctx))) return fail("at takes an integer index", e.pos);
    if (arg.kind === "Literal") return `${recv}.get_mut(${String(arg.value)})`;
    if (arg.kind === "UnaryExpr" && arg.operand.kind === "Literal" && arg.operand.value === 1) return `${recv}.last_mut()`;
    return `({
    let index = ${wrap(arg, ctx, ATOM)} as i64;
    let index = if index < 0 { index + ${recv}.len() as i64 } else { index };
    <usize as std::convert::TryFrom<_>>::try_from(index).ok().and_then(|i| ${recv}.get_mut(i))
})`;
  }
  const position = emitCall({ ...e, callee: { ...c, property: c.property + "Index" } }, ctx);
  const end = ".map_or(-1, |i| i as i32)";
  if (!position.endsWith(end)) return fail(`this value of ${c.property} cannot be changed in place`, e.pos, "use findIndex, then change xs[i]");
  return position.slice(0, -end.length) + `.map(|i| &mut ${recv}[i])`;
}

// ---------- emission ----------

/** `x!` whose value is changed, or read in place: no copy. */
export function emitNonNullPlace(e: Expr & { kind: "CastExpr" }, message: string, ctx: Ctx): string | undefined {
  const t = inferType(e.value, ctx);
  if (t.name !== "Option" || isCopy(t.args[0]!)) return undefined;
  const write = ctx.writes.has(e), value = e.value;
  if (write && chosenPlace(value, ctx)) return emitChosen(value, ctx) + message;
  if (write && value.kind === "CallExpr" && lendsForWriting(value, ctx)) return `${emitExpr(value, ctx)}.as_mut()${message}`;
  if (!write && !ctx.readInPlace.has(e)) return undefined;
  if (value.kind !== "Identifier" && value.kind !== "MemberExpr" && value.kind !== "IndexExpr") return undefined;
  if (ctx.types.get(t.args[0]!.name)?.nativeType) return undefined;
  if (value.kind === "MemberExpr" && ctx.types.get(inferType(value.object, ctx).name)?.fields.get(value.property)?.boxedLink) return undefined;
  if (!write) return `${emitRecordRef(value, ctx) ?? wrap(value, ctx, ATOM) + ".as_ref()"}${message}`;
  let root: Expr = value;
  while (root.kind === "MemberExpr" || root.kind === "IndexExpr") root = root.object;
  if (root.kind === "Identifier" && !ctx.lookup(root.name)?.mutable) fail(`cannot modify \`${root.name}\`: it is a constant`, e.pos, `declare it with \`let ${root.name}\``);
  return `${wrap(value, ctx, ATOM)}.as_mut()${message}`;
}

function lendingOf(e: CallExpr, ctx: Ctx): { root: number; self: boolean } | undefined {
  const c = e.callee;
  const sig = methodOf(e, ctx)?.sig ?? (c.kind === "Identifier" && !ctx.lookup(c.name) ? ctx.fns.get(c.name) : undefined);
  return sig && lending.get(sig);
}

/** Does this call give a `&mut` to its result? */
export const lendsForWriting = (e: Expr, ctx: Ctx): e is CallExpr => e.kind === "CallExpr" && !!lendingOf(e, ctx);

/** The `&mut Self` of a method that returns `this`, stored or given away: a copy. */
export function ownedChain(e: CallExpr, ctx: Ctx): boolean {
  return !ctx.writes.has(e) && !ctx.readInPlace.has(e) && !!lendingOf(e, ctx)?.self;
}

/** The value of a return that lends for writing. */
export function emitWritableReturn(value: Expr, ctx: Ctx): string | undefined {
  if (!lentValues.has(value)) return undefined;
  if (value.kind === "ThisExpr") return "self";
  if (value.kind === "Identifier") return emitExpr(value, ctx);
  if (value.kind === "CallExpr") return chosenPlace(value, ctx) ? fail("an optional element cannot be lent for writing", value.pos, "return it with !") : emitExpr(value, ctx);
  if (value.kind === "CastExpr") return emitOwned(value, ctx);
  return "&mut " + emitExpr(value, ctx);
}

/** The return type, without ` -> `: `&'a mut Item`, `&mut Self`. */
export function writableResult(sig: FnSig, type: string): string | undefined {
  const plan = lending.get(sig);
  return plan && (plan.self ? "&mut Self" : plan.root < 0 ? "&mut " + type : "&'a mut " + type);
}

/** The parameter that the result belongs to: `xs: &'a mut Vec<Item>`. */
export const writableParam = (sig: FnSig, i: number, code: string): string =>
  lending.get(sig)?.root === i ? code.replace(": &mut ", ": &'a mut ") : code;

/** `<'a, T>`. */
export const writableGenerics = (sig: FnSig, generics: string): string =>
  (lending.get(sig)?.root ?? -1) < 0 ? generics : withLifetime(generics);

export const withLifetime = (generics: string, lifetimes = "'a"): string =>
  generics ? "<" + lifetimes + ", " + generics.slice(1) : "<" + lifetimes + ">";

const dropped = new WeakMap<Ctx, Set<string>>();

/** Before the module is written: the functions whose results are only changed keep their variant alone. */
export function dropUnread(program: Program, ctx: Ctx): void {
  while (dropOnce(program, ctx)) { /* a function left alone may have been the last reader of another */ }
}

function dropOnce(program: Program, ctx: Ctx): boolean {
  const written = [...ctx.fns].filter(([name, sig]) => variants.has(sig) && !dropped.get(ctx)?.has(name));
  if (!written.length) return false;
  let done = false;
  const read = new Set<string>();
  forEachNode(program, n => {
    if (n.kind === "Identifier") read.add((n as { name?: string }).name ?? "");
    return undefined;
  });
  for (const [name, sig] of written) {
    if (read.has(name)) continue;
    if (!dropped.has(ctx)) dropped.set(ctx, new Set());
    dropped.get(ctx)!.add(name);
    done = true;
    const imported = ctx.importedFns.get(name);
    if (imported) {
      for (const use of [...ctx.uses]) {
        const lines = use.split("\n"), kept = lines.filter(l => !new RegExp(`^use crate::\\w+::(\\w+ as )?${imported.rust};$`).test(l));
        if (kept.length === lines.length) continue;
        ctx.uses.delete(use);
        if (kept.length) ctx.uses.add(kept.join("\n"));
      }
      continue;
    }
    const at = program.body.findIndex(s => s.kind === "FnDecl" && s.name === name && !s.exported);
    if (at < 0) continue;
    const variant = program.body.find((s): s is FnDecl => s.kind === "FnDecl" && s.name === variants.get(sig));
    if (variant) variant.comments = program.body[at]!.comments;
    program.body.splice(at, 1);
  }
  return done;
}

/** A function that other modules can only change through, or a method: both versions are written. */
export const writtenThrough = (sig: FnSig): boolean => variants.has(sig);
