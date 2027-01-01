// A constructor that calls a method or a setter of its class.
//
//   constructor(name: string) { this.id = 1; this.rename(name); }
//     → pub fn new(name: &str) -> Self {
//           let mut this = Self { id: 1, name: String::new() };
//           this.rename(name);
//           this
//       }
//
// Every field has its value when the first method runs: Rust has no half-built object.
import type { FieldDecl, Stmt } from "../ast.js";
import { fail, forEachExpr, type Ctx } from "./context.js";

/** The nodes `this` through which the object changes (the ownership pass). */
export const changedThis = new WeakSet<object>();

/** `this.rename(name)`: not a function kept in a field. */
function callsMethod(s: Stmt, ctx: Ctx): boolean {
  const methods = ctx.currentClass?.methods;
  let found = false;
  forEachExpr([s], e => {
    if (e.kind === "CallExpr" && e.callee.kind === "MemberExpr" && e.callee.object.kind === "ThisExpr" && methods?.has(e.callee.property)) found = true;
  });
  return found;
}

/** The field that `this.id = value` sets, at the top of the constructor. */
const assigned = (s: Stmt): string | undefined => s.kind === "ExprStmt" && s.expr.kind === "AssignExpr" && s.expr.op === "=" &&
  s.expr.target.kind === "MemberExpr" && s.expr.target.object.kind === "ThisExpr" ? s.expr.target.property : undefined;

/** `this.items.push(x)`, where the class gives `items` its first value: the first such statement, when every other field has its own. */
function usesInitialized(body: Stmt[], fields: FieldDecl[]): number {
  const set = new Set<string>(), initialized = new Set(fields.filter(f => f.init || f.optional).map(f => f.name));
  for (const [i, s] of body.entries()) {
    const own = assigned(s), target = own !== undefined && s.kind === "ExprStmt" && s.expr.kind === "AssignExpr" ? s.expr.target : undefined;
    let found = false;
    forEachExpr([s], e => {
      if (e !== target && e.kind === "MemberExpr" && e.object.kind === "ThisExpr" && initialized.has(e.property) && !set.has(e.property)) found = true;
    });
    if (found) return fields.every(f => f.init || f.optional || set.has(f.name)) ? i : -1;
    if (own !== undefined) set.add(own);
  }
  return -1;
}

/** The statements before the first one that needs the object, and the others. */
export function splitConstructor(body: Stmt[], fields: FieldDecl[], ctx: Ctx): { head: Stmt[]; tail: Stmt[] } {
  const at = [body.findIndex(s => callsMethod(s, ctx)), usesInitialized(body, fields)].filter(i => i >= 0).sort((a, b) => a - b)[0] ?? -1;
  if (at < 0) return { head: body, tail: [] };
  const tail = body.slice(at), places = new Set<object>();
  forEachExpr(tail, e => { if (e.kind === "MemberExpr") places.add(e.object); });
  forEachExpr(tail, e => {
    if (e.kind === "ThisExpr" && !places.has(e)) fail("bare `this` cannot be used in a constructor", e.pos, "access the fields: this.x");
  });
  return { head: body.slice(0, at), tail };
}

/** `let mut this`, when the methods or the assignments after it change the object. */
export function changesThis(tail: Stmt[]): boolean {
  let found = false;
  forEachExpr(tail, e => { if (e.kind === "ThisExpr" && changedThis.has(e)) found = true; });
  return found;
}
