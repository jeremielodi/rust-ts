// [1.5, -2] and [1, 2.5]: an int literal beside a double is a double, as in JavaScript.

import type { Expr } from "../ast.js";
import { F64, isFloat, type Ty } from "./types.js";

const intLiteral = (e: Expr): boolean =>
  e.kind === "UnaryExpr" ? (e.op === "-" || e.op === "+") && intLiteral(e.operand) : e.kind === "Literal" && e.litKind === "number";

/** The type of the elements when at least one is a double and the others are number literals. */
export function doubleElements(items: readonly { value: Expr }[], infer: (e: Expr) => Ty): Ty | undefined {
  if (!items.some(item => intLiteral(item.value))) return undefined;
  let found = false;
  for (const { value } of items) {
    if (isFloat(infer(value))) found = true;
    else if (!intLiteral(value)) return undefined;
  }
  return found ? F64 : undefined;
}
