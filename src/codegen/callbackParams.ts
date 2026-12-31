// P8-9g: the errors of the callbacks given to the functions of the program reach a try/catch.
//
//   function twice(n: int, f: (n: int) => int): int { return f(f(n)); }
//   try { twice(1, n => check(n)); } catch { ... }
//     →  fn twice(n: i32, f: impl Fn(i32) -> Result<i32, crate::RustTsError>) -> Result<i32, crate::RustTsError> {
//            Ok(f(f(n)?)?)
//        }
//        twice(1, |n| Ok(check(n)?))
//
// The parameter `f` has its own signature in the analysis (errors.ts), as a function has: the
// errors of every callback given to it are its errors, and `f(n)` is a call to it. Only the
// parameters whose errors can reach a try change, with all the callbacks they receive.
//
// A callback that is kept (a field, a list, a returned function) or that runs later is not
// followed: its errors stay refused where a try could catch them.
import type { ArrowExpr, LetDecl, Program } from "../ast.js";
import type { Ctx, ErrorFlow, ErrorSite, FnSig, ParamInfo } from "./context.js";
import { ERROR, ty, UNKNOWN, type Ty } from "./types.js";

const signatures = new WeakSet<FnSig>();
/** The arrow functions given to a parameter, with the signature of this parameter. */
const given = new WeakMap<object, FnSig>();

/** Gives a signature to each function-typed parameter of the program. */
export function nameCallbacks(program: Program, ctx: Ctx): void {
  const name = (sig: FnSig | undefined): void => {
    sig?.params.forEach(p => {
      if (p.calls || p.input || p.ty.name !== "Fn" || p.ty.asyncFn) return;
      p.calls = { params: [], ret: UNKNOWN };
      signatures.add(p.calls);
    });
    if (!sig || sig.returns || sig.async || sig.ret.name !== "Fn" || sig.ret.asyncFn || sig.ret.stored) return;
    sig.returns = { params: [], ret: UNKNOWN };
    signatures.add(sig.returns);
  };
  for (const s of program.body) {
    // The body of a generator runs later, between the turns of a loop.
    if (s.kind === "FnDecl" && !s.generator && !s.cAbi) name(ctx.fns.get(s.name));
    if (s.kind !== "ClassDecl" && s.kind !== "InterfaceDecl") continue;
    const info = ctx.types.get(s.name);
    if (s.kind === "ClassDecl") name(info?.ctor);
    for (const m of s.methods) name(info?.methods.get(m.name));
  }
}

/** A signature for the errors of a function value. */
export function nameCallback(): FnSig {
  const sig: FnSig = { params: [], ret: UNKNOWN };
  signatures.add(sig);
  return sig;
}

export const isCallback = (sig: FnSig | undefined): boolean => !!sig && signatures.has(sig);

/** The signature of a parameter called during the call: a boxed one is kept. The declaration of a variable has none. */
export const callbackOf = (p: ParamInfo | undefined): FnSig | undefined => p?.calls && p.ty.name === "Fn" && !p.ty.stored ? p.calls : undefined;

/** Remembers which parameter receives the arrow function. */
export function giveArrow(arrow: ArrowExpr, sig: FnSig | undefined): void {
  if (sig && !arrow.async) given.set(arrow, sig);
  else given.delete(arrow);
}

/**
 * P8-9h: `const parse = (text: string): int => ...;` owns the errors of its body, as a function does:
 *     →  let parse = |text: &str| -> Result<i32, crate::RustTsError> { ... };
 * A variable that may receive another function, and an async arrow function, stay refused.
 */
export function nameArrow(s: LetDecl): void {
  const arrow = s.init;
  if (arrow?.kind !== "ArrowExpr" || s.mutable || s.pattern || arrow.async || given.has(arrow)) return;
  const sig: FnSig = { params: [], ret: UNKNOWN };
  signatures.add(sig);
  given.set(arrow, sig);
}

/** `const read = above(3);`: the function that a call returned (returnedFunctions.ts). */
const held = new WeakMap<object, FnSig>();
export function holdFunction(decl: object, sig: FnSig | undefined): void {
  if (sig) held.set(decl, sig);
  else held.delete(decl);
}

/** The signature of the function that a variable holds: a callback parameter, an arrow function, or a returned one. */
export function heldFunction(decl: object | undefined): FnSig | undefined {
  if (decl && held.has(decl)) return held.get(decl);
  const d = decl as Partial<LetDecl> | undefined;
  return d?.kind !== "LetDecl" ? callbackOf(decl as ParamInfo | undefined) : d.init?.kind === "ArrowExpr" ? given.get(d.init) : undefined;
}

/** The function that a variable holds returns its errors. */
export const heldFails = (decl: object | undefined, flow: ErrorFlow): boolean => {
  const sig = heldFunction(decl);
  return !!sig && flow.results.has(sig);
};

/** `f?: (n: int) => int`: called during the call too, but its errors are refused. */
const optional = new WeakSet<object>();
export function giveOptional(value: object, p: ParamInfo | undefined): void {
  if (p?.input?.name === "Fn" && !p.input.stored && !p.input.asyncFn) optional.add(value);
  else optional.delete(value);
}
export const givenOptional = (value: object): boolean => optional.has(value);

/** list.push(n => ...), async or not (storedErrors.ts). */
export function keepArrow(arrow: ArrowExpr, sig: FnSig): void {
  given.set(arrow, sig);
}

export const givenTo = (arrow: object): FnSig | undefined => given.get(arrow);

/** An interface method and its class return functions with one Rust type. */
export function linkedReturns(spec: FnSig, impl: FnSig): { spec: FnSig; impl: FnSig }[] {
  return spec.returns && impl.returns && spec.returns !== impl.returns ? [{ spec: spec.returns, impl: impl.returns }] : [];
}

/** The parameters of an interface method and of its class: the callbacks of one reach the other. */
export function linkedCallbacks(spec: FnSig, impl: FnSig): { spec: FnSig; impl: FnSig }[] {
  return spec.params.flatMap((p, i) => {
    const q = impl.params[i];
    return p.calls && q?.calls && p.calls !== q.calls ? [{ spec: p.calls, impl: q.calls }] : [];
  });
}

/** The parameters whose callbacks are kept or run later: their errors do not leave the call. */
export function escapingCallbacks(sites: ErrorSite[], links: { spec: FnSig; impl: FnSig }[]): Set<FnSig> {
  const escaping = new Set<FnSig>();
  for (const s of sites)
    if (isCallback(s.callee) && (s.kind === "kept" || s.kind === "value" || (s.target === "callback" && !s.runsNow))) escaping.add(s.callee!);
  let size = -1;
  while (size !== escaping.size) {
    size = escaping.size;
    for (const { spec, impl } of links) if (escaping.has(impl)) escaping.add(spec);
    // function outer(f) { apply(f); }, and what a kept arrow function calls.
    for (const s of sites) if (isCallback(s.callee) && s.owner && escaping.has(s.owner)) escaping.add(s.callee!);
  }
  return escaping;
}

/** The callbacks of this parameter return `Result<T, RustTsError>`. */
export const callbackFails = (p: ParamInfo | undefined, flow: ErrorFlow): boolean => {
  const sig = callbackOf(p);
  return !!sig && flow.results.has(sig);
};

/** The Rust type of the parameter: `(n: int) => int` returns a Result when its errors go on. */
export const callbackTy = (t: Ty, p: ParamInfo, flow: ErrorFlow): Ty =>
  callbackFails(p, flow) ? { ...t, args: [...t.args.slice(0, -1), ty("Result", t.args.at(-1)!, ERROR)] } : t;
