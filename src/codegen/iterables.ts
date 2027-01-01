// P8-4a: collections that give an iterator, generator methods, and loops that stop early.
//
//   class Bag implements Iterable<string> {
//     [Symbol.iterator]() { return this.items[Symbol.iterator](); }     the loop reads bag.items in place
//     [Symbol.iterator]() { return new BagIterator(this.items); }       fn iter(&self) -> BagIterator
//     *[Symbol.iterator](): Generator<string> { ... yield x; ... }      a generator over a copy of the object
//   }
//
// Leaving a loop early ends a generator, and calls the return() of a class iterator, as in JavaScript:
// the loop reads them through RustTsLoop, whose Drop does it on break, return and errors.
import type { Block, ClassDecl, Expr, FnDecl, MemberExpr, MethodDecl, Program, Stmt, TypeNode, TypeRef } from "../ast.js";
import { fail, forEachExpr, type Ctx, type TypeInfo } from "./context.js";
import { inferType } from "./expr.js";
import type { Ty } from "./types.js";
import { jumpsOut } from "../labels.js";
import { forEachNode } from "./lending.js";

export const ITERATOR = "[Symbol.iterator]";
const HINT = "[Symbol.iterator]() { return this.items[Symbol.iterator](); }";

/** How a loop reads an object of the class: a place of the object, or a method that gives the iterator. */
type Access = { place: Expr } | { method: string };
const declared = new WeakMap<ClassDecl, Access>();
const accesses = new WeakMap<TypeInfo, Access>();
/** The parameter that stands for `this` in the function made from a generator method. */
const receivers = new WeakMap<FnDecl, string>();
export const generatorMethods = new WeakMap<MethodDecl, string>();

/** `this.items` or `this.a.b`. */
function placeOfThis(e: Expr): boolean {
  return e.kind === "MemberExpr" && (e.object.kind === "ThisExpr" || placeOfThis(e.object));
}

/** `this.items[Symbol.iterator]()`, `this.items.values()`, or `yield* this.items` in a generator. */
function delegate(e: Expr | undefined): Expr | undefined {
  if (e?.kind !== "CallExpr" || e.args.length || e.callee.kind !== "MemberExpr" || !placeOfThis(e.callee.object)) return undefined;
  if (e.callee.property === ITERATOR) return e.callee.object;
  return ["values", "keys", "entries"].includes(e.callee.property) ? e : undefined;
}

/** `for (const x of this.items) yield x;` alone in the generator: the loop reads this.items. */
function delegatedLoop(s: Stmt | undefined): Expr | undefined {
  if (s?.kind !== "ForOfStmt" || s.pattern || s.await) return undefined;
  const only = s.body.kind === "Block" ? s.body.body.length === 1 ? s.body.body[0] : undefined : s.body;
  if (only?.kind !== "YieldStmt" || only.value.kind !== "Identifier" || only.value.name !== s.name) return undefined;
  return placeOfThis(s.iterable) ? s.iterable : delegate(s.iterable);
}

const freeName = (name: string, used: Set<string>): string => {
  while (used.has(name)) name += "_";
  used.add(name);
  return name;
};

/** [Symbol.iterator]() of a collection leaves the class, or becomes its method `iter`. */
export function takeIterable(s: ClassDecl, m: MethodDecl, program: Program): void {
  const body = m.body?.body ?? [];
  const last = body.at(-1);
  const place = body.length !== 1 ? undefined : m.generator ? delegatedLoop(last) : last?.kind === "ReturnStmt" ? delegate(last.value) : undefined;
  s.implements = s.implements.filter(ref => ref.name !== "Iterable");
  if (place) {
    s.methods = s.methods.filter(x => x !== m);
    declared.set(s, { place });
    return;
  }
  if (!m.generator) m.returnType = iteratorType(last, m, program);
  m.name = freeName("iter", new Set([...s.methods, ...s.fields].map(x => x.name)));
  declared.set(s, { method: m.name });
}

/** The type of the iterator that [Symbol.iterator]() returns: Iterator<T> alone does not name it. */
function iteratorType(last: Stmt | undefined, m: MethodDecl, program: Program): TypeNode {
  const value = last?.kind === "ReturnStmt" ? last.value : undefined;
  const written = m.returnType?.kind === "TypeRef" ? m.returnType : undefined;
  if (value?.kind === "NewExpr") return { kind: "TypeRef", name: value.className, args: value.typeArgs ??
    (generic(value.className, program) ? written?.args ?? [] : []), pos: m.pos };
  if (value?.kind === "CallExpr" && value.callee.kind === "Identifier") {
    const name = value.callee.name;
    const fn = program.body.find((s): s is FnDecl => s.kind === "FnDecl" && s.name === name);
    const item = written?.args[0] ?? (fn?.generator && !fn.typeParams && fn.returnType?.kind === "TypeRef" ? fn.returnType.args[0] : undefined);
    if (item && (!fn || fn.generator)) return { kind: "TypeRef", name: "Generator", args: [item], pos: m.pos };
  }
  return fail("[Symbol.iterator]() must return this, an iterator class, a generator or the iterator of a field", m.pos, HINT);
}

const generic = (name: string, program: Program) => program.body.some(s => s.kind === "ClassDecl" && s.name === name && s.typeParams?.length);

/**
 * `*walk(): Generator<T> { ... this.items ... }` → a generator function that owns the object it reads:
 * the method gives it a copy, as Rust cannot keep a borrow of the object in an iterator that is stored.
 */
export function takeGeneratorMethods(program: Program): void {
  const used = new Set(program.body.flatMap(s => "name" in s && typeof s.name === "string" ? [s.name] : []));
  for (const s of [...program.body]) {
    if (s.kind !== "ClassDecl") continue;
    for (const m of s.methods) {
      if (!m.generator || !m.body) continue;
      const self = freeName("source", new Set(m.params.map(p => p.name)));
      const name = freeName(s.name[0]!.toLowerCase() + s.name.slice(1) + m.name[0]!.toUpperCase() + m.name.slice(1), used);
      let reads = false;
      const node = m.body as Block;
      forEachExpr(node, e => {
        if (m.isStatic) {
          // A static call has no instance to capture. Resolve this.method()
          // through the declaring class before lifting the generator body.
          if (e.kind === "MemberExpr" && e.object.kind === "ThisExpr")
            e.object = { kind: "Identifier", name: s.name, pos: e.object.pos };
          if (e.kind === "ThisExpr") fail("a static generator can only use `this` to access a static member", e.pos);
          return;
        }
        if (e.kind === "MemberExpr" && e.object.kind === "ThisExpr") e.delegated = true;
        if (e.kind !== "ThisExpr") return;
        reads = true;
        const id = e as unknown as { kind: string; name: string };
        id.kind = "Identifier";
        id.name = self;
      });
      const typeParams = [...(m.isStatic ? [] : s.typeParams ?? []), ...m.typeParams ?? []];
      const type: TypeRef = { kind: "TypeRef", name: s.name, args: (s.typeParams ?? []).map(p => ({ kind: "TypeRef", name: p.name, args: [], pos: m.pos })), pos: m.pos };
      const fn: FnDecl = { kind: "FnDecl", name, generator: true, exported: false, pos: m.pos, returnType: m.returnType,
        ...(typeParams.length && { typeParams }), params: [...(reads ? [{ name: self, type, pos: m.pos }] : []), ...m.params], body: node };
      if (reads) receivers.set(fn, self);
      generatorMethods.set(m, name);
      program.body.splice(program.body.indexOf(s) + 1, 0, fn);
      m.generator = undefined;
      m.body = { kind: "Block", pos: m.pos, body: [{ kind: "ReturnStmt", pos: m.pos, value: { kind: "CallExpr", pos: m.pos,
        callee: { kind: "Identifier", name, pos: m.pos }, args: [...(reads ? [{ kind: "ThisExpr" as const, pos: m.pos }] : []),
          ...m.params.map(p => ({ kind: "Identifier" as const, name: p.name, pos: m.pos }))] } }] };
    }
  }
}

/** Cloning the receiver must preserve the identity of fields written by the generator. */
export function shareGeneratorFields(program: Program, ctx: Ctx): void {
  for (const fn of program.body) {
    if (fn.kind !== "FnDecl") continue;
    const self = receivers.get(fn);
    const param = self && ctx.fns.get(fn.name)?.params.find(p => p.name === self);
    if (!param || !ctx.mutated.has(param)) continue;
    const info = ctx.types.get(param.ty.name)!;
    forEachExpr(fn.body, e => {
      if (e.kind !== "MemberExpr" || !ctx.writes.has(e) || e.object.kind !== "Identifier" || e.object.name !== self) return;
      const field = info.fields.get(e.property);
      if (!field) fail("a generator must modify receiver fields directly", e.pos);
      field.generatorShared = true;
    });
  }
}

/** After the declarations: the access of each class that is iterated. */
export function discoverIterables(program: Program, ctx: Ctx): void {
  for (const s of program.body) {
    const access = s.kind === "ClassDecl" ? declared.get(s) : undefined;
    if (access) accesses.set(ctx.types.get((s as ClassDecl).name)!, access);
  }
}

/** A class of the runtime whose objects are read through one of their fields (urls.ts). */
export function provideIterable(info: TypeInfo, field: string): void {
  accesses.set(info, { place: { kind: "MemberExpr", object: { kind: "ThisExpr", pos: 0 }, property: field, pos: 0 } });
}

const iterated = new WeakMap<Expr, Expr>();

/** What a loop over an object of an iterable class reads: `bag.items`, or `bag.iter()`. */
export function iterableRead(t: Ty, e: Expr, ctx: Ctx): { read: Expr; place: boolean } | undefined {
  const info = ctx.types.get(t.name);
  const access = info && accesses.get(info);
  if (!access) return undefined;
  const place = "place" in access;
  let read = iterated.get(e);
  if (!read) iterated.set(e, read = place ? onObject(access.place, e)
    : { kind: "CallExpr", callee: { kind: "MemberExpr", object: e, property: access.method, pos: e.pos }, args: [], pos: e.pos });
  // this.items.values(): the array or the Set itself.
  if (place && read.kind === "CallExpr" && read.callee.kind === "MemberExpr" && read.callee.property === "values" &&
      inferType(read.callee.object, ctx).name !== "HashMap") read = read.callee.object;
  return { read, place };
}

/** `this.items` read on `object`. Its private fields stay readable: the class gives them itself. */
function onObject(place: Expr, object: Expr): Expr {
  if (place.kind === "ThisExpr") return object;
  if (place.kind === "CallExpr") return { ...place, callee: onObject(place.callee, object) };
  const m = place as MemberExpr;
  return { ...m, object: onObject(m.object, object), delegated: true };
}

/** The field a loop of another module reads must be visible there. */
export function iteratedField(info: TypeInfo, field: string): boolean {
  const access = accesses.get(info);
  if (!access || !("place" in access)) return false;
  let e: Expr = access.place;
  while (e.kind === "CallExpr" ? e.callee.kind === "MemberExpr" : e.kind === "MemberExpr" && e.object.kind !== "ThisExpr")
    e = e.kind === "CallExpr" ? (e.callee as MemberExpr).object : (e as MemberExpr).object;
  return e.kind === "MemberExpr" && e.property === field;
}

/** break, return or throw: the loop may stop before the end of its iterator. `jumpsOnly`: what comes after the loop may run. */
export function leavesEarly(body: Stmt, jumpsOnly = false): boolean {
  let found = false;
  const cases = new Set<object>();
  const visit = (s: Stmt | undefined, depth: number): void => {
    if (!s || found) return;
    // The break that ends a case stays in the loop.
    if (jumpsOnly && s.kind === "LoopControl" && s.op === "break" && !s.label && cases.has(s)) return;
    switch (s.kind) {
      case "ReturnStmt": case "ThrowStmt": found = !jumpsOnly; break;
      case "YieldStmt": if (s.closes && !jumpsOnly) found = true; break;
      case "LoopControl": if (s.op === "break" ? jumpsOut(s, depth) : jumpsOut(s, depth + 1)) found = true; break;
      case "Block": s.body.forEach(x => visit(x, depth)); break;
      case "IfStmt": visit(s.then, depth); visit(s.else, depth); break;
      case "LoopStmt": case "ForOfStmt": visit(s.body, depth + 1); break;
      case "SwitchStmt": forEachNode(s.cases, n => {
        if (n.kind === "LoopStmt" || n.kind === "ForOfStmt" || n.kind === "ArrowExpr") return false;
        if (n.kind === "LoopControl") cases.add(n);
        return undefined;
      }); s.cases.forEach(c => c.body.forEach(x => visit(x, depth))); break;
      case "TryStmt": visit(s.block, depth); visit(s.handler, depth); visit(s.finalizer, depth); break;
    }
  };
  visit(body, 0);
  return found;
}

/** The runtime module: loops that close their iterator when they stop early. */
export function iterationRuntime(rust: string): string | undefined {
  if (!/\bRustTsLoop\b|\bRustTsClose\b/.test(rust)) return undefined;
  return `/** An iterator that a loop ends when it stops early: a generator, or a class with return(). */
pub trait RustTsClose: Iterator {
    fn close(&mut self);
}

/** The iterator during a loop. Dropped before the last value, it closes the iterator. */
pub struct RustTsLoop<'a, I: RustTsClose> {
    source: &'a mut I,
    done: bool,
}

#[allow(dead_code)]
impl<'a, I: RustTsClose> RustTsLoop<'a, I> {
    pub fn new(source: &'a mut I) -> Self {
        RustTsLoop { source, done: false }
    }
}

impl<'a, I: RustTsClose> Iterator for RustTsLoop<'a, I> {
    type Item = I::Item;
    fn next(&mut self) -> Option<I::Item> {
        let value = self.source.next();
        self.done = value.is_none();
        value
    }
}

impl<'a, I: RustTsClose> Drop for RustTsLoop<'a, I> {
    fn drop(&mut self) {
        if !self.done {
            self.source.close();
        }
    }
}`;
}
