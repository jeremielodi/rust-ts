// `this` given to an interface parameter by a default method of an abstract class.
//
//   abstract class Animal { intro(): string { return describe(this); } }
//     →  trait Animal { fn intro(&self) -> String { describe(self.as_animal()) }
//                       fn as_animal(&self) -> &dyn Animal; }
//        impl Animal for Dog { fn as_animal(&self) -> &dyn Animal { self } }
//
// In a trait, the size of Self is unknown: only the class can turn itself into a `&dyn Animal`.
// A trait that has an enum instead of a dynamic version (closedTraits.ts) asks for `Sized`.
import type { Expr } from "../ast.js";
import { rustName, snakeCase, type Ctx, type FnSig, type ParamInfo, type TypeInfo } from "./context.js";
import { isSharedInterface } from "./sharedInterfaces.js";
import { traitPath, type Ty } from "./types.js";

/** The calls of each abstract class that pass `this`, with the parameters that receive it. */
const passed = new WeakMap<TypeInfo, Map<object, ParamInfo[]>>();

/** Seen by the ownership pass, several times for one call: the last one has the final modes. */
export function noteSelfArgs(call: { args: Expr[] }, sig: FnSig | undefined, ctx: Ctx): void {
  const info = ctx.currentClass;
  if (!info?.isTrait || !sig) return;
  const params = call.args.flatMap((a, i) => a.kind === "ThisExpr" && sig.params[i]?.ty.trait ? [sig.params[i]] : []);
  if (!params.length) return;
  if (!passed.has(info)) passed.set(info, new Map());
  passed.get(info)!.set(call, params);
}

function viewName(info: TypeInfo, mutable: boolean): string {
  const name = "as_" + snakeCase(info.name) + (mutable ? "_mut" : "");
  return [...info.methods.keys()].some(m => rustName(m) === name) ? name + "_dyn" : name;
}

/** `describe(this)` → `describe(self.as_animal())`; undefined outside a trait. */
export function selfView(p: ParamInfo, ctx: Ctx): string | undefined {
  const info = ctx.currentClass;
  return info?.isTrait && p.ty.trait && !p.ty.closed ? `self.${viewName(info, p.mode === "mut")}()` : undefined;
}

/** The methods that give `&dyn Animal`: declared in the trait, written in each impl. */
export function selfViewMethods(info: TypeInfo, trait: Ty, body: boolean, uses: Set<string>): string[] {
  const params = [...passed.get(info)?.values() ?? []].flat().filter(p => !p.ty.closed);
  const path = traitPath({ ...trait, trait: true }, uses);
  return [false, true].filter(mutable => params.some(p => (p.mode === "mut") === mutable)).map(mutable => {
    const ref = mutable ? "&mut " : "&";
    return `fn ${viewName(info, mutable)}(${ref}self) -> ${ref}dyn ${path}${body ? " { self }" : ";"}`;
  });
}

/** `: Sized`, `: Send + Sync`: what the trait asks of its classes. */
export function supertraits(info: TypeInfo): string {
  const sized = [...passed.get(info)?.values() ?? []].flat().some(p => p.ty.closed);
  const bounds = [...(sized ? ["Sized"] : []), ...(isSharedInterface(info) ? ["Send", "Sync"] : [])];
  return bounds.length ? ": " + bounds.join(" + ") : "";
}
