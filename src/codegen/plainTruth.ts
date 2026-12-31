// P8-9v (decision of the user, which replaces the one of P2-3b): a condition follows JavaScript
// for values that are not optional too. "", 0, 0n and NaN are false.
//   if (!name)          →  if name.is_empty()
//   if (rows.length)    →  if !rows.is_empty()
//   while (n)           →  while n != 0
//   if (!price)         →  if !(price.abs() > 0.0)      0 and NaN
// An object or an array is always true, also when it is empty: the test is refused, as `[] || x` is.
import type { Expr } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { ATOM, emitExpr, inferType, rustStringLiteral, wrap } from "./expr.js";
import { isBigInt, isFloat, isInt, isString, type Ty } from "./types.js";

const COLLECTIONS = new Set(["Vec", "HashMap", "HashSet", "OrderedMap", "OrderedSet", "Tuple"]);

/** An array, a Map, an object: JavaScript never sees it as false. */
function alwaysTrue(t: Ty, ctx: Ctx): boolean {
  const info = ctx.types.get(t.name);
  return COLLECTIONS.has(t.name) || (!!info && !info.enumInfo);
}

/** A value, not a boolean, that can be a condition (or that gets a message of its own). */
export function isTestedValue(t: Ty, ctx: Ctx): boolean {
  return isString(t) || isInt(t) || isFloat(t) || isBigInt(t) || alwaysTrue(t, ctx);
}

/**
 * The tests of a condition: `a && b` in an if, a loop, a ternary or under `!`. Elsewhere, `a && b`
 * gives one of its values in JavaScript, not a boolean: its operands must be booleans.
 */
const conditions = new WeakSet<Expr>();
let asValue = false;

export function markCondition(e: Expr): void {
  conditions.add(e);
  if (e.kind === "UnaryExpr" && e.op === "!") markCondition(e.operand);
  else if (e.kind === "BinaryExpr" && (e.op === "&&" || e.op === "||")) [e.left, e.right].forEach(markCondition);
}

function within<T>(value: boolean, code: () => T): T {
  const outside = asValue;
  asValue = value;
  try {
    return code();
  } finally {
    asValue = outside;
  }
}

/** The code of a condition. */
export function asCondition<T>(e: Expr, code: () => T): T {
  markCondition(e);
  return within(false, code);
}

/** The code of `a && b` or `a || b`, which is a value unless a condition holds it. */
export const logicalCode = <T>(e: Expr, code: () => T): T => within(!conditions.has(e), code);

/** Refuses the operand of a value: `const t = ok && name`. */
export function requireBoolean(e: Expr, op: string, ctx: Ctx): void {
  if (!asValue) return;
  if (e.kind === "BinaryExpr" && (e.op === "&&" || e.op === "||")) return [e.left, e.right].forEach(x => requireBoolean(x, op, ctx));
  if (isTestedValue(inferType(e, ctx), ctx)) fail(`\`${op}\` applies to booleans`, e.pos, "test the value: !!x, or compare it, e.g. `x != 0`");
}

/** `x` is a place or a call: a method can follow it. */
const atomic = (code: string): boolean => {
  let depth = 0;
  for (const c of code) {
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (depth === 0 && !/[\w.:?]/.test(c)) return false;
  }
  return depth === 0;
};

/** The test of a value that is not optional. */
export function emitValueTest(e: Expr, t: Ty, negated: boolean, ctx: Ctx): string {
  if (alwaysTrue(t, ctx)) {
    const list = t.name === "Vec";
    return fail(`${list ? "an array" : "this value"} is always true in a condition${list ? ", also when it is empty" : ""}`, e.pos,
      list ? "test its length: if (xs.length > 0)" : "remove the test, or add `| undefined` to its type when it can be absent");
  }
  const not = negated ? "" : "!";
  if (isString(t)) {
    if (e.kind === "Literal") return `${not}${rustStringLiteral(String(e.value))}.is_empty()`;
    // A trimmed text is read where it is.
    return `${not}${wrap(e, ctx, ATOM).replace(/(\.trim(?:_start|_end)?\(\))\.to_string\(\)$/, "$1")}.is_empty()`;
  }
  if (isBigInt(t)) return `${wrap(e, ctx, ATOM)}.sign() ${negated ? "==" : "!="} num_bigint::Sign::NoSign`;
  if (isFloat(t)) {
    if (e.kind === "Literal") return `${emitExpr(e, ctx)} ${negated ? "==" : "!="} 0.0`;
    const size = `${wrap(e, ctx, ATOM)}.abs() > 0.0`;
    return negated ? `!(${size})` : size;
  }
  // The length of an array or of a text.
  const length = e.kind === "MemberExpr" && e.property === "length" ? /^(.*)\.(?:len\(\)|encode_utf16\(\)\.count\(\)) as i32$/s.exec(emitExpr(e, ctx))?.[1] : undefined;
  if (length && atomic(length)) return `${not}${length}.is_empty()`;
  return `${wrap(e, ctx, 7)} ${negated ? "==" : "!="} 0`;
}
