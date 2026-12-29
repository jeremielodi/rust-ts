// A value of an interface given to a type parameter bounded by it.
//
//   function area<S extends Shape>(s: S): double { return s.area(); }
//   for (const s of shapes) console.log(area(s));   →   fn area<S: Shape + ?Sized>(s: &S) -> f64
//
// `s` is a `&dyn Shape`: `?Sized` lets S be `dyn Shape` itself, without a copy nor a second
// box. S must only be borrowed; the functions that receive the same value get `?Sized` too.
import type { TypeParam } from "../ast.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { isBoxed, type Ty } from "./types.js";

const unsized = new WeakSet<TypeParam>();
/** The parameters that receive the values of a parameter, or that name it in an implementation. */
const receivers = new WeakMap<TypeParam, Set<TypeParam>>();

function mark(p: TypeParam): void {
  if (unsized.has(p)) return;
  unsized.add(p);
  receivers.get(p)?.forEach(mark);
}

/** What `from` accepts, `to` must accept. */
export function linkUnsized(from: TypeParam, to: TypeParam): void {
  if (from === to) return;
  let set = receivers.get(from);
  if (!set) receivers.set(from, set = new Set());
  set.add(to);
  if (unsized.has(from)) mark(to);
}

const uses = (t: Ty, name: string): boolean => t.name === name || t.args.some(a => uses(a, name));

/** Every parameter of type S is a borrow of S, and S appears nowhere else. */
function onlyBorrowed(sig: FnSig, name: string): boolean {
  return !uses(sig.ret, name) && sig.params.some(p => p.ty.name === name) &&
    sig.params.every(p => p.ty.name === name ? !p.input && (p.mode === "ref" || p.mode === "mut") : !uses(p.ty, name));
}

/**
 * The argument of a type parameter: true when the parameter becomes `dyn Shape`. The sizes
 * are found while the ownership is analyzed, before the code of any module is written.
 */
export function takesUnsized(p: TypeParam, actual: Ty, sig: FnSig, ctx: Ctx): boolean {
  const from = ctx.types.get(actual.name)?.parameter;
  if (from) linkUnsized(from, p);
  if (!isBoxed(actual) || !onlyBorrowed(sig, p.name)) return false;
  mark(p);
  return true;
}

/** `?Sized`, for the header of the declaration. */
export function sizeBound(p: TypeParam, bounds: Iterable<string>): string[] {
  if (!unsized.has(p)) return [];
  if ([...bounds].some(b => b === "Clone" || b === "Copy"))
    fail(`${p.name} receives the value of an interface, which cannot be copied`, p.pos, "use the value in place, without storing or returning it");
  return ["?Sized"];
}

/** A `S extends Shape` given where a `Shape` is expected: `&S` becomes `&dyn Shape` only when the size of S is known. */
export function refuseUnsizedCoercion(actual: Ty, trait: Ty, pos: number, ctx: Ctx): void {
  const p = ctx.types.get(actual.name)?.parameter;
  if (p && unsized.has(p))
    fail(`${p.name} receives values of type ${trait.name}: it cannot be converted to ${trait.name} again`, pos,
      `declare the parameter with the interface: s: ${trait.name}`);
}

/** Why a value cannot be printed: it is, or it holds, any class of an interface. */
export function heldInterface(t: Ty, ctx: Ctx, seen = new Set<string>()): string | undefined {
  if (t.trait || t.impl) return t.name;
  for (const a of t.args) {
    const held = heldInterface(a, ctx, seen);
    if (held) return held;
  }
  if (seen.has(t.name)) return undefined;
  seen.add(t.name);
  for (const f of ctx.types.get(t.name)?.fields.values() ?? []) {
    const held = heldInterface(f.ty, ctx, seen);
    if (held) return held;
  }
  return undefined;
}
