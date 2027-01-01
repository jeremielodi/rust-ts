// A variable whose first value is replaced before it is read:
//
//   let size = 0;
//   if (n > 9) size = 2; else size = 1;
//     →  let size: i32;
//        if n > 9 { size = 2; } else { size = 1; }
//
// Rust warns about such a value. A literal is dropped: the variable has no value until its first
// assignment, which rustc checks. Another first value (a call, a list) stays where it is, and so does
// a literal replaced in a `try`: the warning is turned off for this declaration.
import type { Expr, LetDecl, Stmt } from "../ast.js";
import { lastTest } from "../doWhile.js";
import { switchCovers, type Ctx } from "./context.js";
import { isCopy, isString, type Ty } from "./types.js";

/** What happened to the first value: nothing yet, replaced, replaced on some paths, read, or the path left. */
type State = "first" | "replaced" | "mixed" | "read" | "left";

type Found = { kind?: string; name?: string; [key: string]: unknown };

function some(x: unknown, test: (node: Found) => boolean): boolean {
  if (!x || typeof x !== "object") return false;
  if (!Array.isArray(x) && test(x as Found)) return true;
  return Object.values(x).some(v => some(v, test));
}

function join(states: State[]): State {
  if (states.includes("read")) return "read";
  const going = states.filter(s => s !== "left");
  if (!going.length) return "left";
  return going.every(s => s === going[0]) ? going[0]! : "mixed";
}

/** `deferred`: `let size: i32;`. `mutable`: it is assigned again afterwards. */
export function firstValue(s: LetDecl, ctx: Ctx): { deferred: (t: Ty) => boolean; mutable: boolean } | undefined {
  const after = ctx.following.get(s), init = s.init;
  if (!s.mutable || !init || !after || s.pattern || s.using || !ctx.reassigned.has(s)) return undefined;
  const names = (x: unknown): boolean => some(x, n => n.kind === "Identifier" && n.name === s.name);
  // Another variable of that name.
  if (some(after, n => (n.kind === "LetDecl" || n.kind === "ForOfStmt") && n.name === s.name || n.kind === "ArrowExpr" && (n.params as { name: string }[]).some(p => p.name === s.name))) return undefined;
  let simple = !some(after, n => n.kind === "ArrowExpr" && names(n)), replaced = false, firsts = 0;
  // A turn of a do...while assigns it again; a `break` or a `continue` leaves the body before it is assigned.
  let again = false, skipped = false;

  const expr = (e: Expr | undefined, state: State): State => e && state !== "replaced" && names(e) ? "read" : state;
  const list = (stmts: Stmt[], state: State, loop: boolean | "once"): State => {
    for (const x of stmts) {
      if (state === "read" || state === "left") return state;
      state = stmt(x, state, loop);
    }
    return state;
  };
  const stmt = (x: Stmt, state: State, loop: boolean | "once"): State => {
    const reads = (part: unknown): boolean => state !== "replaced" && names(part);
    switch (x.kind) {
      case "ExprStmt": {
        const e = x.expr;
        if (e.kind !== "AssignExpr" || e.op !== "=" || e.target.kind !== "Identifier" || e.target.name !== s.name) return expr(e, state);
        if (reads(e.value)) return "read";
        if (state === "first") firsts++;
        // Each turn of a loop assigns it again.
        if (loop === "once") again = true;
        else if (loop) simple = false;
        replaced = true;
        return "replaced";
      }
      case "LetDecl": return x.pattern ? reads(x) ? "read" : state : expr(x.init, state);
      case "Block": return x.contracts?.length ? reads(x) ? "read" : state : list(x.body, state, loop);
      case "ReturnStmt": return expr(x.value, state) === "read" ? "read" : "left";
      case "ThrowStmt": return expr(x.message, state) === "read" ? "read" : "left";
      case "LoopControl": if (state !== "replaced") skipped = true; return "left";
      case "IfStmt": {
        const tested = expr(x.test, state);
        return tested === "read" ? tested : join([stmt(x.then, state, loop), x.else ? stmt(x.else, state, loop) : state]);
      }
      case "SwitchStmt": {
        if (reads(x.subject) || x.cases.some(c => reads(c.tests))) return "read";
        return join([...x.cases.map(c => list(c.body, state, loop)), ...switchCovers(x, ctx) ? [] : [state]]);
      }
      case "TryStmt": {
        if (names(x)) simple = false;
        const clause = (x.handler ?? x.finalizer)!;
        // The catch block may run before the assignment of the try block.
        const tried = list(x.block.body, state, loop), rest = list(clause.body, state, loop);
        return x.handler ? join([tried, rest]) : tried === "read" || rest === "read" ? "read" : tried === "left" ? tried : rest === "replaced" ? rest : tried;
      }
      case "LoopStmt": case "ForOfStmt": {
        if (!reads(x)) return state;
        // do { got = next(); } while (got !== undefined): the body runs before the test.
        if (s.unset && !loop && x.kind === "LoopStmt" && lastTest(x)) {
          skipped = false;
          const left = stmt(x.body, state, "once");
          if (left === "replaced" && !skipped) return left;
          return left === "read" || names(x.update) ? "read" : "mixed";
        }
        // The body may not run, and runs again with what it left.
        if (x.kind === "LoopStmt" ? names(x.init) || names(x.test) || names(x.update) : names(x.iterable)) return "read";
        return stmt(x.body, state, true) === "read" ? "read" : "mixed";
      }
      default: return reads(x) ? "read" : state;
    }
  };
  if (list(after, "first", false) === "read" || !replaced) return undefined;
  let assigned = 0;
  some(after, n => { if (n.kind === "AssignExpr" && names(n.target)) assigned++; return false; });
  const literal = init.kind === "Literal" || (init.kind === "UnaryExpr" && init.operand.kind === "Literal");
  // let found: string | undefined;
  return { deferred: t => simple && (s.unset || literal && (isCopy(t) || isString(t))), mutable: again || assigned > firsts };
}
