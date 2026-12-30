// Bounds with type arguments: `S extends Source<int>` becomes `S: Source<Item = i32>`
// when Item is an associated type, and `R extends Repository<User>` stays positional.
import type { TypeParam } from "../ast.js";
import { CompileError } from "../diagnostics.js";
import { fail, type Ctx } from "./context.js";
import { checkOperator, isOperatorBound, operatorBound, operatorOf } from "./operatorBounds.js";
import { resolveBound } from "./projections.js";
import { implementedType, substitute } from "./generics.js";
import { isKnown, renderType, traitPath, type Ty } from "./types.js";

/** The Rust text of each bound, as last resolved by boundTypes. */
const rendered = new WeakMap<TypeParam, string[]>();
/** The resolved bounds, still known at the calls, after the declaration's parameters went out of scope. */
const resolvedBounds = new WeakMap<TypeParam, Map<string, Ty>>();

/**
 * Resolves the bounds of p that have type arguments. The other parameters of the
 * same list must already be registered: `S extends Source<T>` names T.
 */
export function boundTypes(p: TypeParam, ctx: Ctx): Map<string, Ty> | undefined {
  if (!p.boundTypes) return undefined;
  const result = new Map<string, Ty>();
  p.boundTypes.forEach((node, i) => {
    const name = p.bounds![i]!;
    if (node) result.set(name, isOperatorBound(name, ctx) ? operatorBound(p, name, node, ctx) : resolveBound(p, name, node, ctx));
  });
  resolvedBounds.set(p, result);
  rendered.set(p, p.bounds!.filter(name => !isOperatorBound(name, ctx)).map(name => {
    const t = result.get(name);
    return t ? traitPath(t, ctx.uses) : name;
  }));
  return result;
}

/** The bounds of a declaration, as Rust writes them. */
export function boundText(p: TypeParam): string[] {
  return rendered.get(p) ?? p.bounds ?? [];
}

/** The type arguments of a bound come from the implementation of the argument: first(counter) gives T = int. */
export function inferFromBounds(params: TypeParam[], bindings: Map<string, Ty>, ctx: Ctx,
  match: (pattern: Ty, actual: Ty) => void): void {
  for (const p of params) {
    const actual = bindings.get(p.name);
    const bounds = resolvedBounds.get(p);
    if (!actual || !isKnown(actual) || !bounds) continue;
    for (const [name, bound] of bounds) {
      const implemented = implementedType(actual, name, ctx);
      if (implemented) match(bound, implemented);
    }
  }
}

/** Each argument must implement every bound with the same type arguments. */
export function checkBoundArgs(params: TypeParam[], bindings: Map<string, Ty>, ctx: Ctx, pos: number): void {
  for (const p of params) {
    const actual = bindings.get(p.name)!;
    for (const [name, bound] of resolvedBounds.get(p) ?? []) {
      const required = substitute(bound, bindings);
      const implemented = implementedType(actual, name, ctx);
      if (!implemented) fail(renderType(actual) + " does not implement " + name, pos);
      const want = written(required), have = written(implemented);
      checkOperator(actual, name, ctx, pos);
      if (want !== have) fail(`${renderType(actual)} implements ${have}, not ${want}`, pos);
    }
  }
}

/** A bound as the source writes it, with positional arguments. */
function written(t: Ty): string {
  return t.args.length ? t.name + "<" + t.args.map(a => renderType(a)).join(", ") + ">" : t.name;
}

type Declared = ReadonlyMap<string, { typeParams?: TypeParam[]; implementedTypes?: ReadonlyMap<string, Ty> }>;

/** In a written type such as Pump<Repeat<string>>, each argument must fit the bounds of its parameter. */
export function checkTypeBounds(params: TypeParam[] | undefined, args: Ty[], positions: number[], types: Declared): void {
  if (!params?.some(p => resolvedBounds.has(p))) return;
  const bindings = new Map(params.map((p, i) => [p.name, args[i]!]));
  params.forEach((p, i) => {
    const actual = args[i]!;
    for (const [name, bound] of resolvedBounds.get(p) ?? []) {
      const own = types.get(actual.name);
      const declared = own?.implementedTypes?.get(name) ?? operatorOf(own, name);
      if (!declared) continue; // a missing trait is reported by the caller
      const implemented = substitute(declared, new Map((own!.typeParams ?? []).map((q, j) => [q.name, actual.args[j]!])));
      // Source<unknown> accepts any associated type.
      const required = substitute(bound, bindings);
      const want = written({ ...required, args: required.args.map((a, j) => bound.open?.has(j) ? implemented.args[j]! : a) }), have = written(implemented);
      if (want !== have) throw new CompileError(`${renderType(actual)} implements ${have}, not ${want}`, positions[i]!);
    }
  });
}
