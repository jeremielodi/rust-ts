import type { Expr, FnDecl, Stmt } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { inferType } from "./expr.js";
import { integerMethod } from "./integers.js";

// A contract may call a local helper only if its entire body and all its callees
// are read-only. An active edge closes a recursion cycle, without skipping siblings.
export function checkContractPurity(condition: Expr, ctx: Ctx): void {
  const seen = new Set<FnDecl>();
  const math = new Set(["abs", "min", "max", "round", "floor", "ceil", "trunc", "sqrt", "pow", "sign"]);
  function statement(s: Stmt): boolean {
    switch (s.kind) {
      case "Block": return s.body.every(statement);
      case "ReturnStmt": return !!s.value && pure(s.value);
      case "LetDecl": return !s.mutable && !s.pattern && !!s.init && pure(s.init);
      case "IfStmt": return pure(s.test) && statement(s.then) && (!s.else || statement(s.else));
      default: return false;
    }
  }
  function pure(e: Expr, direct = false): boolean {
    const read = (child: Expr) => pure(child, direct);
    switch (e.kind) {
      case "Literal": case "Identifier": case "ThisExpr": return true;
      case "MemberExpr": return read(e.object);
      case "IndexExpr": return read(e.object) && read(e.index);
      case "UnaryExpr": return read(e.operand);
      case "CastExpr": return read(e.value);
      case "BinaryExpr": return read(e.left) && read(e.right);
      case "ConditionalExpr": return read(e.test) && read(e.then) && read(e.else);
      case "CallExpr": {
        if (e.awaited || !e.args.every(read)) return false;
        const c = e.callee;
        if (c.kind === "MemberExpr") {
          if (direct && integerMethod(c, inferType(c.object, ctx), ctx)) return read(c.object);
          if (c.object.kind === "Identifier" && c.object.name === "Math" && ctx.unbound("Math"))
            return math.has(c.property);
          return direct && ["isSome", "isNone"].includes(c.property) &&
            inferType(c.object, ctx).name === "Option" && read(c.object);
        }
        if (c.kind !== "Identifier" || ctx.lookup(c.name)) return false;
        const fn = ctx.localFunctions.get(c.name);
        if (!fn || fn.async || fn.generator) return false;
        if (seen.has(fn)) return true;
        seen.add(fn);
        return fn.params.every(p => !p.defaultValue || pure(p.defaultValue)) && statement(fn.body);
      }
      default: return false;
    }
  }
  if (!pure(condition, true)) fail("a contract must be pure", condition.pos,
    "use operators, field reads, length or a read-only local function");
}
