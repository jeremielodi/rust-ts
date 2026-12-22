import type { Expr, TypeNode, TypeParam } from "../ast.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { isKnown, renderType, resolveType, ty, UNKNOWN, type Ty } from "./types.js";

// Type parameters are visible only while processing their declaration.
// A constrained parameter exposes the trait's methods, without boxing the value.
export function enterGenerics(params: TypeParam[] | undefined, ctx: Ctx): void {
  for (const p of params ?? []) {
    if (ctx.types.has(p.name)) fail("type parameter conflicts with another type: " + p.name, p.pos);
    const trait = p.bound ? ctx.types.get(p.bound) : undefined;
    if (p.bound && !trait?.isTrait) fail("expected a method interface for bound " + p.bound, p.pos);
    ctx.types.set(p.name, {
      name: p.name, parameter: p,
      isClass: false, isTrait: false, traits: new Set(p.bound ? [p.bound] : []),
      privateMembers: new Set(), fields: new Map(), methods: trait?.methods ?? new Map(), ctor: undefined,
    });
  }
}

export function leaveGenerics(params: TypeParam[] | undefined, ctx: Ctx): void {
  for (const p of params ?? []) ctx.types.delete(p.name);
}

export function genericList(params?: TypeParam[], declared = false, extra?: Map<string, Set<string>>): string {
  if (!params?.length) return "";
  return "<" + params.map(p => {
    const bounds = [...(declared && p.bound ? [p.bound] : []), ...(extra?.get(p.name) ?? [])];
    return bounds.length ? p.name + ": " + bounds.join(" + ") : p.name;
  }).join(", ") + ">";
}

function boundSet(sig: FnSig, name: string, ctx: Ctx): Set<string> {
  let bounds = ctx.inferredBounds.get(sig);
  if (!bounds) ctx.inferredBounds.set(sig, bounds = new Map());
  let set = bounds.get(name);
  if (!set) bounds.set(name, set = new Set());
  return set;
}

export function beginBounds(sig: FnSig, params: TypeParam[] | undefined, ctx: Ctx): void {
  for (const p of params ?? []) ctx.types.get(p.name)!.bounds = boundSet(sig, p.name, ctx);
}

// A caller passing Vec<U> to a callee requiring T: Clone also needs U: Clone.
// Record edges so declaration order and recursive calls do not matter.
export function linkBounds(sig: FnSig, params: TypeParam[] | undefined, args: Ty[], ctx: Ctx): void {
  params?.forEach((p, i) => {
    function link(t: Ty): void {
      const target = ctx.types.get(t.name)?.bounds ?? ctx.derives.get(t.name);
      if (target) ctx.boundLinks.push({ source: boundSet(sig, p.name, ctx), target });
      t.args.forEach(link);
    }
    link(args[i] ?? ty(p.name));
  });
}

export function finishBounds(ctx: Ctx): void {
  let changed = true;
  while (changed) {
    changed = false;
    for (const { source, target } of ctx.boundLinks) {
      for (const bound of source) {
        if (target.has(bound)) continue;
        target.add(bound);
        changed = true;
      }
    }
  }
  for (const finish of ctx.genericHeaders) finish();
}

export function requireBound(t: Ty, bound: string, ctx: Ctx): void {
  ctx.derives.get(t.name)?.add(bound);
  ctx.types.get(t.name)?.bounds?.add(bound);
  for (const arg of t.args) requireBound(arg, bound, ctx);
}

type Bindings = Map<string, Ty>;

function substitute(t: Ty, bindings: Bindings): Ty {
  return bindings.get(t.name) ?? (t.args.length ? { ...t, args: t.args.map(a => substitute(a, bindings)) } : t);
}

function specialized<S extends FnSig>(sig: S, bindings: Bindings): S {
  if (!bindings.size) return sig;
  return { ...sig, ret: substitute(sig.ret, bindings), params: sig.params.map(p => ({
    ...p, ty: substitute(p.ty, bindings), input: p.input && substitute(p.input, bindings),
    genericRef: bindings.has(p.ty.name) && p.mode === "ref",
  })) };
}

function classBindings(receiver: Ty, ctx: Ctx): Bindings {
  const params = ctx.types.get(receiver.name)?.typeParams ?? [];
  return new Map(params.map((p, i) => [p.name, receiver.args[i] ?? ty(p.name)]));
}

export function fieldType(receiver: Ty, field: string, ctx: Ctx): Ty {
  const t = ctx.types.get(receiver.name)?.fields.get(field)?.ty;
  return t ? substitute(t, classBindings(receiver, ctx)) : UNKNOWN;
}

export function methodSig(receiver: Ty, method: string, ctx: Ctx) {
  const sig = ctx.types.get(receiver.name)?.methods.get(method);
  return sig && specialized(sig, classBindings(receiver, ctx));
}

// Match nested parameter shapes such as Vec<T> or Pair<T, U>. Inference
// runs during ownership analysis too, when some expressions still lack types.
export function instantiate(sig: FnSig, params: TypeParam[] | undefined,
  call: { args: Expr[]; typeArgs?: TypeNode[]; pos: number }, ctx: Ctx,
  infer: (e: Expr, ctx: Ctx) => Ty, validate = false, expected?: Ty) {
  if (!params?.length) return { sig, args: [] as Ty[] };
  const bindings: Bindings = new Map();
  const explicit = call.typeArgs;
  if (explicit && explicit.length !== params.length)
    fail(`expected ${params.length} type argument(s), got ${explicit.length}`, call.pos);
  explicit?.forEach((a, i) => bindings.set(params[i]!.name, resolveType(a, ctx.types)));
  function match(pattern: Ty, actual: Ty): void {
    if (!isKnown(actual)) return;
    if (params!.some(p => p.name === pattern.name)) {
      if (!bindings.has(pattern.name)) bindings.set(pattern.name, actual);
    } else if (pattern.name === actual.name) {
      pattern.args.forEach((p, i) => match(p, actual.args[i] ?? UNKNOWN));
    }
  }
  if (!explicit) {
    if (expected) match(sig.ret, expected);
    sig.params.forEach((p, i) => {
      const value = call.args[i];
      if (value) match(p.input ?? p.ty, infer(value, ctx));
    });
  }
  const args = params.map(p => {
    const actual = bindings.get(p.name) ?? UNKNOWN;
    if (validate && !isKnown(actual)) fail("cannot infer type parameter " + p.name, call.pos, "supply explicit type arguments");
    if (validate && p.bound && !ctx.types.get(actual.name)?.traits.has(p.bound))
      fail(renderType(actual) + " does not implement " + p.bound, call.pos);
    bindings.set(p.name, actual);
    return actual;
  });
  if (validate) linkBounds(sig, params, args, ctx);
  return { sig: specialized(sig, bindings), args };
}

export function turbofish(args: Ty[], ctx: Ctx): string {
  return args.length ? "::<" + args.map(t => renderType(t, ctx.uses)).join(", ") + ">" : "";
}
