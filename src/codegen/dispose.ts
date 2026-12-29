// P8-2: synchronous destructors and RAII. A class with [Symbol.dispose]() gets impl Drop,
// `using x = ...` keeps the resource in its block, and `drop(x)` releases an owned local now.
import type { CallExpr, ClassDecl, Expr, InterfaceDecl, LetDecl, MethodDecl } from "../ast.js";
import { fail, type Ctx, type VarInfo } from "./context.js";
import { inferType } from "./expr.js";
import type { Out } from "./stmt.js";
import { isCopy, renderType, type Ty } from "./types.js";

export const DISPOSE = "[Symbol.dispose]";

/** The type has a destructor: its values are not copied implicitly. */
export function isDisposable(t: Ty, ctx: Ctx): boolean {
  if (t.name.startsWith("std::net::")) return true;
  if (t.name === "std::fs::File" || t.name === "memmap2::Mmap") return true;
  return !!ctx.types.get(t.name)?.methods.has(DISPOSE);
}

/** A class or interface declaration with [Symbol.dispose](): no derived Clone. */
export function declaresDispose(s: ClassDecl | InterfaceDecl): boolean {
  return s.methods.some(m => m.name === DISPOSE);
}

/** An implicit copy of a value with a destructor is refused. */
export function refuseDisposableClone(t: Ty, pos: number, ctx: Ctx): void {
  if (isDisposable(t, ctx)) fail("cannot implicitly clone a disposable resource", pos);
}

/** A using binding stays in its block. */
export function refuseUsingMove(v: VarInfo | undefined, pos: number): void {
  if (v?.using) fail("a using binding cannot leave its scope by value", pos, "borrow it or use drop(name)");
}

/** Rust forbids moving a field out of a value whose destructor still needs it. */
export function ownsDestructor(owner: VarInfo | undefined, ctx: Ctx): boolean {
  return !!owner && isDisposable(owner.ty, ctx);
}

/** A struct that must be Clone cannot have a destructor. */
export function checkDisposableClone(name: string, required: Set<string> | undefined, pos: number, ctx: Ctx): void {
  if (ctx.types.get(name)?.methods.has(DISPOSE) && required?.has("Clone"))
    fail("cannot implicitly clone a disposable resource: " + name, pos);
}

/** `using x = new Resource()`: the initializer must be a class with [Symbol.dispose](). */
export function checkUsing(s: LetDecl, declared: Ty | undefined, ctx: Ctx): void {
  if (!s.using || !s.init) return;
  const resource = inferType(s.init, ctx);
  if (!isDisposable(resource, ctx)) fail("using requires a class with [Symbol.dispose]()", s.pos);
  if (declared && renderType(declared) !== renderType(resource))
    fail("using needs the concrete resource type", s.pos);
}

/** `drop(x);` → `std::mem::drop(x);`, for an owned local; undefined for other calls. */
export function emitDrop(e: CallExpr, ctx: Ctx): string | undefined {
  const c = e.callee;
  if (c.kind !== "Identifier" || c.name !== "drop" || !ctx.unbound("drop")) return undefined;
  const arg: Expr | undefined = e.args[0];
  if (ctx.discarded !== e || e.typeArgs || e.awaited || e.args.length !== 1 || arg?.kind !== "Identifier")
    fail("drop expects one local variable as a standalone statement", e.pos);
  const v = ctx.lookup(arg.name);
  if (!v || v.mode === "ref" || v.mode === "mut" || isCopy(v.ty))
    fail("drop requires an owned non-Copy value", arg.pos);
  if (ctx.reused.has(arg)) fail("cannot use a value after drop", arg.pos);
  return `std::mem::drop(${v.rustName})`;
}

/** impl Drop for a class with [Symbol.dispose](): its body runs when the value goes away. */
export function emitDropImpl(s: ClassDecl, generics: string, target: string, out: Out,
  emitMethod: (m: MethodDecl) => void): void {
  const dispose = s.methods.find(m => m.name === DISPOSE);
  if (!dispose) return;
  out.line();
  out.line(`impl${generics} std::ops::Drop for ${target} {`);
  out.indent();
  emitMethod(dispose);
  out.dedent();
  out.line("}");
}
