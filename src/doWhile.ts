// do { ... } while (test): a loop without a header, whose test runs after the body.
//
//   do { n = n / 2; } while (n > 1);   →   loop { n /= 2; if !(n > 1) { break; } }
//
// The test takes the place of the update of a `for`: `continue` goes to it too.
import type { Expr, LoopStmt, Stmt } from "./ast.js";

export function doWhile(body: Stmt, test: Expr, pos: number): Stmt {
  const forever = test.kind === "Literal" && test.value === true;
  return { kind: "LoopStmt", body, pos, ...(!forever && { update: { kind: "UnaryExpr" as const, op: "while", operand: test, pos: test.pos } }) };
}

/** The test of a do...while. */
export const lastTest = (s: LoopStmt): Expr | undefined => (s.update?.kind === "UnaryExpr" && s.update.op === "while" ? s.update.operand : undefined);

/** The expression reads one of the names. (The parser loads this module: it imports nothing of the code generator.) */
function reads(node: unknown, names: Set<string>): boolean {
  if (!node || typeof node !== "object") return false;
  const n = node as { kind?: string; name?: string };
  return (n.kind === "Identifier" && names.has(n.name!)) || Object.values(node).some(value => reads(value, names));
}

/** The body declares a variable with the name of one that the test reads: they are not the same one. */
export function hidesTested(s: LoopStmt): boolean {
  const names = new Set<string>();
  for (const b of s.body.kind === "Block" ? s.body.body : []) {
    if (b.kind !== "LetDecl") continue;
    if (!b.pattern) names.add(b.name);
    else if (b.pattern.kind === "ArrayPattern") b.pattern.elems.forEach(x => x && names.add(x.name));
    else b.pattern.props.forEach(x => names.add(x.name));
  }
  return reads(s.update, names);
}
