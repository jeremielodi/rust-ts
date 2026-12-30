// Several variables in one declaration, and asynchronous disposal, both lowered while parsing:
//
//   using a = open("a"), b = open("b");     →  using a = open("a"); using b = open("b");
//   await using db = await connect();       →  const db = await connect();
//   ...                                        try { ... } finally { await db.asyncDispose(); }
//
// Rust has no asynchronous Drop: the finally block awaits the method on every exit path.
import type * as O from "oxc-parser";
import type { Block, LetDecl, Stmt } from "./ast.js";
import { splitYield } from "./sentValues.js";

/** The method `async [Symbol.asyncDispose]()` of a class. */
export const ASYNC_DISPOSE = "asyncDispose";

/** `let a = 1, b = 2;` → `let a = 1; let b = 2;`, and the same after `export`. */
export function splitDeclarations<S extends { type: string; start: number; end: number }>(list: readonly S[]): S[] {
  return list.flatMap(s => {
    const exported = s.type === "ExportNamedDeclaration" ? (s as unknown as O.ExportNamedDeclaration).declaration : undefined;
    const d = (exported ?? s) as unknown as O.VariableDeclaration;
    if (d.type !== "VariableDeclaration" || d.declarations.length < 2 || d.declare) return splitYield(s);
    return d.declarations.flatMap((v, i) => {
      const one = { ...d, declarations: [v], start: i ? v.start : d.start };
      return splitYield((exported ? { ...s, start: i ? v.start : s.start, declaration: one } : { ...one, start: i ? v.start : s.start }) as unknown as S);
    });
  });
}

/** The statements after `await using x = ...`, which end by awaiting its disposal. */
export function disposeAfter(decl: LetDecl, rest: Block): Stmt {
  const pos = decl.pos;
  return { kind: "TryStmt", pos, block: rest, finalizer: { kind: "Block", pos, body: [{ kind: "ExprStmt", pos, expr: { kind: "CallExpr", pos, args: [], awaited: true,
    callee: { kind: "MemberExpr", object: { kind: "Identifier", name: decl.name, pos }, property: ASYNC_DISPOSE, pos } } }] } } as Stmt;
}
