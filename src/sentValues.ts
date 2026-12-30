// The value of a yield, while parsing:
//
//   const x = yield v;        →  yield v;  const x = <the value given to next()>;
//   total += yield total;     →  yield total;  total += <the value given to next()>;
//
// codegen/sentValues.ts gives the second part its type and its code.
import type * as O from "oxc-parser";

/** The call that stands for the value given to next(). */
export const RECEIVED = "rust_ts_received";

const isYield = (e: O.Expression | null | undefined): e is O.YieldExpression => e?.type === "YieldExpression" && !e.delegate;

function split<S extends { type: string; start: number; end: number }>(s: S, at: O.YieldExpression, rest: (received: O.Expression) => unknown): S[] {
  const received = { type: "CallExpression", callee: { type: "Identifier", name: RECEIVED, start: at.start, end: at.end }, arguments: [], optional: false,
    start: at.start, end: at.end } as unknown as O.Expression;
  // The comments before the statement stay before the yield.
  const first = { type: "ExpressionStatement", expression: at, start: s.start, end: at.end };
  return [first as unknown as S, { ...(rest(received) as S), start: at.end, end: s.end }];
}

/** A yield whose value is stored in a variable becomes two statements. */
export function splitYield<S extends { type: string; start: number; end: number }>(s: S): S[] {
  if (s.type === "VariableDeclaration") {
    const d = s as unknown as O.VariableDeclaration;
    const v = d.declarations[0];
    if (d.declarations.length === 1 && v && isYield(v.init)) return split(s, v.init, init => ({ ...d, declarations: [{ ...v, init }] }));
  }
  if (s.type === "ExpressionStatement") {
    const e = (s as unknown as O.ExpressionStatement).expression;
    // Only the generator changes its variables: `total` is the same before and after the yield.
    if (e.type === "AssignmentExpression" && e.left.type === "Identifier" && isYield(e.right))
      return split(s, e.right, right => ({ ...s, expression: { ...e, right } }));
  }
  return [s];
}
