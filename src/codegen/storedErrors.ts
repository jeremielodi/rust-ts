// P8-9j: the errors of the functions kept in a field, a list or a Map reach a try/catch.
//
//   class Button { onClick: (x: int) => int; }
//   try { button.onClick(3); } catch { ... }
//     →  on_click: Box<dyn Fn(i32) -> Result<i32, crate::RustTsError>>
//
// Which function a list holds is only known when the program runs. But two boxed functions of the
// same shape have the same Rust type, wherever they are kept: the analysis follows each shape
// through the whole program, as one function that owns the errors of all those stored under it.
// When one of them can reach a try, every boxed function of this shape returns a Result.
//
// A generic class may keep `(x: T) => T`, which is `(x: int) => int` for its user: the shapes
// of such a program are told apart by their number of parameters only.
//
// types.ts imports this module: it must not import one that needs types.ts when it loads.
import type { Expr } from "../ast.js";
import type { Ctx, ErrorFlow, ErrorSite, FnSig } from "./context.js";
import type { Ty } from "./types.js";

/** One signature for each shape, and the type that it stands for. */
const shapes = new Map<string, FnSig>();
const shapeTypes = new WeakMap<FnSig, Ty>();
/** The arrow functions written where they are stored, as the owners of their errors. */
const own = new WeakMap<object, FnSig>();
const storedSigs = new WeakSet<FnSig>();
/** The shape that a function has in the Rust program: known when it is written. */
const written = new WeakMap<FnSig, FnSig>();
/** The program being written. */
let current: ErrorFlow | undefined;
let futuresSend = false, functionsSend = false;

/** `async`: the box gives a future, whose type is another one. */
const shapeName = (t: Ty): string => (t.asyncFn ? "async " : "") + (t.args.length ? `${t.name}<${t.args.map(shapeName).join()}>` : t.name);
const sameKind = (a: Ty, b: Ty): boolean => !a.asyncFn === !b.asyncFn && a.args.length === b.args.length;

/** The function that stands for all the stored functions of this type. */
export function shapeOf(t: Ty | undefined): FnSig | undefined {
  if (t?.name !== "Fn") return undefined;
  const name = shapeName(t);
  let sig = shapes.get(name);
  if (!sig) {
    const unknown: Ty = { name: "_", args: [] };
    shapes.set(name, sig = { params: [], ret: unknown });
    shapeTypes.set(sig, t);
  }
  return sig;
}

/** The same, for a value whose type is known to be boxed. */
export const boxedShape = (t: Ty | undefined): FnSig | undefined => t?.stored ? shapeOf(t) : undefined;

export const isShape = (sig: FnSig): boolean => shapeTypes.has(sig);
export const isStoredArrow = (sig: FnSig | undefined): boolean => !!sig && storedSigs.has(sig);

/** `list.push(n => check(n))`: the signature of the arrow function. */
export function storedArrowSig(arrow: object): FnSig {
  let sig = own.get(arrow);
  if (!sig) {
    own.set(arrow, sig = { params: [], ret: { name: "_", args: [] } });
    storedSigs.add(sig);
  }
  return sig;
}

/** Before a program is written: its stored types depend on its errors. */
export function writeStored(flow: ErrorFlow | undefined, sends = false, functions = false): void {
  current = flow;
  futuresSend = sends;
  functionsSend = functions;
}
/** The boxed async functions and their futures move between threads: `+ Send`. */
export const storedSends = (): boolean => futuresSend;
/** The other boxed functions: `+ Send + Sync` (sentFunctions.ts). */
export const functionsSends = (): boolean => functionsSend;

/** The boxed functions of this type return `Result<T, RustTsError>`, or a future of it. */
export function storedFails(t: Ty): boolean {
  if (!current?.results.size || t.name !== "Fn") return false;
  const known = shapes.get(shapeName(t));
  if (known && current.results.has(known)) return true;
  if (!current.genericShapes) return false;
  for (const sig of current.results) {
    const shape = shapeTypes.get(sig);
    if (shape && sameKind(shape, t)) return true;
  }
  return false;
}

/** The arrow function is written as a value of this type. */
export function writeAs(sig: FnSig | undefined, t: Ty): void {
  const shape = shapeOf(t);
  if (sig && shape) written.set(sig, shape);
}
/** The arrow function gives its errors to its caller; undefined when it is not written under a shape. */
export function writtenFails(sig: FnSig): boolean | undefined {
  const shape = written.get(sig);
  return shape && storedFails(shapeTypes.get(shape)!);
}

/** Can a function of type `value` be stored under this shape? The unknown parts agree with everything. */
function fits(value: Ty | undefined, shape: Ty, params: number): boolean {
  if (params > shape.args.length - 1) return false;
  if (!value) return true;
  const same = (a: Ty, b: Ty): boolean => a.name === "_" || shapeName(a) === shapeName(b);
  const ret = shape.args.at(-1)!;
  return value.args.slice(0, -1).every((a, i) => same(a, shape.args[i]!)) && (ret.name === "()" || same(value.args.at(-1)!, ret));
}

/** Every boxed function type that the declarations of a module write. */
export function declaredShapes(ctx: Ctx): { shapes: Set<FnSig>; generic: boolean } {
  const found = new Set<FnSig>();
  const names = new Set<string>();
  const signatures = [...ctx.fns.values()];
  for (const info of ctx.types.values()) {
    for (const p of info.typeParams ?? []) names.add(p.name);
    if (info.ctor) signatures.push(info.ctor);
    signatures.push(...info.methods.values());
  }
  for (const sig of signatures) for (const p of sig.typeParams ?? []) names.add(p.name);
  const look = (t: Ty | undefined): void => {
    if (!t) return;
    const shape = boxedShape(t);
    if (shape) found.add(shape);
    t.args.forEach(look);
  };
  for (const info of ctx.types.values()) for (const f of info.fields.values()) look(f.ty);
  for (const sig of signatures) {
    for (const p of sig.params) { look(p.ty); look(p.input); }
    look(sig.ret);
  }
  for (const s of ctx.errors.sites) if (s.callee && isShape(s.callee)) found.add(s.callee);
  const open = (t: Ty): boolean => (names.has(t.name) && !ctx.types.get(t.name)?.fields.size) || t.args.some(open);
  return { shapes: found, generic: [...found].some(sig => open(shapeTypes.get(sig)!)) };
}

export interface StoredFlow {
  /** The names of functions given to a shape, as calls that the shape makes. */
  sites: ErrorSite[];
  links: { spec: FnSig; impl: FnSig }[];
  generic: boolean;
}

/** Which functions are stored under each shape. */
export function followStored(ctxs: Ctx[]): StoredFlow {
  const all = new Set<FnSig>();
  let generic = false;
  for (const ctx of ctxs) {
    const declared = declaredShapes(ctx);
    generic ||= declared.generic;
    for (const sig of declared.shapes) all.add(sig);
    for (const s of ctx.errors.stored) if (s.wanted) all.add(shapeOf(s.wanted)!);
  }
  const flow: StoredFlow = { sites: [], links: [], generic };
  for (const ctx of ctxs) for (const s of ctx.errors.stored) {
    const targets = s.wanted ? [shapeOf(s.wanted)!] : [...all].filter(sig => !!shapeTypes.get(sig)!.asyncFn === !!s.async && fits(s.value, shapeTypes.get(sig)!, s.params));
    for (const to of targets) {
      if (s.arrow) flow.links.push({ spec: to, impl: s.sig });
      else flow.sites.push({ node: {}, kind: "given", callee: s.sig, owner: to, target: "fn", lexicalTry: false, pos: s.pos });
    }
  }
  if (generic) for (const a of all) for (const b of all)
    if (a !== b && sameKind(shapeTypes.get(a)!, shapeTypes.get(b)!)) flow.links.push({ spec: a, impl: b });
  return flow;
}

/** `{ name: "a", run: n => check(n) }` where a record is expected: the type of each function inside. */
export function expectFunctions(e: Expr, t: Ty | undefined, field: (t: Ty, name: string) => Ty, found: (e: Expr, t: Ty) => void): void {
  if (!t) return;
  const next = (x: Expr, to: Ty | undefined): void => expectFunctions(x, to, field, found);
  if (t.name === "Option" && t.args[0]) return next(e, t.args[0]);
  if (t.name === "Fn") {
    if (e.kind === "ConditionalExpr") {
      next(e.then, t);
      next(e.else, t);
    } else found(e, t);
  } else if (e.kind === "ArrayExpr" && t.name === "Vec") e.items.forEach(item => next(item.value, t.args[0]));
  else if (e.kind === "ArrayExpr" && t.name === "Tuple") e.items.forEach((item, i) => next(item.value, t.args[i]));
  else if (e.kind === "ObjectExpr") for (const f of e.fields) next(f.value, field(t, f.name));
  else if (e.kind === "NewExpr" && t.name === "HashMap" && e.args[0]?.kind === "ArrayExpr")
    for (const item of e.args[0].items) next(item.value, { name: "Tuple", args: t.args });
}
