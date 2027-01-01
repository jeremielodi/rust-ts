import type { Expr, TypeNode, TypeParam } from "../ast.js";
import { fail, type Ctx, type FieldInfo, type FnSig, type MethodInfo } from "./context.js";
import { isKnown, renderType, resolveType, ty, UNKNOWN, type Ty } from "./types.js";
import { enterOperator, isOperatorBound, operatorOf } from "./operatorBounds.js";
import { registerOperator } from "./operatorInterfaces.js";
import { boundText, boundTypes, checkBoundArgs, inferFromBounds } from "./boundArgs.js";
import { applyBlankets } from "./blankets.js";
import { resolveSize } from "./constGenerics.js";
import { bindProjections, leaveProjections, projectionParams } from "./projections.js";
import { sizeBound, takesUnsized } from "./unsizedParams.js";
import { closedBounds, satisfies } from "./closedTraits.js";
import { callbackType } from "./expr.js";
import { storedInstance } from "./storedFunctions.js";
import { applyKind, isKindTy, kindPaths, OpaqueBounds } from "./kinds.js";

// Type parameters are visible only while processing their declaration.
// A constrained parameter exposes the trait's methods, without boxing the value.
export function enterGenerics(params: TypeParam[] | undefined, ctx: Ctx): void {
  for (const p of params ?? []) {
    if (ctx.types.has(p.name)) fail("type parameter conflicts with another type: " + p.name, p.pos);
    ctx.types.set(p.name, {
      name: p.name, parameter: p,
      isClass: false, isTrait: false, traits: new Set(p.bounds),
      privateMembers: new Set(), fields: new Map(), methods: new Map(), ctor: undefined,
    });
  }
  kindPaths(params, ctx);
  // Bounds may name the other parameters of the list (S extends Source<T>).
  for (const p of params ?? []) {
    const info = ctx.types.get(p.name)!;
    const methods = new Map<string, MethodInfo>();
    const resolved = boundTypes(p, ctx);
    for (const bound of p.bounds ?? []) {
      if (isOperatorBound(bound, ctx) && resolved?.has(bound)) {
        const operator = resolved.get(bound)!;
        for (const [name, method] of enterOperator(info, operator, registerOperator)) methods.set(name, method);
        continue;
      }
      const trait = ctx.types.get(bound);
      if (!trait?.isTrait) fail("expected a method interface for bound " + bound, p.pos);
      const args = resolved?.get(bound);
      if (trait.typeParams && !args) fail("generic trait bounds require type arguments", p.pos, `${p.name} extends ${bound}<...>`);
      for (const [name, method] of trait.methods) {
        if (methods.has(name)) fail("ambiguous method " + name + " in bounds of " + p.name, p.pos,
          "use distinct method names in the interfaces");
        methods.set(name, args ? methodSig(args, name, ctx)! : method);
      }
    }
    info.methods = methods;
    applyBlankets(info, ctx);
    if (resolved?.size) info.implementedTypes = resolved;
  }
}

export function leaveGenerics(params: TypeParam[] | undefined, ctx: Ctx): void {
  for (const p of params ?? []) {
    ctx.types.delete(p.name);
    leaveProjections(p, ctx);
  }
}

export function genericList(params?: TypeParam[], declared = false, extra?: Map<string, Set<string>>): string {
  params = params?.filter(p => !p.kind);
  if (!params?.length) return "";
  return "<" + params.map(p => {
    if (p.const) return declared ? `const ${p.name}: usize` : p.name;
    const known = [...(declared ? boundText(p) : []), ...(extra?.get(p.name) ?? [])];
    const bounds = declared ? [...known, ...sizeBound(p, known)] : known;
    return bounds.length ? p.name + ": " + bounds.join(" + ") : p.name;
  }).join(", ") + ">";
}

export function boundSet(sig: FnSig, name: string, ctx: Ctx): Set<string> {
  sig = sig.origin ?? sig;
  let bounds = ctx.inferredBounds.get(sig);
  if (!bounds) ctx.inferredBounds.set(sig, bounds = new Map());
  let set = bounds.get(name);
  if (!set) bounds.set(name, set = new Set());
  return set;
}

export function beginBounds(sig: FnSig, params: TypeParam[] | undefined, ctx: Ctx): void {
  for (const p of [...params ?? [], ...projectionParams(params)]) if (!p.const) ctx.types.get(p.name)!.bounds = p.kind ? new OpaqueBounds(p) : boundSet(sig, p.name, ctx);
}

// A caller passing Vec<U> to a callee requiring T: Clone also needs U: Clone.
// Record edges so declaration order and recursive calls do not matter.
export function linkBounds(sig: FnSig, params: TypeParam[] | undefined, args: Ty[], ctx: Ctx): void {
  const open = projectionParams(params);
  if (open.length) {
    const bindings: Bindings = new Map(params!.map((p, i) => [p.name, args[i] ?? ty(p.name)]));
    bindProjections(params, bindings, ctx);
    args = [...params!, ...open].map(p => bindings.get(p.name) ?? ty(p.name));
    params = [...params!, ...open];
  }
  params?.forEach((p, i) => {
    function link(t: Ty): void {
      const target = ctx.types.get(t.name)?.bounds ?? closedBounds(t, ctx) ?? ctx.derives.get(t.name);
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

/** A value with these parameters goes in a box that outlives the call: `T: 'static`. */
export function requireStatic(t: Ty, ctx: Ctx): void {
  if (!ctx.derives.has(t.name) && !ctx.types.get(t.name)?.fields.size) {
    closedBounds(t, ctx)?.add("'static");
    ctx.types.get(t.name)?.bounds?.add("'static");
  }
  for (const arg of t.args) requireStatic(arg, ctx);
}

export function requireBound(t: Ty, bound: string, ctx: Ctx): void {
  // Copies of a shared pointer share its value: they never clone it.
  if (bound === "Clone" && ["Rc", "Arc", "Weak"].includes(t.name)) return;
  ctx.derives.get(t.name)?.add(bound);
  closedBounds(t, ctx)?.add(bound);
  ctx.types.get(t.name)?.bounds?.add(bound);
  for (const arg of t.args) requireBound(arg, bound, ctx);
}

type Bindings = Map<string, Ty>;

export function substitute(t: Ty, bindings: Bindings): Ty {
  // Apply<F, T>: the type itself, once F is known (kinds.ts).
  if (t.name === "Apply" && t.args[0]?.path) {
    const kind = t.args[0], known = bindings.get(kind.name);
    // Inside the class itself, F is still F.
    return applyKind(!known || (known.name === kind.name && !known.path && !known.kindBody) ? kind : known, substitute(t.args[1]!, bindings));
  }
  if (t.stored) return storedInstance(t, a => substitute(a, bindings));
  return bindings.get(t.name) ?? (t.args.length ? { ...t, args: t.args.map(a => substitute(a, bindings)),
    ...(t.size && { size: substitute(t.size, bindings) }), ...(t.kindBody && { kindBody: substitute(t.kindBody, bindings) }) } : t);
}

function specialized<S extends FnSig>(sig: S, bindings: Bindings): S {
  if (!bindings.size) return sig;
  return { ...sig, origin: sig.origin ?? sig, ret: sig.ret.name === "Fn" ? storedInstance(sig.ret, a => substitute(a, bindings)) : substitute(sig.ret, bindings), params: sig.params.map(p => ({
    ...p, ty: substitute(p.ty, bindings), input: p.input && substitute(p.input, bindings),
    ...(p.ty.name === "Fn" && { genericFn: p.genericFn ?? p.ty }),
    genericRef: p.genericRef || (bindings.has(p.ty.name) && p.mode === "ref"),
  })) };
}

/** A signature with other names for its type parameters. */
export const renameParams = <S extends FnSig>(sig: S, bindings: Bindings): S => specialized(sig, bindings);

function receiverBindings(receiver: Ty, ctx: Ctx): Bindings {
  const params = ctx.types.get(receiver.name)?.typeParams ?? [];
  const bindings: Bindings = new Map(params.map((p, i) => [p.name, receiver.args[i] ?? ty(p.name)]));
  bindProjections(params, bindings, ctx);
  return bindings;
}

export function fieldType(receiver: Ty, field: string, ctx: Ctx): Ty {
  const t = ctx.types.get(receiver.name)?.fields.get(field)?.ty;
  return t ? substitute(t, receiverBindings(receiver, ctx)) : UNKNOWN;
}

export function implementedType(receiver: Ty, name: string, ctx: Ctx): Ty | undefined {
  if (receiver.trait && receiver.name === name) return receiver;
  const declared = ctx.types.get(receiver.name)?.implementedTypes?.get(name) ?? operatorOf(ctx.types.get(receiver.name), name);
  return declared && substitute(declared, receiverBindings(receiver, ctx));
}

/** Keep the declaration reusable across different instantiations of one interface. */
export function specializedFields(receiver: Ty, fields: Map<string, FieldInfo>, ctx: Ctx): Map<string, FieldInfo> {
  const bindings = receiverBindings(receiver, ctx);
  const result = new Map<string, FieldInfo>();
  for (const [name, field] of fields)
    result.set(name, { ...field, ty: substitute(field.ty, bindings) });
  return result;
}

export function methodSig(receiver: Ty, method: string, ctx: Ctx) {
  const sig = ctx.types.get(receiver.name)?.methods.get(method);
  return sig && specialized(sig, receiverBindings(receiver, ctx));
}

// Match nested parameter shapes such as Vec<T> or Pair<T, U>. Inference
// runs during ownership analysis too, when some expressions still lack types.
export function instantiate(sig: FnSig, params: TypeParam[] | undefined,
  call: { args: Expr[]; typeArgs?: TypeNode[]; pos: number }, ctx: Ctx,
  infer: (e: Expr, ctx: Ctx) => Ty, validate = false, expected?: Ty, declaration = sig) {
  if (!params?.length) return { sig, args: [] as Ty[] };
  const bindings: Bindings = new Map();
  const explicit = call.typeArgs;
  if (explicit && explicit.length !== params.length)
    fail(`expected ${params.length} type argument(s), got ${explicit.length}`, call.pos);
  explicit?.forEach((a, i) => bindings.set(params[i]!.name, params[i]!.const ? resolveSize(a, ctx.types) : resolveType(a, ctx.types)));
  function match(pattern: Ty, actual: Ty): void {
    if (!isKnown(actual)) return;
    if (params!.some(p => p.name === pattern.name)) {
      if (!bindings.has(pattern.name)) bindings.set(pattern.name, actual);
    } else if (pattern.name === actual.name) {
      pattern.args.forEach((p, i) => match(p, actual.args[i] ?? UNKNOWN));
      if (pattern.size && actual.size) match(pattern.size, actual.size);
    }
  }
  if (!explicit) {
    if (expected) match(sig.ret, expected);
    sig.params.forEach((p, i) => {
      const value = call.args[i];
      if (value) match(p.input ?? p.ty, infer(value, ctx));
      // sum([1, 2, 3]): the literal gives the size, and the size of its rows.
      for (let t: Ty | undefined = p.ty, v: Expr | undefined = value; t?.size && v?.kind === "ArrayExpr"; t = t.args[0], v = v.items[0]?.value)
        match(t.size, ty(String(v.items.length)));
    });
    inferFromBounds(params, bindings, ctx, match);
    // xs: Apply<F, A>, once F is known from its implementation.
    const kinds = new Map([...bindings].filter(([, t]) => isKindTy(t)));
    if (kinds.size) sig.params.forEach((p, i) => {
      const value = call.args[i];
      if (value) match(substitute(p.input ?? p.ty, kinds), infer(value, ctx));
    });
    // xs => xs * 2: the parameters of the callback are known from the other arguments.
    const open = (t: Ty): boolean => params!.some(p => p.name === t.name && !isKnown(bindings.get(p.name) ?? UNKNOWN)) || t.args.some(open);
    sig.params.forEach((p, i) => {
      const value = call.args[i];
      const fn = p.input ?? p.ty;
      if (value?.kind !== "ArrowExpr" || value.params.every(q => q.type) || fn.name !== "Fn" || value.params.length !== fn.args.length - 1) return;
      const inputs = fn.args.slice(0, -1);
      if (open(fn.args.at(-1)!) && !inputs.some(open))
        match(fn.args.at(-1)!, callbackType(value, inputs.map(t => substitute(t, bindings)), ctx, true));
    });
  }
  bindProjections(params, bindings, ctx);
  const unsized = new Set<string>();
  const args = params.map(p => {
    const actual = bindings.get(p.name) ?? UNKNOWN;
    if (validate && !isKnown(actual)) fail("cannot infer type parameter " + p.name, call.pos, "supply explicit type arguments");
    if (validate && !!p.kind !== isKindTy(actual)) fail(`${p.name} expects a ${p.kind ? "kind" : "type"}, not ${renderType(actual)}`, call.pos);
    const dynamic = takesUnsized(p, actual, declaration, ctx);
    if (validate) for (const bound of p.bounds ?? []) {
      if (!satisfies(actual, bound, ctx.types) && !(dynamic && actual.name === bound)) {
        if (actual.trait && actual.name === bound)
          fail(`the interface value ${bound} cannot be given to ${p.name}: it is moved, stored or returned there, and its size is unknown`, call.pos,
            `take a ${bound} instead of a type parameter, or only read ${p.name}`);
        fail(renderType(actual) + " does not implement " + bound, call.pos);
      }
    }
    bindings.set(p.name, actual);
    if (dynamic) unsized.add(p.name);
    return actual;
  });
  if (validate) checkBoundArgs(params, bindings, ctx, call.pos);
  if (validate) linkBounds(declaration, params, args, ctx);
  // The argument is a `&dyn Shape`: rustc finds the parameter from it.
  return { sig: specialized(sig, bindings), args: args.map((t, i) => unsized.has(params[i]!.name) ? UNKNOWN : t) };
}

export function turbofish(args: Ty[], ctx: Ctx): string {
  args = args.filter(t => !isKindTy(t));
  // A parameter `s: Store` is a `&impl Store`: only rustc knows its type.
  return args.length ? "::<" + args.map(t => t.closed ? "_" : renderType(t, ctx.uses)).join(", ") + ">" : "";
}
