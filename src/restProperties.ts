// Rest properties: `const { password, ...safe } = user;`.
//
// destructuring.ts gives the rest its own declaration, before the pattern of the other names:
//
//   const { password, ...safe } = user;  →  const safe = { ...user } (without password);
//                                           const { password } = user;
//
// The spread leaves out the fields of the pattern (`omit`). Its type, a struct of the other
// fields, is found or made by the code generator (codegen/restStructs.ts).
import type { Binding, BindingPattern, Expr, LetDecl } from "./ast.js";

/** The declaration of the rest of an object pattern, reading `source`. */
export function restDeclaration(pattern: BindingPattern & { kind: "ObjectPattern" }, rest: Binding, source: Expr,
  mutable: boolean): LetDecl {
  return { kind: "LetDecl", name: rest.name, type: undefined, mutable, pos: rest.pos,
    init: { kind: "ObjectSpreadExpr", parts: [{ spread: source, pos: rest.pos }], omit: pattern.props.map(p => p.key), pos: rest.pos } } as LetDecl;
}
