// The arguments of `show<A extends Display[]>(...args: A)` that the function prints (variadics.ts):
// a list or an object without toString() has no text in Rust. Said here, before rustc does.
import type { CallExpr } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { inferType } from "./expr.js";
import { isDisplay, isKnown, renderType } from "./types.js";

export function checkPrintedArgs(e: CallExpr, ctx: Ctx): void {
  const sig = e.callee.kind === "Identifier" && !ctx.lookup(e.callee.name) ? ctx.fns.get(e.callee.name) : undefined;
  if (!sig?.typeParams?.some(p => p.printed)) return;
  const args = e.args.map(a => {
    const t = inferType(a, ctx);
    const info = ctx.types.get(t.name);
    // A type parameter of the caller gets the bound itself.
    return { t, pos: a.pos, text: !isKnown(t) || isDisplay(t) || !!info?.standard?.display || !!info?.parameter };
  });
  // The bounds are known once every function is written.
  ctx.genericHeaders.push(() => sig.params.forEach((p, i) => {
    const arg = args[i];
    if (!arg || arg.text || !sig.typeParams!.some(x => x.printed && x.name === p.ty.name)) return;
    if (!ctx.inferredBounds.get(sig)?.get(p.ty.name)?.has("std::fmt::Display")) return;
    fail(`the function prints this argument, and \`${renderType(arg.t)}\` has no text`, arg.pos, "give a text (list.join(\", \")), or add toString() to the class");
  }));
}
