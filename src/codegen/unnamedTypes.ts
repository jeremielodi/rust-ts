// The types of the values that a module receives without importing their type.
//
//   temp.ts    export function make(): Temp { ... }
//   main.ts    import { make } from "./temp";   let t = make(); t.bump();
//
// TypeScript knows the type of `t`. rust-ts gives it to the module too: its methods tell that `t` changes.
import type { Program } from "../ast.js";
import type { Ctx, FnSig, TypeInfo } from "./context.js";
import type { Ty } from "./types.js";

export interface Home { name: string; program: Program; ctx: Ctx }

/** What a module imports, and the module that declares a type of it (modules.ts). */
export interface Received {
  sigs: { sig: FnSig; from: Ctx }[];
  types: { info: TypeInfo; from: Ctx }[];
  homeOf: (name: string, info: TypeInfo) => Home | undefined;
  /** In an Express application, the data interfaces can be sent as JSON. */
  json?: (info: TypeInfo) => void;
}

/** The names that the program writes: there, a name that is not imported is another thing (a global such as Date). */
function written(program: Program): Set<string> {
  const found = new Set<string>();
  JSON.stringify(program, (key, value: unknown) => {
    if ((key === "name" || key === "className" || key === "local") && typeof value === "string") found.add(value);
    return value;
  });
  return found;
}

/** After the types of the module are declared, before its analyses. */
export function shareUnnamedTypes(program: Program, ctx: Ctx): void {
  const received = ctx.received;
  if (!received) return;
  let names: Set<string> | undefined;
  const seen = new Set<TypeInfo>();
  const share = (t: Ty, from: Ctx): void => {
    for (const a of t.args) share(a, from);
    const info = from.types.get(t.name);
    if (!info || seen.has(info)) return;
    seen.add(info);
    // The values of an interface of methods have their own rules (exportedImpl.ts, closedTraits.ts).
    if (info.isTrait) return;
    const home = received.homeOf(t.name, info);
    if (!home) return;
    if (ctx.types.get(t.name) !== info) {
      names ??= written(program);
      if (ctx.types.has(t.name) || ctx.fns.has(t.name) || names.has(t.name) || confused(info, home.ctx)) return;
      const decl = home.program.body.find(s => "name" in s && s.name === t.name && "exported" in s);
      if (decl && "exported" in decl) decl.exported = true;
      ctx.types.set(t.name, info);
      ctx.importedTypes.add(t.name);
      ctx.typeOnly.add(t.name);
      ctx.lazyUses.set(t.name, `use crate::${home.name}::${t.name};`);
      received.json?.(info);
    }
    members(info, home.ctx);
  };
  /** One of its members has a type whose name is another type in this module: rust-ts knows the types by their names. */
  const confused = (info: TypeInfo, from: Ctx): boolean => {
    const other = (t: Ty): boolean => (ctx.types.has(t.name) && ctx.types.get(t.name) !== from.types.get(t.name)) || t.args.some(other);
    return [...info.fields.values()].some(f => other(f.ty)) || [...info.methods.values()].some(m => other(m.ret) || m.params.some(p => other(p.ty)));
  };
  const members = (info: TypeInfo, from: Ctx): void => {
    for (const f of info.fields.values()) share(f.ty, from);
    for (const m of info.methods.values()) signature(m, from);
  };
  const signature = (sig: FnSig, from: Ctx): void => {
    share(sig.ret, from);
    for (const p of sig.params) share(p.ty, from);
  };
  for (const { info, from } of received.types) members(info, from);
  for (const { sig, from } of received.sigs) signature(sig, from);
}
