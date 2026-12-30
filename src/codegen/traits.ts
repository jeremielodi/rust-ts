import { keepsAlike } from "./storedFunctions.js";
import type { Program } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { isCopy, renderType, ty, type Ty } from "./types.js";
import { lentCallback } from "./closedTraits.js";
import { implementedType, methodSig } from "./generics.js";
import { unifyBlankets } from "./blankets.js";
import { refuseUnsizedCoercion } from "./unsizedParams.js";
import { linkTraitBounds, matchTypeParams } from "./genericMethods.js";

export function checkTraits(program: Program, ctx: Ctx): void {
  const local = new Set(program.body.flatMap(s => s.kind === "InterfaceDecl" && !s.exported &&
    !s.abstractBase && !s.typeParams?.length ? [s.name] : []));
  for (const s of program.body) {
    if (s.kind === "InterfaceDecl" && s.methods.length) {
      if (s.fields.length) fail("an interface cannot mix fields and methods", s.pos);
      for (const m of s.methods) {
        if (m.isStatic || m.isPrivate) fail("a trait requires public instance methods", m.pos);
        for (const p of ctx.types.get(s.name)!.methods.get(m.name)!.params) {
          if (s.typeParams?.some(t => t.name === p.ty.name) || m.typeParams?.some(t => t.name === p.ty.name)) p.mode = "owned";
          else if (!p.input && !isCopy(p.ty)) p.mode = "ref";
        }
      }
    }
    if (s.kind !== "ClassDecl") continue;
    const cls = ctx.types.get(s.name)!;
    const seen = new Map<string, string>();
    for (const { name } of s.implements) {
      const trait = ctx.types.get(name);
      if (!trait?.isTrait) fail(name + " is not a trait", s.pos, "use an interface of methods");
      for (const key of trait.methods.keys()) {
        let required = methodSig(cls.implementedTypes!.get(name)!, key, ctx)!;
        const previous = seen.get(key);
        if (previous) {
          const other = ctx.types.get(previous)!.methods.get(key)!;
          if (!local.has(previous) || !local.has(name) || s.typeParams?.length ||
              [required, other].some(m => m.typeParams?.length || m.async || m.hasDefault || m.lends))
            fail("ambiguous method in the traits: " + key, s.pos);
        }
        seen.set(key, name);
        const actual = cls.methods.get(key);
        const label = name + "." + key;
        if (!actual && required.hasDefault && s.base === name) {
          // Make inherited methods available to concrete calls as well as trait
          // objects. Only explicit overrides appear in the Rust impl.
          cls.methods.set(key, required);
          continue;
        }
        if (!actual) fail("missing method: " + label, s.pos);
        const pos = s.methods.find(m => m.name === key)!.pos;
        if (actual.receiver === "none" || cls.privateMembers.has(key))
          fail(label + " must be a public instance method", pos);
        required = matchTypeParams(actual, required, label, pos);
        linkTraitBounds(actual, trait.methods.get(key)!, ctx.importedTypes.has(name), label, pos, ctx);
        if (actual.params.length !== required.params.length ||
            actual.params.some((p, i) => {
              const q = required.params[i]!;
              return !!p.input !== !!q.input || renderType(p.input ?? p.ty) !== renderType(q.input ?? q.ty);
            }) ||
            renderType(actual.ret) !== renderType(required.ret))
          fail("signature incompatible with " + label, pos);
        // (item: T) => R: the callback of the class takes a `&i32` too, when T is int.
        trait.methods.get(key)!.params.forEach((p, i) => {
          const own = actual.params[i]!;
          if (p.ty.name !== "Fn") return;
          own.ty = lentCallback(own.ty, p.ty);
          if (own.ty.args.some(a => a.lentArg)) own.genericFn = p.ty;
        });
      }
    }
  }
}

// One dispatch slot needs the same Rust signature for every implementation.
// Propagate stronger requirements back into the ownership fixed point.
export function unifyTraits(ctx: Ctx): boolean {
  let changed = unifyBlankets(ctx);
  for (const cls of ctx.types.values()) {
    if (ctx.importedTypes.has(cls.name)) continue;
    for (const name of cls.traits) {
      for (const [key, spec] of ctx.types.get(name)!.methods) {
        const impl = cls.methods.get(key)!;
        if (spec.receiver !== impl.receiver) {
          spec.receiver = impl.receiver = "mut";
          changed = true;
        }
        spec.params.forEach((p, i) => {
          const q = impl.params[i]!;
          if (keepsAlike(p, q)) changed = true;
          if (p.mode === q.mode) return;
          p.mode = q.mode = p.mode === "mut" || q.mode === "mut" ? "mut" : "owned";
          changed = true;
        });
      }
    }
  }
  return changed;
}

export function checkImplementation(actual: Ty, trait: Ty, pos: number, ctx: Ctx): void {
  refuseUnsizedCoercion(actual, trait, pos, ctx);
  if (trait.args.length) {
    const impl = actual.name === trait.name ? actual : implementedType(actual, trait.name, ctx);
    if (!impl || renderType({ ...impl, trait: true, impl: false }) !== renderType(trait))
      fail(renderType(actual) + " does not implement " + renderType(ty(trait.name, ...trait.args)), pos);
    return;
  }
  if (actual.name !== trait.name && !ctx.types.get(actual.name)?.traits.has(trait.name))
    fail(actual.name + " does not implement " + trait.name, pos, "declare implements " + trait.name);
}
