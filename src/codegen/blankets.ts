import type { FnDecl, Program } from "../ast.js";
import { fail, rustName, type Ctx, type TypeInfo } from "./context.js";
import { renderType } from "./types.js";
import { declareParam } from "./stmt.js";

/** A single blanket impl applies to every type satisfying its source bound. */
export interface Blanket {
  /** The bounds of the implementation: `T extends Show & Named`. */
  sources: string[];
  target: string;
  pos: number;
  functions: FnDecl[];
}

/** The first argument becomes self. Group the functions of one impl by target. */
export function collectBlankets(program: Program, ctx: Ctx): void {
  const groups = new Map<string, Blanket>();
  for (const fn of program.body) {
    if (fn.kind !== "FnDecl" || !fn.blanket) continue;
    const target = fn.blanket;
    const trait = ctx.types.get(target);
    const param = fn.typeParams?.[0];
    const sources = param?.bounds ?? [];
    if (!param || !sources.length || fn.typeParams!.length !== 1 ||
        fn.async || fn.generator || fn.params.some(p => p.optional || p.defaultValue || p.rest))
      fail("@blanket expects a synchronous function with one bounded type parameter", fn.pos, "function print<T extends Show>(x: T): void");
    if (!trait?.isTrait || trait.typeParams || ctx.importedTypes.has(target) ||
        sources.some(source => !ctx.types.get(source)?.isTrait || ctx.types.get(source)!.typeParams))
      fail("@blanket requires a local target trait and non-generic traits", fn.pos);
    const sig = ctx.fns.get(fn.name)!;
    if (sig.params[0]?.ty.name !== param.name) fail("the first @blanket argument must have type " + param.name, fn.pos);
    const method = trait.methods.get(fn.name);
    if (!method) fail(target + " has no method " + fn.name, fn.pos);
    if (method.params.length !== sig.params.length - 1 || renderType(method.ret) !== renderType(sig.ret) ||
        method.params.some((p, i) => p.input || p.rest || renderType(p.ty) !== renderType(sig.params[i + 1]!.ty)))
      fail("signature incompatible with " + target + "." + fn.name, fn.pos);
    const group = groups.get(target) ?? { sources, target, pos: fn.pos, functions: [] as FnDecl[] };
    if ([...group.sources].sort().join() !== [...sources].sort().join()) fail("overlapping blanket implementations of " + target, fn.pos);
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
    if (receiver.mode === "owned") fail("a blanket method cannot consume its receiver", fn.pos);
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
  const type = rule.functions[0]!.typeParams![0]!.name;
  const lines = [`impl<${type}: ${rule.sources.join(" + ")}> ${rule.target} for ${type} {`];
  for (const fn of rule.functions) {
    const sig = ctx.fns.get(fn.name)!;
    if (ctx.inferredBounds.get(sig)?.get(fn.typeParams![0]!.name)?.size || ctx.errors.results.has(sig) || ctx.borrowedReturns.has(fn.name))
      fail("@blanket cannot require additional bounds, propagated errors or borrowed returns", fn.pos);
    const method = ctx.types.get(rule.target)!.methods.get(fn.name)!;
    const receiver = method.receiver === "mut" ? "&mut self" : "&self";
    const args = method.params.map((_, i) => "arg" + i);
    ctx.pushScope();
    const params = method.params.map((p, i) => declareParam(args[i]!, { ...p }, ctx));
    ctx.popScope();
    const ret = method.ret.name === "()" ? "" : " -> " + renderType(method.ret, ctx.uses);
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
    if (!rule.sources.every(source => info.traits.has(source))) continue;
    if (info.traits.has(rule.target)) {
      if (info.parameter) continue;
      fail(info.name + " already implements " + rule.target, rule.pos);
    }
    info.traits.add(rule.target);
    for (const [name, method] of ctx.types.get(rule.target)!.methods) {
      if (info.methods.has(name) || info.fields.has(name))
        fail("ambiguous blanket method " + info.name + "." + name, rule.pos);
      info.methods.set(name, method);
    }
  }
}
