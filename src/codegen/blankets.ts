import type { FnDecl, Program } from "../ast.js";
import { fail, rustName, type Ctx, type TypeInfo } from "./context.js";
import { genericList, linkBounds, methodSig } from "./generics.js";
import { declaresOperator, isOperatorBound, operatorOf } from "./operatorBounds.js";
import { projectionClauses } from "./projections.js";
import { isString, renderType, ty, type Ty } from "./types.js";
import { declareParam } from "./stmt.js";

/** A single blanket impl applies to every type satisfying its source bound. */
export interface Blanket {
  /** The bounds of the implementation: `T extends Show & Named`. */
  sources: string[];
  target: string;
  pos: number;
  functions: FnDecl[];
  /** `T extends Show & Add<T, T>`: the operators that the type must have too. */
  operators: string[];
  /** `function twice<T, S extends Source<T>>(s: S): T[]` for `Doubled<T>`: the parameter S. */
  receiver: string;
}

/** The parameters of the function that are those of the target interface: `T` of `Doubled<T>`. */
const targetArgs = (fn: FnDecl, receiver: string): Ty[] => fn.typeParams!.filter(p => p.name !== receiver).map(p => ty(p.name));
const isGeneric = (rule: Blanket): boolean => rule.functions[0]!.typeParams!.length > 1;
const receiverOf = (fn: FnDecl): string | undefined => fn.params[0]?.type?.kind === "TypeRef" ? fn.params[0].type.name : undefined;

/** The first argument becomes self. Group the functions of one impl by target. */
export function collectBlankets(program: Program, ctx: Ctx): void {
  const groups = new Map<string, Blanket>();
  for (const fn of program.body) {
    if (fn.kind !== "FnDecl" || !fn.blanket) continue;
    const target = fn.blanket;
    const trait = ctx.types.get(target);
    const param = fn.typeParams?.length === 1 ? fn.typeParams[0] : fn.typeParams?.find(p => p.name === receiverOf(fn));
    const operators = (param?.bounds ?? []).filter(b => isOperatorBound(b, ctx));
    const sources = (param?.bounds ?? []).filter(b => !operators.includes(b));
    const generic = (fn.typeParams?.length ?? 0) > 1;
    if (!param || !(sources.length || operators.length) || fn.typeParams!.some(p => p.const || p.associated || p.kind || (p !== param && p.bounds?.length)) ||
        fn.async || fn.generator || fn.params.some(p => p.optional || p.defaultValue || p.rest))
      fail("@blanket expects a synchronous function with one bounded type parameter", fn.pos, "function print<T extends Show>(x: T): void");
    if (!trait?.isTrait || (trait.typeParams && !generic) || ctx.importedTypes.has(target) ||
        sources.some(source => !ctx.types.get(source)?.isTrait || (ctx.types.get(source)!.typeParams && !generic)))
      fail("@blanket requires a local target trait and non-generic traits", fn.pos);
    if (generic && (trait.typeParams?.length !== fn.typeParams!.length - 1 || trait.typeParams.some(p => p.associated || p.const || p.kind)))
      fail(`the type parameters of @blanket ${target} are those of ${target}, and ${param.name}`, fn.pos, `interface ${target}<T> { ... } and function ${fn.name}<T, S extends Source<T>>(s: S)`);
    const sig = ctx.fns.get(fn.name)!;
    if (sig.params[0]?.ty.name !== param.name) fail("the first @blanket argument must have type " + param.name, fn.pos);
    const method = generic ? methodSig(ty(target, ...targetArgs(fn, param.name)), fn.name, ctx) : trait.methods.get(fn.name);
    if (!method) fail(target + " has no method " + fn.name, fn.pos);
    if (method.params.length !== sig.params.length - 1 || renderType(method.ret) !== renderType(sig.ret) ||
        method.params.some((p, i) => p.input || p.rest || renderType(p.ty) !== renderType(sig.params[i + 1]!.ty)))
      fail("signature incompatible with " + target + "." + fn.name, fn.pos);
    const group = groups.get(target) ?? { sources, target, pos: fn.pos, functions: [] as FnDecl[], operators, receiver: param.name };
    if ([...group.sources, ...group.operators].sort().join() !== [...sources, ...operators].sort().join()) fail("overlapping blanket implementations of " + target, fn.pos);
    group.functions.push(fn);
    groups.set(target, group);
  }
  ctx.blankets.push(...orderBlankets([...groups.values()]));
  for (const rule of ctx.blankets) {
    for (const [name, method] of ctx.types.get(rule.target)!.methods) {
      if (!method.hasDefault && !rule.functions.some(f => f.name === name))
        fail("missing blanket method: " + rule.target + "." + name, rule.pos);
    }
  }
  for (const info of ctx.types.values()) {
    if (info.isClass && !ctx.importedTypes.has(info.name)) applyBlankets(info, ctx);
  }
}

/** Propagate the helper's borrowing requirements to every dispatch site. */
export function unifyBlankets(ctx: Ctx): boolean {
  let changed = false;
  for (const rule of ctx.blankets) for (const fn of rule.functions) {
    const sig = ctx.fns.get(fn.name)!;
    const method = ctx.types.get(rule.target)!.methods.get(fn.name)!;
    const receiver = sig.params[0]!;
    // `&self` in the trait: a value that the body keeps is copied.
    if (receiver.mode === "owned") {
      receiver.mode = "ref";
      receiver.fixed = true;
      changed = true;
    }
    if (receiver.mode !== method.receiver) {
      receiver.mode = method.receiver = "mut";
      changed = true;
    }
    method.params.forEach((p, i) => {
      const arg = sig.params[i + 1]!;
      if (arg.mode === p.mode) return;
      p.mode = arg.mode = p.mode === "mut" || arg.mode === "mut" ? "mut" : "owned";
      changed = true;
    });
  }
  return changed;
}

export function emitBlanket(rule: Blanket, ctx: Ctx): string[] {
  const [first] = rule.functions, params = first!.typeParams!;
  // The bounds that the bodies need are those of the implementation: `T: Show + Clone`.
  const bounds = new Map<string, Set<string>>();
  for (const fn of rule.functions) ctx.inferredBounds.get(ctx.fns.get(fn.name)!)?.forEach((set, name) => {
    const own = params[fn.typeParams!.findIndex(p => p.name === name)]?.name ?? name;
    bounds.set(own, new Set([...bounds.get(own) ?? [], ...set]));
  });
  const target = isGeneric(rule) ? renderType(ty(rule.target, ...targetArgs(first!, rule.receiver))) : rule.target;
  const lines = [`impl${genericList(params, true, bounds)} ${target} for ${rule.receiver}${projectionClauses(params, bounds)} {`];
  for (const fn of rule.functions) {
    const sig = ctx.fns.get(fn.name)!;
    const borrow = ctx.borrowedReturns.get(fn.name);
    if (ctx.errors.results.has(sig) || (borrow && !(borrow.kind === "field" && borrow.param === 0 && borrow.value.kind === "CallExpr")))
      fail("@blanket cannot require propagated errors or borrowed returns", fn.pos);
    const method = ctx.types.get(rule.target)!.methods.get(fn.name)!;
    const receiver = method.receiver === "mut" ? "&mut self" : "&self";
    const args = method.params.map((_, i) => "arg" + i);
    ctx.pushScope();
    const params = method.params.map((p, i) => declareParam(args[i]!, { ...p, ty: sig.params[i + 1]!.ty }, ctx));
    ctx.popScope();
    const ret = borrow ? " -> &" + (isString(sig.ret) ? "str" : renderType(sig.ret, ctx.uses))
      : sig.ret.name === "()" ? "" : " -> " + renderType(sig.ret, ctx.uses);
    const name = rustName(fn.name);
    lines.push(`    fn ${name}(${[receiver, ...params].join(", ")})${ret} {`,
      `        ${name}(${["self", ...args].join(", ")})`, "    }");
  }
  return [...lines, "}"];
}

/** Process prerequisites first, independent of the order of the declarations. */
export function orderBlankets<T extends Blanket>(rules: T[]): T[] {
  const byTarget = new Map<string, T>();
  for (const rule of rules) {
    if (byTarget.has(rule.target)) fail("overlapping blanket implementations of " + rule.target, rule.pos);
    byTarget.set(rule.target, rule);
  }
  const ordered: T[] = [];
  const visiting = new Set<T>();
  const done = new Set<T>();
  function visit(rule: T): void {
    if (done.has(rule)) return;
    if (visiting.has(rule)) fail("cyclic blanket implementation of " + rule.target, rule.pos);
    visiting.add(rule);
    for (const source of rule.sources) {
      const prerequisite = byTarget.get(source);
      if (prerequisite) visit(prerequisite);
    }
    visiting.delete(rule);
    done.add(rule);
    ordered.push(rule);
  }
  rules.forEach(visit);
  return ordered;
}

/** Include derived bounds in method lookup without adding explicit impls. */
export function applyBlankets(info: TypeInfo, ctx: Ctx): void {
  for (const rule of ctx.blankets) {
    // The methods of a generic target are reached through the function: `twice(value)`.
    if (isGeneric(rule) || !rule.sources.every(source => info.traits.has(source))) continue;
    if (!rule.operators.every(op => operatorOf(info, op) || declaresOperator(info, op) || info.parameter?.bounds?.includes(op))) continue;
    if (info.traits.has(rule.target)) {
      if (info.parameter) continue;
      fail(info.name + " already implements " + rule.target, rule.pos);
    }
    info.traits.add(rule.target);
    if (info.isClass) for (const fn of rule.functions) linkBounds(ctx.fns.get(fn.name)!, fn.typeParams, [ty(info.name)], ctx);
    for (const [name, method] of ctx.types.get(rule.target)!.methods) {
      if (info.methods.has(name) || info.fields.has(name))
        fail("ambiguous blanket method " + info.name + "." + name, rule.pos);
      info.methods.set(name, method);
    }
  }
}

/** `<A as Print>::print`, `<A as Doubled<i32>>::twice`. */
export function blanketPath(fn: FnDecl, args: Ty[], ctx: Ctx): string {
  const at = fn.typeParams!.length === 1 ? 0 : fn.typeParams!.findIndex(p => p.name === receiverOf(fn));
  const rest = args.filter((_, i) => i !== at);
  return `<${renderType(args[at]!, ctx.uses)} as ${renderType(ty(fn.blanket!, ...rest), ctx.uses)}>::${rustName(fn.name)}`;
}
