// The text of an expression when it is known at compile time: a string literal, a
// template or a `+` of known parts, or a module constant made of them. For example
// new RegExp(`^/users/(${UUID})$`) is compiled once when UUID is such a constant (regexNew.ts).
import type { Expr, LetDecl } from "../ast.js";
import type { Ctx } from "./context.js";
import { moduleConstants } from "./moduleConstants.js";

const read = new WeakSet<LetDecl>();

/** The compiler read the text of this constant: the program itself may never read it. */
export function readAtCompileTime(decl: LetDecl): boolean {
  return read.has(decl);
}

export function constantText(e: Expr, ctx: Ctx, depth = 0): string | undefined {
  if (depth > 16) return undefined;
  switch (e.kind) {
    case "Literal":
      return e.litKind === "string" ? String(e.value) : undefined;
    case "TemplateExpr": {
      let text = e.head;
      for (const span of e.spans) {
        const part = templatePart(span.expr, ctx, depth + 1);
        if (part === undefined) return undefined;
        text += part + span.text;
      }
      return text;
    }
    case "BinaryExpr": {
      if (e.op !== "+") return undefined;
      const left = constantText(e.left, ctx, depth + 1);
      const right = left === undefined ? undefined : constantText(e.right, ctx, depth + 1);
      return right === undefined ? undefined : left! + right;
    }
    case "Identifier": {
      const c = moduleConstants(ctx).get(e.name);
      // A local variable of the same name hides the constant.
      const local = ctx.lookup(e.name)?.decl;
      if (!c?.decl?.init || c.decl.mutable || (local && local !== c.decl)) return undefined;
      const text = constantText(c.decl.init, ctx, depth + 1);
      if (text !== undefined) read.add(c.decl);
      return text;
    }
    default:
      return undefined;
  }
}

/** `${UUID}`, `${3}` in a template: a known text, or an integer written as JavaScript writes it. */
function templatePart(e: Expr, ctx: Ctx, depth: number): string | undefined {
  if (e.kind === "Literal" && e.litKind === "number" && Number.isInteger(e.value) && !/[.eE]/.test(e.raw)) return String(e.value);
  return constantText(e, ctx, depth);
}
