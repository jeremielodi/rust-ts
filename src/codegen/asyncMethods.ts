// Async methods of classes: the models and services of a Node.js backend, whose methods
// await queries and each other.
//
//   class BookStore {
//     async titles(): Promise<string[]> { const books = await this.all(); ... }
//   }
//     → impl BookStore {
//           async fn titles(&self) -> Vec<String> { let books = self.all().await; ... }
//       }
//
// The method takes its receiver as the other methods do (&self, &mut self or none for a
// static method), and its calls are awaited: `await store.titles()` → `store.titles().await`.
// The handlers of Express routes keep their own lowering (expressRouter.ts). An async
// method cannot implement a method of an interface yet: Rust traits with async methods
// cannot be used as `dyn` values.

import type { CallExpr, Expr, MethodDecl } from "../ast.js";
import { fail, type Ctx, type MethodInfo, type TypeInfo } from "./context.js";

/** The async flag of a method's signature, checked against the interfaces of its class. */
export function methodAsync(m: MethodDecl, cls: object, ctx: Ctx): { async?: true } {
  if (!m.async) return {};
  for (const { name } of "implements" in cls ? cls.implements as { name: string }[] : []) {
    const trait = ctx.types.get(name);
    if (trait?.methods.has(m.name))
      fail(`the async method \`${m.name}\` implements a method of \`${name}\`: this is not supported yet`, m.pos,
        "declare it outside the interface, or remove async");
  }
  return { async: true };
}

/** `async` before `fn` in the method's header. */
export function asyncPrefix(mi: MethodInfo): string {
  return mi.async ? "async " : "";
}

/** The body of an async method can await: ctx.inAsync while it is emitted. */
export function enterMethod(mi: MethodInfo, ctx: Ctx): void {
  ctx.inAsync = !!mi.async;
}

export function leaveMethod(ctx: Ctx): void {
  ctx.inAsync = false;
}

/** A call of a method: `.await` for an async one, which must be awaited, as an async function. */
export function awaitMethod(call: string, e: CallExpr, m: MethodInfo, owner: TypeInfo, property: string): string {
  if (e.awaited && !m.async) fail(`\`${owner.name}.${property}\` is not async: remove await`, e.pos);
  if (m.async && !e.awaited) fail(`\`${owner.name}.${property}\` is async: await its call`, e.pos, `await ...${property}(...)`);
  return m.async ? call + ".await" : call;
}

/** A call of a class's method: the method checks its await itself (awaitMethod). */
export function callsMethod(e: CallExpr, ctx: Ctx, typeOf: (object: Expr) => string): boolean {
  const c = e.callee;
  if (c.kind !== "MemberExpr") return false;
  if (c.object.kind === "Identifier" && !ctx.lookup(c.object.name) && ctx.types.get(c.object.name)?.methods.has(c.property)) return true;
  if (c.object.kind === "ThisExpr") return !!ctx.currentClass?.methods.has(c.property);
  return !!ctx.types.get(typeOf(c.object))?.methods.has(c.property);
}
