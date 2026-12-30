// P8-4a: class iterators of the TypeScript protocol.
//
//   class Countdown implements IterableIterator<int> {
//     next(): IteratorResult<int> { ... return { value: n, done: false }; ... return { value: undefined, done: true }; }
//     [Symbol.iterator]() { return this; }
//   }
//   for (const i of new Countdown(3)) ...        [...it]        Array.from(it)
//
// → impl Iterator for Countdown { type Item = i32; fn next(&mut self) -> Option<i32> { ... Some(n) ... None } }
//   for i in Countdown::new(3) { ... }           it.by_ref().collect::<Vec<_>>()
//
// Node.js runs the same source with its own protocol. A loop and a spread read the same iterator,
// as in JavaScript: what a loop leaves (break) is still there for the next reader.
import type { ClassDecl, Expr, ForOfStmt, MethodDecl, Program } from "../ast.js";
import { fail, forEachExpr, rustName, type Ctx, type ParamInfo, type TypeInfo } from "./context.js";
import { ATOM, emitExpr, emitOwned, inferType, wrap } from "./expr.js";
import { genericList, methodSig } from "./generics.js";
import { iterSource, rustPattern, type IterSource } from "./iteration.js";
import { isDisposable } from "./dispose.js";
import type { Out } from "./stmt.js";
import { isStream } from "./streamTypes.js";
import { checkExchangeLoop, isExchange } from "./sentValues.js";
import { ITERATOR, discoverIterables, iterableRead, leavesEarly, takeGeneratorMethods, takeIterable } from "./iterables.js";
import { UNKNOWN, renderType, type Ty } from "./types.js";

const PROTOCOL = new Set(["IterableIterator", "Iterator", "Iterable"]);
const RESULT_HINT = "return { value: x, done: false }; or return { value: undefined, done: true };";

/** Classes whose [Symbol.iterator]() returns this, found before their types are collected. */
const iteratorClasses = new WeakSet<ClassDecl>();
/** The iterator classes, once their next() is known. */
const iteratorInfos = new WeakSet<TypeInfo>();

/**
 * Before the declarations are collected: IterableIterator<T> is not a trait of the program, and
 * [Symbol.iterator]() { return this; } has no Rust counterpart (the struct is its own iterator).
 */
export function takeIteratorProtocol(program: Program): void {
  const own = new Set(program.body.flatMap(s => "name" in s && typeof s.name === "string" ? [s.name] : []));
  for (const s of program.body) {
    if (s.kind !== "ClassDecl") continue;
    const protocol = s.implements.filter(ref => PROTOCOL.has(ref.name) && !own.has(ref.name));
    const method = s.methods.find(m => m.name === ITERATOR);
    if (!method && !protocol.length) continue;
    if (!method) fail(`the iterator ${s.name} needs [Symbol.iterator]() { return this; }`, s.pos);
    const body = method.body?.body ?? [];
    const only = body[0];
    if (body.length !== 1 || only?.kind !== "ReturnStmt" || only.value?.kind !== "ThisExpr") {
      // A class with next() is its own iterator; the others give one (iterables.ts).
      if (s.methods.some(m => m.name === "next" && m.returnType?.kind === "TypeRef" && m.returnType.name === "IteratorResult"))
        fail("[Symbol.iterator]() must return this", method.pos, "a class that is its own iterator: [Symbol.iterator]() { return this; }");
      takeIterable(s, method, program);
      continue;
    }
    for (const ref of protocol)
      if (ref.args.length !== 1) fail(`${ref.name} takes the type of the values`, ref.pos, `implements ${ref.name}<int>`);
    s.implements = s.implements.filter(ref => !protocol.includes(ref));
    s.methods = s.methods.filter(m => m !== method);
    iteratorClasses.add(s);
  }
  takeGeneratorMethods(program);
}

/** After the declarations: next() of each iterator class, and the type of its values. */
export function discoverIterators(program: Program, ctx: Ctx): void {
  discoverIterables(program, ctx);
  for (const s of program.body) {
    if (s.kind !== "ClassDecl" || !iteratorClasses.has(s)) continue;
    const info = ctx.types.get(s.name)!;
    const m = s.methods.find(m => m.name === "next");
    const hint = "next(): IteratorResult<T> { ... }";
    if (!m) fail(`the iterator ${s.name} needs a method next(): IteratorResult<T>`, s.pos, hint);
    if (m.isPrivate || m.isStatic || m.async || m.typeParams || m.params.length || !m.body)
      fail("next() of an iterator must be a public synchronous instance method without parameters", m.pos, hint);
    if (m.returnType?.kind !== "TypeRef" || m.returnType.name !== "IteratorResult")
      fail("next() of an iterator returns IteratorResult<T>", m.pos, hint);
    iteratorInfos.add(info);
  }
}

/** next() of an iterator class: emitted in impl Iterator, with `&mut self`. */
export function isIteratorNext(info: TypeInfo, name: string): boolean {
  return name === "next" && iteratorInfos.has(info);
}

/** A value of an iterator class, read by for...of, a spread or Array.from. */
export function iteratorSource(t: Ty, e: Expr, ctx: Ctx, delegate = false): IterSource | undefined {
  if (t.name === "RustTsGenerator") return { kind: "iterator", collection: e, type: t, item: t.args[0]! };
  if (isExchange(t)) {
    if (!delegate) checkExchangeLoop(t, e);
    return { kind: "iterator", collection: e, type: t, item: t.args[0]! };
  }
  const info = ctx.types.get(t.name);
  if (!info || !iteratorInfos.has(info)) {
    const own = iterableRead(t, e, ctx);
    return own && iterSource(own.read, ctx);
  }
  return { kind: "iterator", collection: e, type: t, item: methodSig(t, "next", ctx)?.ret.args[0] ?? UNKNOWN };
}

/** Reading an iterator advances it: the loop and the spread borrow it mutably. */
export function iteratorMode(e: Expr, ctx: Ctx): ParamInfo["mode"] | undefined {
  return isIterator(inferType(e, ctx), ctx) ? "mut" : undefined;
}

export function hasMutableNext(t: Ty, ctx: Ctx): boolean {
  return isStream(t) || isIterator(t, ctx);
}

/** A generator, or an object of an iterator class. */
export function isIterator(t: Ty, ctx: Ctx): boolean {
  const info = ctx.types.get(t.name);
  return t.name === "RustTsGenerator" || isExchange(t) || (!!info && iteratorInfos.has(info));
}

/** A loop that stops early ends a generator, and calls the return() of a class. */
const closes = (t: Ty, ctx: Ctx): boolean => t.name === "RustTsGenerator" || isExchange(t) || !!ctx.types.get(t.name)?.methods.has("return");

/**
 * The iterator, read in place when it is a variable or a field (`it.by_ref()`), or the new value.
 * `early`: the reader may stop before the end, and must then close the iterator (iterables.ts).
 */
export function readIterator(e: Expr, ctx: Ctx, early = false): string {
  const t = inferType(e, ctx);
  const named = ["Identifier", "MemberExpr", "ThisExpr", "IndexExpr"].includes(e.kind);
  if (early && closes(t, ctx) && (named || t.name !== "RustTsGenerator" || ctx.closing.used))
    return `crate::RustTsLoop::new(${named ? wrap(e, ctx, ATOM) + ".by_ref()" : "&mut " + wrap(e, ctx, ATOM)})`;
  return named ? wrap(e, ctx, ATOM) + ".by_ref()" : emitExpr(e, ctx);
}

/** `for (const x of it)` → `for x in it.by_ref()`: each value is owned by the loop. */
export function iteratorForOf(s: ForOfStmt, ctx: Ctx): string | undefined {
  if (s.await) return undefined;
  const source = iterSource(s.iterable, ctx);
  if (source?.kind !== "iterator") return undefined;
  const recv = readIterator(source.collection, ctx, leavesEarly(s.body));
  if (s.pattern) {
    const p = rustPattern(s.pattern, source.item, false, s.mutable, ctx);
    for (const [b, v] of p.bindings) ctx.declare(b.name, v);
    return `for ${p.code} in ${recv}`;
  }
  let used = false;
  forEachExpr([s.body], e => {
    if (e.kind === "Identifier" && e.name === s.name) used = true;
  });
  // `_` would drop a resource before the body: it keeps a name.
  const rn = (s.using && !used ? "_" : "") + rustName(s.name);
  if (s.using && !isDisposable(source.item, ctx)) fail("using requires a class with [Symbol.dispose]()", s.pos);
  ctx.declare(s.name, { rustName: rn, ty: source.item, mutable: s.mutable, using: s.using });
  return `for ${!used && !s.using ? "_" : (s.mutable && ctx.mutated.has(s) ? "mut " : "") + rn} in ${recv}`;
}

/** `[...it]`, `Array.from(it)` → `it.by_ref().collect::<Vec<_>>()`: the values that remain. */
export function iteratorCollect(source: IterSource, ctx: Ctx): string | undefined {
  if (source.kind !== "iterator") return undefined;
  return `${readIterator(source.collection, ctx)}.collect::<Vec<_>>()`;
}

/** `{ value: x, done: false }` → `Some(x)`; `{ value: undefined, done: true }` → `None`. */
export function emitIteratorResult(e: Expr & { kind: "ObjectExpr" }, expected: Ty | undefined, ctx: Ctx): string | undefined {
  const names = e.fields.map(f => f.name).sort().join(",");
  if (expected?.name !== "Option" || names !== "done,value") return undefined;
  const done = e.fields.find(f => f.name === "done")!.value;
  const value = e.fields.find(f => f.name === "value")!.value;
  if (done.kind !== "Literal" || done.litKind !== "boolean") fail("the done of an iterator result is true or false", done.pos, RESULT_HINT);
  if (done.value) {
    if (value.kind !== "Identifier" || (value.name !== "None" && value.name !== "undefined"))
      fail("a finished iterator result has no value", value.pos, RESULT_HINT);
    return "None";
  }
  return `Some(${emitOwned(value, ctx, expected.args[0])})`;
}

/** `impl Iterator for X { type Item = T; fn next(&mut self) -> Option<T> { ... } }`. */
export function emitIteratorImpl(s: ClassDecl, info: TypeInfo, generics: string, target: string, out: Out, ctx: Ctx,
  emitMethod: (m: MethodDecl) => void): void {
  if (!iteratorInfos.has(info)) return;
  const next = s.methods.find(m => m.name === "next")!;
  const sig = info.methods.get("next")!;
  const item = sig.ret.args[0] ?? UNKNOWN;
  out.line();
  const header = out.lines.length;
  out.line(`impl${generics} Iterator for ${target} {`);
  out.indent();
  out.line(`type Item = ${renderType(item, ctx.uses)};`);
  out.line();
  const method = out.lines.length + (next.comments?.length ?? 0);
  emitMethod(next);
  out.dedent();
  out.line("}");
  if (info.methods.has("return")) {
    out.line();
    const close = out.lines.length;
    out.line(`impl${generics} crate::RustTsClose for ${target} {`);
    // RustTsClose extends Iterator: the bounds of next() and those of return().
    if (s.typeParams) ctx.genericHeaders.push(() => {
      const bounds = new Map<string, Set<string>>();
      for (const own of [sig, info.methods.get("return")!]) for (const [name, set] of ctx.inferredBounds.get(own) ?? [])
        bounds.set(name, new Set([...bounds.get(name) ?? [], ...set]));
      out.lines[close] = `impl${genericList(s.typeParams, true, bounds)} crate::RustTsClose for ${target} {`;
    });
    out.line("    fn close(&mut self) {");
    out.line(`        ${sig.ret.name === "()" ? "" : "let _ = "}self.r#return();`);
    out.line("    }");
    out.line("}");
  }
  // The bounds next() needs (T: Clone) go on the impl: a trait method cannot add its own.
  if (s.typeParams) ctx.genericHeaders.push(() => {
    out.lines[header] = `impl${genericList(s.typeParams, true, ctx.inferredBounds.get(sig))} Iterator for ${target} {`;
    for (let i = method; i < out.lines.length; i++) {
      if (!out.lines[i]!.includes("fn next(")) continue;
      out.lines[i] = out.lines[i]!.replace(/ where .*\{$/, " {");
      break;
    }
  });
}
