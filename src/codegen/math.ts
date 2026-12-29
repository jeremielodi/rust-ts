// Math: the functions and constants of the JavaScript Math object, on the numeric types of rust-ts.
//
//   Math.max(a, b, 0)          →  a.max(b).max(0)
//   Math.max(...prices)        →  prices.iter().copied().fold(f64::NEG_INFINITY, f64::max)
//   Math.round(x * 100) / 100  →  crate::rust_ts_math_round(x * 100.0) / 100.0
//   Math.ceil(total / limit)   →  (total as f64 / limit as f64).ceil() as i32
//   const n: int = Math.floor(x)  →  let n: i32 = x.floor() as i32;
//
// An integer argument keeps its type (Math.abs(n) is an int); a division of integers inside
// floor, ceil, round and trunc is a real division, as in JavaScript, and the result is an
// integer again. A double result becomes an int where an int is expected. Math.round rounds
// halves up (-2.5 → -2) and Math.random comes from a small generator (rust_ts/math.rs).
import type { CallExpr, Expr, MemberExpr } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { ATOM, UNARY, inferType, wrap } from "./expr.js";
import { emitConstExtremum } from "./constMath.js";
import { exactDivision } from "./fastForms.js";
import { F64, I32, isFloat, isInt, isKnown, renderType, type Ty } from "./types.js";

const ROUNDING = new Set(["floor", "ceil", "round", "trunc"]);
/** Functions of one or two doubles: Rust has the same method. */
const FLOAT_FUNCTIONS = new Set(["sqrt", "cbrt", "exp", "expm1", "log", "log2", "log10", "log1p",
  "sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh", "tanh", "asinh", "acosh", "atanh"]);
const PAIR_FUNCTIONS = new Set(["atan2", "hypot", "pow"]);
const CONSTANTS: Record<string, string> = { PI: "PI", E: "E", LN2: "LN_2", LN10: "LN_10", LOG2E: "LOG2_E",
  LOG10E: "LOG10_E", SQRT2: "SQRT_2", SQRT1_2: "FRAC_1_SQRT_2" };
const SUPPORTED = ["abs", "sign", ...ROUNDING, "max", "min", "random", ...FLOAT_FUNCTIONS, ...PAIR_FUNCTIONS];

const isMathObject = (e: Expr, ctx: Ctx) => e.kind === "Identifier" && e.name === "Math" && !ctx.lookup("Math") && !ctx.types.has("Math");

/** `Math.max(...)`: the name of the function, unless the file declares its own `Math`. */
export function mathFunction(e: CallExpr, ctx: Ctx): string | undefined {
  const c = e.callee;
  if (c.kind !== "MemberExpr" || !isMathObject(c.object, ctx)) return undefined;
  if (!SUPPORTED.includes(c.property))
    fail(`\`Math.${c.property}\` is not supported`, c.pos, "available: " + SUPPORTED.join(", "));
  return c.property;
}

/** `Math.PI`. */
export function mathConstant(e: MemberExpr, ctx: Ctx): string | undefined {
  if (!isMathObject(e.object, ctx)) return undefined;
  const name = CONSTANTS[e.property];
  if (!name) fail(`\`Math.${e.property}\` is not a constant of Math`, e.pos, "constants: " + Object.keys(CONSTANTS).join(", "));
  return `std::f64::consts::${name}`;
}

const isLiteral = (e: Expr) => e.kind === "Literal" && e.litKind === "number" ||
  e.kind === "UnaryExpr" && e.op === "-" && e.operand.kind === "Literal" && e.operand.litKind === "number";
const isFloatLiteral = (e: Expr): boolean => e.kind === "UnaryExpr" ? isFloatLiteral(e.operand)
  : e.kind === "Literal" && !/^0[xXbBoO]/.test(e.raw) && /[.eE]/.test(e.raw);

function numeric(e: Expr, ctx: Ctx, what: string): Ty {
  const t = inferType(e, ctx);
  if (isKnown(t) && !isInt(t) && !isFloat(t))
    fail(`${what} expects a number, found \`${renderType(t)}\``, e.pos);
  return t;
}

/** `total / limit` with integers: divided as doubles inside floor, ceil, round and trunc. */
function intDivision(e: Expr, ctx: Ctx): { left: Expr; right: Expr; ty: Ty } | undefined {
  const d = e;
  if (d.kind !== "BinaryExpr" || d.op !== "/") return undefined;
  const t = inferType(d, ctx);
  return isInt(t) ? { left: d.left, right: d.right, ty: t } : undefined;
}

/** The arguments, the values of a spread apart. */
function parts(e: CallExpr): { values: Expr[]; spreads: Expr[] } {
  const values: Expr[] = [], spreads: Expr[] = [];
  for (const a of e.args) (a.kind === "SpreadExpr" ? spreads : values).push(a.kind === "SpreadExpr" ? a.value : a);
  return { values, spreads };
}

/** The type of Math.max / Math.min: the type of their numbers, which must agree. */
function extremumType(e: CallExpr, name: string, ctx: Ctx): Ty {
  const { values, spreads } = parts(e);
  let found: Ty | undefined;
  const agree = (t: Ty, pos: number) => {
    if (!isKnown(t)) return;
    if (found && renderType(found) !== renderType(t))
      fail(`Math.${name} between \`${renderType(found)}\` and \`${renderType(t)}\``, pos, "Rust does not mix numeric types: use the same type for every value");
    found = t;
  };
  for (const s of spreads) {
    const t = inferType(s, ctx);
    if (isKnown(t) && t.name !== "Vec") fail(`Math.${name}(...values) expects an array`, s.pos, `found ${renderType(t)}`);
    const item = t.args[0];
    if (item && isKnown(item) && !isInt(item) && !isFloat(item)) fail(`Math.${name} expects numbers, found \`${renderType(item)}\``, s.pos);
    if (item) agree(item, s.pos);
  }
  for (const v of values) if (!isLiteral(v)) agree(numeric(v, ctx, `Math.${name}`), v.pos);
  if (found) {
    const floatLiteral = values.find(v => isLiteral(v) && isFloatLiteral(v));
    if (isInt(found) && floatLiteral) fail(`Math.${name} between \`${renderType(found)}\` and \`f64\``, floatLiteral.pos, "Rust does not mix numeric types: write the integer as a double, or convert it with as double");
    return found;
  }
  return !values.length || values.some(isFloatLiteral) ? F64 : I32;
}

/** The type of a Math call. */
export function mathType(e: CallExpr, name: string, ctx: Ctx): Ty {
  const [arg] = e.args;
  if (name === "random" || FLOAT_FUNCTIONS.has(name) || name === "atan2" || name === "hypot") {
    const t = arg && !isLiteral(arg) ? inferType(arg, ctx) : F64;
    return t.name === "f32" ? t : F64;
  }
  if (name === "max" || name === "min") return extremumType(e, name, ctx);
  if (!arg) return F64;
  if (ROUNDING.has(name)) {
    const division = intDivision(arg, ctx);
    if (division) return division.ty;
  }
  if (name === "pow") {
    const t = inferType(arg, ctx);
    const exponent = e.args[1];
    return isInt(t) && exponent && intExponent(exponent) !== undefined ? t : isFloat(t) ? t : F64;
  }
  if (isLiteral(arg)) return isFloatLiteral(arg) ? F64 : I32;
  return inferType(arg, ctx);
}

/** A non-negative integer literal exponent: `2` in Math.pow(n, 2). */
function intExponent(e: Expr): string | undefined {
  return e.kind === "Literal" && e.litKind === "number" && /^\d+$/.test(e.raw) ? e.raw : undefined;
}

/** A number as a double: `n as f64`, `2.0`. */
function asDouble(e: Expr, ctx: Ctx, target: Ty = F64): string {
  if (isLiteral(e)) return wrap(e, ctx, ATOM, target);
  const t = inferType(e, ctx);
  return isFloat(t) ? wrap(e, ctx, ATOM) : `${wrap(e, ctx, UNARY)} as ${renderType(target)}`;
}

/** The receiver of a method on a number: a literal gets its type (`1_i32.max(n)` is ambiguous otherwise). */
function receiver(e: Expr, t: Ty, ctx: Ctx): string {
  if (!isLiteral(e)) return wrap(e, ctx, ATOM, t);
  const code = `${wrap(e, ctx, 0, t)}_${renderType(t)}`;
  return code.startsWith("-") ? `(${code})` : code;
}

/** A number as the receiver of a double method: `(n as f64).sqrt()`, `16.0_f64.sqrt()`. */
function doubleReceiver(e: Expr, t: Ty, ctx: Ctx): string {
  if (isLiteral(e)) return receiver(e, t, ctx);
  const code = asDouble(e, ctx, t);
  return isFloat(inferType(e, ctx)) ? code : `(${code})`;
}

/** `Math.round(x) / 100`: a literal beside a Math call gives it no integer type to convert to. */
export function mathBesideLiteral(e: Expr, other: Expr, ctx: Ctx): boolean {
  return e.kind === "CallExpr" && isLiteral(other) && mathFunction(e, ctx) !== undefined;
}

function emitExtremum(e: CallExpr, name: string, t: Ty, ctx: Ctx): string {
  const { values, spreads } = parts(e);
  const rust = renderType(t);
  // A variable first: integers and doubles compare the same in any order.
  const ordered = [...values.filter(v => !isLiteral(v)), ...values.filter(isLiteral)];
  const folded = ordered.length > 1 && ctx.inConst && isInt(t) ? emitConstExtremum(ordered.map(v => wrap(v, ctx, 0, t)), name) : ordered.length
    ? ordered.slice(1).reduce((code, v) => `${code}.${name}(${wrap(v, ctx, 0, t)})`, receiver(ordered[0]!, t, ctx))
    : undefined;
  if (!spreads.length) return folded ?? (name === "max" ? `${rust}::NEG_INFINITY` : `${rust}::INFINITY`);
  const items = spreads.map((s, i) => i ? `.chain(${wrap(s, ctx, ATOM)}.iter())` : `${wrap(s, ctx, ATOM)}.iter()`).join("") + ".copied()";
  if (folded) return `${items}.fold(${folded}, ${rust}::${name})`;
  if (isInt(t)) return `${items}.${name}().expect("Math.${name} of an empty array")`;
  return `${items}.fold(${rust}::${name === "max" ? "NEG_INFINITY" : "INFINITY"}, ${rust}::${name})`;
}

/** A Math call, converted to an integer where one is expected. */
export function emitMath(e: CallExpr, name: string, ctx: Ctx, expected?: Ty): string {
  const t = mathType(e, name, ctx);
  const code = emitMathValue(e, name, t, ctx);
  return expected && isInt(expected) && isFloat(t) ? `${code} as ${renderType(expected)}` : code;
}

function arity(e: CallExpr, name: string, count: number): void {
  if (e.args.length !== count || e.args.some(a => a.kind === "SpreadExpr"))
    fail(`Math.${name} expects ${count === 0 ? "no argument" : count === 1 ? "one number" : `${count} numbers`}`, e.pos);
}

function emitMathValue(e: CallExpr, name: string, t: Ty, ctx: Ctx): string {
  if (name === "max" || name === "min") return emitExtremum(e, name, t, ctx);
  if (name === "random") {
    arity(e, name, 0);
    return "crate::rust_ts_math_random()";
  }
  if (PAIR_FUNCTIONS.has(name)) {
    arity(e, name, 2);
    const [a, b] = e.args as [Expr, Expr];
    for (const x of [a, b]) numeric(x, ctx, `Math.${name}`);
    const exponent = intExponent(b);
    if (name === "pow" && isInt(t)) return `${receiver(a, t, ctx)}.pow(${exponent})`;
    return `${doubleReceiver(a, t, ctx)}.${name === "pow" ? "powf" : name}(${asDouble(b, ctx, t)})`;
  }
  arity(e, name, 1);
  const arg = e.args[0]!;
  numeric(arg, ctx, `Math.${name}`);
  if (FLOAT_FUNCTIONS.has(name)) return `${doubleReceiver(arg, t, ctx)}.${name === "log" ? "ln" : name === "log1p" ? "ln_1p" : name === "expm1" ? "exp_m1" : name}()`;
  if (ROUNDING.has(name)) {
    const division = intDivision(arg, ctx);
    if (division) {
      const exact = exactDivision(name, wrap(division.left, ctx, ATOM, t), division.right, t);
      if (exact && !isLiteral(division.left)) return exact;
      // Math.ceil(total / limit): the real quotient, rounded, as an integer again.
      const quotient = `${isLiteral(division.left) ? receiver(division.left, F64, ctx) : asDouble(division.left, ctx)} / ${asDouble(division.right, ctx)}`;
      const rounded = name === "round" ? `crate::rust_ts_math_round(${quotient})` : `(${quotient}).${name}()`;
      return `${rounded} as ${renderType(t)}`;
    }
    // An integer is already rounded.
    if (isInt(t)) return wrap(arg, ctx, 0, t);
    if (name === "round") return runtimeCall("rust_ts_math_round", arg, t, ctx);
    return `${receiver(arg, t, ctx)}.${name}()`;
  }
  if (name === "abs") {
    if (t.name.startsWith("u")) return wrap(arg, ctx, 0, t);
    return `${receiver(arg, t, ctx)}.abs()`;
  }
  // sign: -1, 0 or 1 (and NaN, -0 for doubles), as JavaScript.
  if (isInt(t)) return `${receiver(arg, t, ctx)}.signum()`;
  return runtimeCall("rust_ts_math_sign", arg, t, ctx);
}

/** A function of rust_ts/math.rs, on f64: a float goes there and back. */
function runtimeCall(fn: string, arg: Expr, t: Ty, ctx: Ctx): string {
  if (t.name !== "f32") return `crate::${fn}(${wrap(arg, ctx, 0, t)})`;
  return `crate::${fn}(f64::from(${wrap(arg, ctx, 0, t)})) as f32`;
}

/** rust_ts/math.rs: the functions that Rust has with another rounding, or not at all. */
export function mathRuntime(rust: string): string | undefined {
  const parts: string[] = [];
  if (/\brust_ts_math_round\b/.test(rust)) parts.push(`/** Math.round: the nearest integer, halves rounded up (-2.5 → -2), unlike f64::round. */
pub fn rust_ts_math_round(x: f64) -> f64 {
    let floor = x.floor();
    if x - floor >= 0.5 { floor + 1.0 } else { floor }
}`);
  if (/\brust_ts_math_sign\b/.test(rust)) parts.push(`/** Math.sign: -1, 1, or the value itself for 0, -0 and NaN (f64::signum gives 1 for 0). */
pub fn rust_ts_math_sign(x: f64) -> f64 {
    if x > 0.0 { 1.0 } else if x < 0.0 { -1.0 } else { x }
}`);
  if (/\brust_ts_math_random\b/.test(rust)) parts.push(`/** Math.random: a number in [0, 1) from xorshift64*, seeded once per thread (not for cryptography). */
pub fn rust_ts_math_random() -> f64 {
    use std::hash::{BuildHasher, Hasher};
    thread_local! {
        static STATE: std::cell::Cell<u64> = std::cell::Cell::new({
            let mut hasher = std::collections::hash_map::RandomState::new().build_hasher();
            hasher.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos()));
            hasher.finish() | 1
        });
    }
    STATE.with(|state| {
        let mut x = state.get();
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        state.set(x);
        // The 53 high bits: every double of [0, 1) with this spacing.
        (x.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 11) as f64 / (1u64 << 53) as f64
    })
}`);
  return parts.length ? parts.join("\n\n") : undefined;
}
