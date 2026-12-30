// P8-5e: `impl Trait` in argument position, found without any syntax.
//
//   function show(s: Shape): void { ... }     fn show(s: &impl Shape)
//   show(new Circle(1)); show(square);        show(&Circle::new(1.0)); show(&square);
//
// The function is private, always called by name, and each call gives a class that is known:
// rustc writes one version per class, with direct calls. A value that is already a `Shape`
// (an element of a Shape[], a field) has no known class: the parameter stays `&dyn Shape`.
import type { CallExpr, Expr } from "../ast.js";
import type { Ctx, FnSig, ParamInfo } from "./context.js";
import { inferType } from "./expr.js";
import { isFunctionValue } from "./lentSlices.js";

interface Flow {
  sig: FnSig;
  /** A call gives a value whose class is unknown. */
  dynamic: boolean;
  /** The parameters `s: Shape` that callers pass on. */
  from: Set<ParamInfo>;
  /** The functions whose result is passed: `impl Shape` or not is decided later (exportedImpl.ts). */
  results: Set<FnSig>;
}
const flows = new WeakMap<ParamInfo, Flow>();

/** The arguments of a call by name, seen by the ownership pass; `paramOf` finds the parameter that an argument names. */
export function noteImplArgs(e: CallExpr, paramOf: (e: Expr) => ParamInfo | undefined, ctx: Ctx): void {
  const name = e.callee.kind === "Identifier" ? e.callee.name : undefined;
  // The declaration, not the signature of one call: `first<T>(s: Source<T>)`.
  const sig = name ? ctx.fns.get(name) : undefined;
  if (!sig || !name || ctx.importedFns.has(name) || ctx.lookup(name) || !ctx.privateFns.has(name)) return;
  sig.params.forEach((p, i) => {
    if (!p.ty.trait || p.ty.closed) return;
    let flow = flows.get(p);
    if (!flow) flows.set(p, flow = { sig, dynamic: false, from: new Set(), results: new Set() });
    const arg = e.args[i];
    const passed = arg && paramOf(arg);
    const maker = arg && importedMaker(arg, ctx);
    if (passed?.ty.trait) flow.from.add(passed);
    else if (maker) flow.results.add(maker);
    else if (!arg || !known(arg, ctx)) flow.dynamic = true;
  });
}

/** `show(unit())`, or `const u = unit(); show(u);`: the imported function that gives the value. */
function importedMaker(e: Expr, ctx: Ctx): FnSig | undefined {
  if (e.kind !== "CallExpr" && e.kind !== "Identifier") return undefined;
  const t = inferType(e, ctx);
  if (!t.trait) return undefined;
  for (const name of ctx.importedFns.keys()) if (ctx.fns.get(name)?.ret === t) return ctx.fns.get(name);
  return undefined;
}

/** The class of the value is known, and the value is lent as it is. */
function known(e: Expr, ctx: Ctx): boolean {
  // A ternary or `a ?? b` can mix two classes.
  if (e.kind === "ConditionalExpr" || e.kind === "BinaryExpr") return false;
  const t = inferType(e, ctx);
  const info = ctx.types.get(t.name);
  return !!t.impl || (!t.trait && !!info?.isClass && !info.nativeType && !info.parameter);
}

/** `s: &impl Shape` instead of `s: &dyn Shape`. Read once every function is analyzed. */
export function implArg(p: ParamInfo, seen = new Set<ParamInfo>()): boolean {
  if (seen.has(p)) return true;
  seen.add(p);
  const flow = flows.get(p);
  if (!flow || flow.dynamic || isFunctionValue(flow.sig) || p.input || p.rest || (p.mode !== "ref" && p.mode !== "mut")) return false;
  const { async, constant, ret } = flow.sig;
  return !async && !constant && !ret.generatorName && [...flow.from].every(q => implArg(q, seen)) && [...flow.results].every(r => !!r.ret.impl);
}
