// P8-9l: an async arrow function given to a function, a method or a constructor of the program.
//
//   on(f: (s: string) => Promise<void>): void { this.subs.push(f); }
//   bus.on(async s => { await save(s); });
//     →  bus.on(Box::new(|s: String| Box::pin(async move { save(&s).await; })));
//
// The parser cannot know the type of the parameter: it lets the arrow function through with a mark, and
// this check refuses it, before anything else reads it, where no parameter takes an async function.
import type { Expr, Program } from "../ast.js";
import { requestOf } from "./expressStatic.js";
import { fail, type Ctx, type FnSig, type ParamInfo } from "./context.js";
import { forEachNode } from "./lending.js";
import type { Ty } from "./types.js";

const isAsync = (p: ParamInfo | undefined): boolean => {
  const t: Ty | undefined = p && (p.input ?? p.ty);
  return !!(t?.name === "Option" ? t.args[0] : t)?.asyncFn;
};
const takesAsync = (sig: FnSig | undefined, i: number): boolean => isAsync(sig?.params[i]);

/** The box of an async function goes to the function that receives it. */
export function ownAsyncParameters(ctx: Ctx): void {
  const signatures: (FnSig | undefined)[] = [...ctx.fns.values()];
  for (const info of ctx.types.values()) signatures.push(info.ctor, ...info.methods.values());
  for (const sig of signatures) for (const p of sig?.params ?? []) if (isAsync(p)) p.mode = "owned";
}

/** Could the call give its argument to an async parameter? The types are checked when it is written. */
function accepts(call: Expr, i: number, ctx: Ctx): boolean {
  if (call.kind === "NewExpr") return takesAsync(ctx.types.get(call.className)?.ctor, i);
  if (call.kind !== "CallExpr") return false;
  // The callback of res.sendFile and res.download (expressFileDone.ts).
  if (requestOf(call)) return true;
  const c = call.callee;
  if (c.kind === "Identifier") return takesAsync(ctx.fns.get(c.name), i);
  if (c.kind !== "MemberExpr") return false;
  if (c.object.kind === "Identifier" && takesAsync(ctx.namespaces.get(c.object.name)?.functions.get(c.property), i)) return true;
  return [...ctx.types.values()].some(info => takesAsync(info.methods.get(c.property), i));
}

function refuse(pos: number): never {
  return fail("async callbacks are not supported yet", pos, "a parameter takes an async function when its type is (...) => Promise<T>");
}

export function checkAsyncArguments(program: Program, ctx: Ctx): void {
  if (!program.asyncArguments) return;
  const seen = new Set<number>();
  // A namespace is checked as a program of its own.
  forEachNode({ ...program, namespaces: undefined }, n => {
    const call = n as Expr;
    if (call.kind === "CallExpr" || call.kind === "NewExpr") call.args.forEach((a, i) => {
      if (a.kind !== "ArrowExpr" || !a.asyncArgument) return;
      if (!accepts(call, i, ctx)) refuse(a.pos);
      seen.add(a.pos);
    });
    return true;
  });
  // wss.on("connection", async ws => ...): the listener became a function of the server (express.ts).
  for (const pos of program.asyncArguments) if (!seen.has(pos)) refuse(pos);
}
