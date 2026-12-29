// P8-5d: projections, the associated type of a type parameter (`S::Item`).
//
//   function first<S extends Source<unknown>>(source: S): ReturnType<S["read"]>
//     →  fn first<S: Source>(source: &mut S) -> S::Item
//
// `unknown` leaves the associated type of the bound open. Its name, `S::Item`, is a type like
// any other in the signature and the body, where `as ReturnType<S["read"]>` tells it to
// TypeScript. A call gives it the type of the implementation: int for Counter. What the body
// needs of it becomes a where clause: `where S::Item: Clone`.
import type { TypeNode, TypeParam } from "../ast.js";
import { CompileError } from "../diagnostics.js";
import { fail, type Ctx, type TypeInfo } from "./context.js";
import { implementedType } from "./generics.js";
import { operatorClauses } from "./operatorBounds.js";
import { renderType, resolveType, type Ty } from "./types.js";

/** `unknown` in a bound. */
export const OPEN = "unknown";

/** The open associated types of each parameter: S::Item, the Item of Source. */
const opened = new WeakMap<TypeParam, { name: string; trait: string; index: number }[]>();

export const isProjection = (t: Ty) => t.name.includes("::") && !t.name.startsWith("crate::") && !t.args.length && /^[A-Za-z_$][\w$]*::[A-Za-z_$][\w$]*$/.test(t.name);

function placeholder(name: string, pos: number): TypeInfo {
  return { name, parameter: { name, pos }, isClass: false, isTrait: false, traits: new Set(), privateMembers: new Set(),
    fields: new Map(), methods: new Map(), ctor: undefined };
}

/** Resolves a bound such as `Source<unknown>`: its open arguments are named after the parameter. */
export function resolveBound(p: TypeParam, trait: string, node: TypeNode, ctx: Ctx): Ty {
  if (node.kind !== "TypeRef" || !node.args.some(a => a.kind === "TypeRef" && a.name === OPEN)) return resolveType(node, ctx.types);
  const formals = ctx.types.get(trait)?.typeParams ?? [];
  const open = new Set<number>();
  const args = node.args.map((a, index): TypeNode => {
    if (a.kind !== "TypeRef" || a.name !== OPEN) return a;
    const formal = formals[index];
    if (!formal?.associated || formal.kind || formal.lends)
      fail(`unknown stands for an associated type: ${formal?.name ?? "this parameter"} of ${trait} is not one`, a.pos,
        `declare it with /** @associatedType ${formal?.name ?? "Item"} */, or give the type`);
    const name = `${p.name}::${formal.name}`;
    ctx.types.set(name, placeholder(name, a.pos));
    const list = opened.get(p) ?? [];
    if (!list.some(o => o.name === name)) opened.set(p, [...list, { name, trait, index }]);
    open.add(index);
    return { kind: "TypeRef", name, args: [], pos: a.pos };
  });
  return { ...resolveType({ ...node, args }, ctx.types), open };
}

export function leaveProjections(p: TypeParam, ctx: Ctx): void {
  for (const o of opened.get(p) ?? []) ctx.types.delete(o.name);
}

/** The projections of a list of parameters, as parameters: S::Item. */
export function projectionParams(params: TypeParam[] | undefined): TypeParam[] {
  return (params ?? []).flatMap(p => (opened.get(p) ?? []).map(o => ({ name: o.name, pos: p.pos })));
}

/** S = Counter gives S::Item = int. */
export function bindProjections(params: TypeParam[] | undefined, bindings: Map<string, Ty>, ctx: Ctx): void {
  for (const p of params ?? []) for (const o of opened.get(p) ?? []) {
    const actual = bindings.get(p.name);
    const value = actual && implementedType(actual, o.trait, ctx)?.args[o.index];
    if (value) bindings.set(o.name, value);
  }
}

/** `ReturnType<S["read"]>`: what the method read of S gives. */
export function resolveReturnType(node: TypeNode & { kind: "TypeRef" }, types: ReadonlyMap<string, unknown>): Ty | undefined {
  if (!node.method) return undefined;
  const owner = node.args[0]!;
  const info = owner.kind === "TypeRef" ? types.get(owner.name) as TypeInfo | undefined : undefined;
  if (!info?.parameter)
    throw new CompileError("ReturnType reads a method of a type parameter", node.pos, 'ReturnType<S["read"]> with <S extends Source<unknown>>');
  const method = info.methods.get(node.method);
  if (!method) throw new CompileError(`${info.name} has no method ${node.method}`, node.pos, "name a method of its bounds");
  return method.ret;
}

/** A struct whose fields name S::Item needs the bound of S. */
export function namesProjection(t: Ty): boolean {
  return isProjection(t) || t.args.some(namesProjection);
}

/** ` where S::Item: Clone`, for a function. */
export function projectionClauses(params: TypeParam[] | undefined, bounds: Map<string, Set<string>> | undefined): string {
  const clauses = projectionParams(params).flatMap(p => bounds?.get(p.name)?.size ? [`${p.name}: ${[...bounds.get(p.name)!].join(" + ")}`] : []);
  clauses.push(...operatorClauses(params));
  return clauses.length ? " where " + clauses.join(", ") : "";
}

/** `s.read() as ReturnType<S["read"]>`: the same type in Rust. */
export const sameProjection = (from: Ty, to: Ty) => namesProjection(to) && renderType(from) === renderType(to);

