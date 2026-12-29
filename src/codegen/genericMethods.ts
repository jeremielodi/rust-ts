// Generic methods of interfaces: `interface Boxer { wrap<T>(value: T): T[]; }`.
//
// The implementations declare the same type parameters, under any name. The bounds that their
// bodies need (`T: Clone`) belong to the trait too, hence to every implementation and caller.
import type { Program, TypeNode, TypeParam } from "../ast.js";
import { fail, type Ctx, type MethodInfo } from "./context.js";
import { boundSet, renameParams } from "./generics.js";
import { refuseObjects } from "./lending.js";
import { linkUnsized } from "./unsizedParams.js";
import { ty } from "./types.js";

function text(node: TypeNode | undefined, names: Map<string, string>): string {
  if (!node) return "";
  if (node.kind === "TypeRef") return (names.get(node.name) ?? node.name) + `<${node.args.map(a => text(a, names))}>`;
  if (node.kind === "ArrayType") return text(node.elem, names) + "[]";
  if (node.kind === "TupleType") return `[${node.elems.map(e => text(e, names))}]`;
  if (node.kind === "FunctionType") return `(${node.args.map(a => text(a, names))})=>${text(node.result, names)}`;
  return JSON.stringify(node.value);
}

/** The method that the interface requires, with the type parameter names of the implementation. */
export function matchTypeParams(actual: MethodInfo, required: MethodInfo, label: string, pos: number): MethodInfo {
  const own = actual.typeParams ?? [], wanted = required.typeParams ?? [];
  if (own.length && !wanted.length) fail("a generic method cannot implement a non-generic interface method", pos);
  if (own.length !== wanted.length)
    fail(`${label} has ${wanted.length} type parameter(s), ${own.length} given`, pos, "declare the type parameters of the interface");
  if (!own.length) return required;
  const names = new Map(wanted.map((p, i) => [p.name, own[i]!.name]));
  const bounds = (p: TypeParam, map: Map<string, string>) =>
    (p.bounds ?? []).map((name, i) => p.boundTypes?.[i] ? text(p.boundTypes[i], map) : name).sort().join("&");
  wanted.forEach((p, i) => {
    if (bounds(p, names) !== bounds(own[i]!, new Map()) || !!p.kind !== !!own[i]!.kind)
      fail(`the type parameter ${own[i]!.name} must have the bounds of ${p.name} in ${label}`, own[i]!.pos);
  });
  return renameParams(required, new Map(wanted.map((p, i) => [p.name, { ...ty(own[i]!.name) }])));
}

/** What a body needs of T is required by the trait, and allowed in every implementation. */
export function linkTraitBounds(actual: MethodInfo, spec: MethodInfo, imported: boolean, label: string, pos: number, ctx: Ctx): void {
  spec.typeParams?.forEach((p, i) => {
    const own = actual.typeParams![i]!;
    linkUnsized(p, own);
    linkUnsized(own, p);
    const trait = boundSet(spec, p.name, ctx), impl = boundSet(actual, own.name, ctx);
    ctx.boundLinks.push({ source: impl, target: trait }, { source: trait, target: impl });
    if (!imported) return;
    // The module of the trait is already written.
    const known = new Set(trait);
    ctx.genericHeaders.push(() => {
      const extra = [...impl].filter(b => !known.has(b));
      if (extra.length) fail(`${label} needs ${own.name}: ${extra.join(" + ")}, which the interface of another module does not give`, pos,
        "declare the interface and this class in the same module, or move the value instead of copying it");
    });
  });
}

/** `Box<dyn Boxer>` does not exist when a method is generic: closedTraits.ts replaces it, unless the trait has type parameters. */
export function refuseGenericObjects(program: Program, ctx: Ctx): void {
  const why = (name: string): string | undefined => {
    const info = ctx.types.get(name);
    if (!info?.isTrait) return undefined;
    if (info.typeParams?.some(p => p.kind)) return "has a kind parameter";
    return info.closed ? undefined : info.undynamic;
  };
  if ([...ctx.types.keys()].some(why)) refuseObjects(program, ctx, why);
}
