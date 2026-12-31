// An optional value compared with an ordinary one of the same type: undefined is equal to none.
//   user.age === age      →  user.age == Some(age)
//   user.admin === true   →  user.admin == Some(true)
//   user.city !== city    →  user.city.as_deref() != Some(city.as_str())
import type { BinaryExpr, Expr } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { ATOM, asStr, emitExpr, inferType, wrap } from "./expr.js";
import { isCopy, isFloat, isKnown, isNumeric, isString, renderType, type Ty } from "./types.js";

const valueOf = (t: Ty): Ty | undefined => t.name === "Option" && t.args[0] && isKnown(t.args[0]) ? t.args[0] : undefined;

/** Undefined when neither side is optional, or for the literals that emitOptionalCompare writes. */
export function emitOptionalEqual(e: BinaryExpr, ctx: Ctx): string | undefined {
  if (!["===", "!==", "==", "!="].includes(e.op)) return undefined;
  const left = inferType(e.left, ctx), right = inferType(e.right, ctx);
  const inner = valueOf(left) ?? valueOf(right);
  if (!inner || (left.name === "Option" && right.name === "Option")) return undefined;
  const [optional, plain, t] = left.name === "Option" ? [e.left, e.right, right] : [e.right, e.left, left];
  const literal = plain.kind === "Literal";
  if (!isKnown(t) || t.name === "()" || (literal && plain.litKind === "string")) return undefined;
  let option: string, value: string;
  if (isString(inner) && isString(t)) {
    option = `${wrap(optional, ctx, ATOM)}.as_deref()`;
    value = asStr(plain, wrap(plain, ctx, ATOM), ctx);
  } else {
    const fits = renderType(inner) === renderType(t) || (literal && isNumeric(t) && isNumeric(inner) && (isFloat(inner) || Number.isInteger(plain.value)));
    if (!fits && isNumeric(inner) && isNumeric(t))
      fail(`operation \`${e.op}\` between \`${renderType(left)}\` and \`${renderType(right)}\``, e.pos, "Rust does not mix numeric types: use the same type on both sides");
    if (!fits || !isCopy(inner)) return undefined;
    option = wrap(optional, ctx, ATOM);
    value = emitExpr(plain, ctx, inner);
  }
  const some: (x: Expr) => string = x => x === optional ? option : `Some(${value})`;
  return `${some(e.left)} ${e.op.startsWith("!") ? "!=" : "=="} ${some(e.right)}`;
}
