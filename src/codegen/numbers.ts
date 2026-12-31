// Numbers beside doubles: constant arithmetic of literals and the NaN tests.
//   d.getTime() + 24 * 3600 * 1000   → d.get_time() + 24.0 * 3600.0 * 1000.0
//   const day: double = 24 * 3600;   → let day: f64 = 24.0 * 3600.0;
//   Number.isNaN(x), isNaN(x)        → x.is_nan()
//   Number.isFinite(x), isFinite(x)  → x.is_finite()
//   Number.isInteger(x)              → f64::fract(x) == 0.0
// A literal takes the type of the number beside it, so a product of literals does too:
// Rust gives unsuffixed literals the type that the context asks for.
import type { CallExpr, Expr, Literal } from "../ast.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { ATOM, emitOwned, inferType, wrap } from "./expr.js";
import { BOOL, F64, isFloat, isInt, isKnown } from "./types.js";
import { blockCalls } from "./argumentOrder.js";

const ARITHMETIC: Record<string, number> = { "*": 12, "/": 12, "%": 12, "+": 11, "-": 11 };

/** `24 * 3600 * 1000`, `-(60 * 1000)`: arithmetic of number literals only. */
export function isLiteralArithmetic(e: Expr): boolean {
  if (e.kind === "Literal") return e.litKind === "number";
  if (e.kind === "UnaryExpr") return e.op === "-" && isLiteralArithmetic(e.operand);
  return e.kind === "BinaryExpr" && Object.hasOwn(ARITHMETIC, e.op) && isLiteralArithmetic(e.left) && isLiteralArithmetic(e.right);
}

/** The literals of a constant expression written as doubles: `24.0 * 3600.0`. */
export function floatArithmetic(e: Expr, literal: (e: Literal) => string): string {
  if (e.kind === "Literal") return literal(e);
  if (e.kind === "UnaryExpr") {
    const inner = floatArithmetic(e.operand, literal);
    return e.operand.kind === "BinaryExpr" ? `-(${inner})` : `-${inner}`;
  }
  if (e.kind !== "BinaryExpr") return fail("expected a constant number", e.pos);
  const p = ARITHMETIC[e.op]!;
  const side = (x: Expr, right: boolean): string => {
    const code = floatArithmetic(x, literal);
    const inner = x.kind === "BinaryExpr" ? ARITHMETIC[x.op]! : ATOM;
    // a - (b - c) and a / (b * c) keep their parentheses.
    return inner < p || (right && inner === p) ? `(${code})` : code;
  };
  return `${side(e.left, false)} ${e.op} ${side(e.right, true)}`;
}

/** The globals `NaN` and `Infinity`, and Number.NaN, Number.POSITIVE_INFINITY..., unless the program declares its own. */
export function floatConstant(e: Expr, ctx: Ctx): string | undefined {
  if (e.kind === "Identifier") return ctx.unbound(e.name) && Object.hasOwn(CONSTANTS, e.name) ? CONSTANTS[e.name] : undefined;
  if (e.kind !== "MemberExpr" || e.object.kind !== "Identifier" || e.object.name !== "Number" || !ctx.unbound("Number")) return undefined;
  return Object.hasOwn(NUMBER_CONSTANTS, e.property) ? NUMBER_CONSTANTS[e.property] : undefined;
}
const CONSTANTS: Record<string, string> = { NaN: "f64::NAN", Infinity: "f64::INFINITY" };
const NUMBER_CONSTANTS: Record<string, string> = {
  NaN: "f64::NAN", POSITIVE_INFINITY: "f64::INFINITY", NEGATIVE_INFINITY: "f64::NEG_INFINITY",
  EPSILON: "f64::EPSILON", MAX_VALUE: "f64::MAX", MAX_SAFE_INTEGER: "9007199254740991.0", MIN_SAFE_INTEGER: "-9007199254740991.0",
};

const TESTS = new Map([["isNaN", "is_nan"], ["isFinite", "is_finite"]]);

/** `Number.isNaN(x)`, `isNaN(x)`, `Number.isFinite(x)`, `isFinite(x)`, unless the program declares its own. */
function numberTest(e: CallExpr, ctx: Ctx): string | undefined {
  const c = e.callee;
  if (c.kind === "Identifier") return TESTS.has(c.name) && ctx.unbound(c.name) && !ctx.fns.has(c.name) ? c.name : undefined;
  if (c.kind !== "MemberExpr" || c.object.kind !== "Identifier" || c.object.name !== "Number" || !ctx.unbound("Number")) return undefined;
  return TESTS.has(c.property) || c.property === "isInteger" ? c.property : undefined;
}

export function numberTestSig(e: CallExpr, ctx: Ctx): FnSig | undefined {
  return numberTest(e, ctx) ? { params: [], ret: BOOL } : undefined;
}

export function emitNumberTest(e: CallExpr, ctx: Ctx): string | undefined {
  const name = numberTest(e, ctx);
  if (!name) return undefined;
  const [value] = e.args;
  if (!value || e.args.length !== 1) fail(`${name} expects one number`, e.pos);
  const t = inferType(value, ctx);
  if (name === "isInteger" && isInt(t)) fail("an int is always an integer: isInteger tests a double", value.pos, "remove the test");
  if (isInt(t)) fail(`an int is never NaN nor infinite: ${name} tests a double`, value.pos, "for a date: Number.isNaN(d.getTime())");
  if (isKnown(t) && !isFloat(t)) fail(`${name} tests a number`, value.pos);
  // The fraction of NaN and of an infinity is NaN.
  if (name === "isInteger") {
    blockCalls.add(e);
    return `f64::fract(${emitOwned(value, ctx, F64)}) == 0.0`;
  }
  return `${wrap(value, ctx, ATOM)}.${TESTS.get(name)}()`;
}
