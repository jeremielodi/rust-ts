// A callback of a generic method receives the box: `Fn(&Box<dyn Shape>)` for `Repo<Shape>`.
// An element of an array of interfaces is read as a `&dyn Shape`, unless its callback gives
// it to such a function: `this.xs.map(x => f(x))` keeps the reference to the box.

import type { ArrowExpr, Block, Stmt } from "../ast.js";
import { forEachExpr, type Ctx } from "./context.js";
import { isBoxed, type Ty } from "./types.js";

/** Does the arrow give its parameter `name`, a boxed interface, to a callback that receives the box? */
export const keepsBox = (arrow: ArrowExpr, name: string, t: Ty, ctx: Ctx): boolean =>
  givesBox(arrow.body.kind === "Block" ? arrow.body : [{ kind: "ExprStmt", expr: arrow.body, pos: 0 }], name, t, ctx);

/** The same for the variable of a loop: `for (const x of this.xs) out.push(f(x))`. */
export function givesBox(body: Block | Stmt[], name: string, t: Ty, ctx: Ctx): boolean {
  if (!isBoxed(t)) return false;
  let kept = false;
  forEachExpr(body, x => {
    if (x.kind !== "CallExpr" || x.callee.kind !== "Identifier") return;
    const f = ctx.lookup(x.callee.name)?.ty;
    if (f?.name === "Fn" && x.args.some((a, i) => a.kind === "Identifier" && a.name === name && f.args[i]?.lentArg)) kept = true;
  });
  return kept;
}

/** In the scope of the arrow: its parameters that stay references to a box. */
export function declareBoxes(names: Iterable<string>, ctx: Ctx): void {
  for (const name of names) {
    const v = ctx.lookup(name);
    if (v) v.boxRef = true;
  }
}
