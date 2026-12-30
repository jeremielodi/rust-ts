// P8-5f follow-up: a FixedArray lent to a function that reads a T[].
//
//   function total(xs: int[]): int { ... }     fn total(xs: &[i32]) -> i32
//   total(row)   with row: FixedArray<int, 3>  total(&row), instead of total(&row.to_vec())
//
// Only a private function that receives a FixedArray changes its signature, and only when it is
// always called by name: a function given as a value keeps `&Vec<T>`.
import type { Expr } from "../ast.js";
import type { Ctx, FnSig, ParamInfo } from "./context.js";
import { widens } from "./constGenerics.js";
import { inferType } from "./expr.js";
import { renderType } from "./types.js";

const wanted = new WeakSet<ParamInfo>();
const values = new WeakSet<FnSig>();
const owners = new WeakMap<ParamInfo, FnSig>();

/** The function is used as a value: its type is part of another signature. */
export function usedAsValue(sig: FnSig | undefined): void {
  if (sig) values.add(sig);
}

/** A function that is given as a value keeps its signature. */
export const isFunctionValue = (sig: FnSig): boolean => values.has(sig);

/** The arguments of a call by name, seen by the ownership pass. */
export function lendSlices(args: Expr[], sig: FnSig | undefined, name: string, ctx: Ctx): void {
  if (!sig || ctx.importedFns.has(name) || ctx.lookup(name) || !ctx.privateFns.has(name)) return;
  args.forEach((a, i) => {
    const p = sig.params[i];
    if (!p || p.input || p.rest || !widens(inferType(a, ctx), p.ty)) return;
    wanted.add(p);
    owners.set(p, sig);
  });
}

/** `xs: &[T]` instead of `xs: &Vec<T>`. */
export function lentSlice(p: ParamInfo): boolean {
  return p.mode === "ref" && wanted.has(p) && !values.has(owners.get(p)!);
}

export const sliceParam = (name: string, p: ParamInfo, ctx: Ctx): string => `${name}: &[${renderType(p.ty.args[0]!, ctx.uses)}]`;
