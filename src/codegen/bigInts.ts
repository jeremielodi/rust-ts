// bigint: integers without a limit, as `BigInt` of the num-bigint crate.
//   const a = 5n; a * b + 1n   →  &a * &b + 1i32     the operands are borrowed, small literals stay numbers
//   a < 10n, a === b           →  a < BigInt::from(10), a == b
//   2n ** 64n                  →  BigInt::from(2).pow(64)
//   BigInt("0xff"), BigInt(n)  →  crate::rust_ts_bigint("0xff"), BigInt::from(n)
//   Number(a), a.toString(16)  →  crate::rust_ts_bigint_number(&a), a.to_str_radix(16)
// As in JavaScript, bigint and number do not mix in an operation; / and % round towards zero.
import type { AssignExpr, BinaryExpr, CallExpr, Expr, Literal, UnaryExpr } from "../ast.js";
import { blockCalls } from "./argumentOrder.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { catches, propagate } from "./errors.js";
import { ATOM, UNARY, emitExpr, inferType, wrap } from "./expr.js";
import { moduleConstants } from "./moduleConstants.js";
import { BIGINT, F64, STRING, isBigInt, isFloat, isInt, isKnown, isString, type Ty } from "./types.js";

const NAME = BIGINT.name;
const ARITHMETIC = new Set(["+", "-", "*", "/", "%"]);
const BITS = new Set(["&", "|", "^"]);
const SHIFTS = new Set(["<<", ">>"]);
const PREC: Record<string, number> = { "*": 12, "/": 12, "%": 12, "+": 11, "-": 11, "<<": 10, ">>": 10, "&": 9, "^": 8, "|": 7 };

const bigintLiteral = (e: Expr): e is Literal => e.kind === "Literal" && e.litKind === "bigint";

/** `5n` and `-5n`. */
function known(e: Expr): bigint | undefined {
  if (bigintLiteral(e)) return BigInt(e.value as string);
  return e.kind === "UnaryExpr" && e.op === "-" && bigintLiteral(e.operand) ? -BigInt(e.operand.value as string) : undefined;
}

export const bigintLiteralValue = known;

function value(n: bigint): string {
  if (BigInt.asIntN(32, n) === n) return `${NAME}::from(${n})`;
  if (BigInt.asIntN(64, n) === n) return `${NAME}::from(${n}i64)`;
  return BigInt.asIntN(128, n) === n ? `${NAME}::from(${n}i128)` : `"${n}".parse::<${NAME}>().unwrap()`;
}

export const emitBigIntLiteral = (e: Literal): string => value(BigInt(e.value as string));

const isPlace = (e: Expr): boolean => e.kind === "Identifier" || e.kind === "MemberExpr" || e.kind === "IndexExpr";
const lent = (e: Expr, ctx: Ctx): boolean => e.kind === "Identifier" && ["ref", "mut"].includes(ctx.lookup(e.name)?.mode ?? "");

const constant = (e: Expr, ctx: Ctx): boolean => e.kind === "Identifier" && !ctx.lookup(e.name)?.decl && !!moduleConstants(ctx).get(e.name);

/** An operand: a borrow of a variable, a new value, or a small literal as a number. */
function operand(e: Expr, ctx: Ctx, prec: number, number: boolean): string {
  const n = known(e);
  if (n !== undefined) return number && BigInt.asIntN(32, n) === n ? String(n) : value(n);
  if (!isPlace(e)) return wrap(e, ctx, prec);
  const code = wrap(e, ctx, UNARY);
  if (lent(e, ctx)) return ctx.lookup((e as Expr & { kind: "Identifier" }).name)!.mode === "mut" ? `&*${code}` : code;
  // A module constant is behind a LazyLock.
  return constant(e, ctx) ? `&*${code}` : `&${code}`;
}

/** An operand of a comparison: the value itself. */
function compared(e: Expr, ctx: Ctx): string {
  const n = known(e), t = inferType(e, ctx);
  if (n !== undefined) return value(n);
  if (isInt(t)) return `${NAME}::from(${emitExpr(e, ctx)})`;
  if (!isBigInt(t)) return fail(`a bigint is not compared with this value`, e.pos, "convert it first: BigInt(n), or Number(big)");
  const code = wrap(e, ctx, 7);
  return lent(e, ctx) || constant(e, ctx) ? `*${code}` : code;
}

const mixed = (op: string, pos: number): never =>
  fail(`operator ${op} does not mix a bigint and another type`, pos, "write 5n, or convert: BigInt(n), Number(big)");

export function bigIntBinaryType(op: string, l: Ty, r: Ty): Ty | undefined {
  return (isBigInt(l) || isBigInt(r)) && (ARITHMETIC.has(op) || BITS.has(op) || SHIFTS.has(op) || op === "**") ? BIGINT : undefined;
}

/** `a << b`, `a >> b`. */
function shift(left: string, right: Expr, op: string, ctx: Ctx): string {
  const n = known(right);
  if (n !== undefined && n >= 0n && n < 2n ** 31n) return `${left} ${op} ${n}i32`;
  const by = n !== undefined ? "&" + value(n) : borrow(right, ctx);
  return `crate::rust_ts_bigint_shift(${left}, ${by}, ${op === "<<"})`;
}

/** `a / b`, `a ** b`, `a << b` where a try catches the RangeError; both operands are borrowed. */
function tested(op: string, left: string, right: string, node: Expr, ctx: Ctx): string {
  const call = op === "**" ? `rust_ts_try_pow(${left}, ${right})` : op === "/" || op === "%" ? `rust_ts_try_divide(${left}, ${right}, ${op === "%"})`
    : `rust_ts_try_shift(${left}, ${right}, ${op === "<<"})`;
  blockCalls.add(node);
  return propagate(`crate::${call}`, node, ctx);
}

/** The value behind a reference, whatever the expression is. */
function borrow(e: Expr, ctx: Ctx): string {
  const code = operand(e, ctx, UNARY, false);
  return isPlace(e) ? code : `&${code}`;
}

export function emitBigIntBinary(e: BinaryExpr, lt: Ty, rt: Ty, ctx: Ctx): string | undefined {
  if (!isBigInt(lt) && !isBigInt(rt)) return undefined;
  const op = e.op === "===" ? "==" : e.op === "!==" ? "!=" : e.op;
  if (["==", "!=", "<", ">", "<=", ">="].includes(op)) {
    if ((op === "==" || op === "!=") && (!isBigInt(lt) || !isBigInt(rt))) mixed(e.op, e.pos);
    return `${compared(e.left, ctx)} ${op} ${compared(e.right, ctx)}`;
  }
  if (!bigIntBinaryType(op, lt, rt)) return undefined;
  if (!isBigInt(lt) || !isBigInt(rt)) mixed(op, e.pos);
  if (catches(e, ctx)) return tested(op, borrow(e.left, ctx), borrow(e.right, ctx), e, ctx);
  if (op === "**") {
    const n = known(e.right), base = known(e.left);
    const by = n !== undefined && n >= 0n && n < 2n ** 32n ? String(n) : `crate::rust_ts_bigint_exponent(${borrow(e.right, ctx)})`;
    return `${base === undefined ? wrap(e.left, ctx, ATOM) : value(base)}.pow(${by})`;
  }
  const p = PREC[op]!;
  if (SHIFTS.has(op)) {
    const n = known(e.right);
    return shift(n !== undefined && n >= 0n && n < 2n ** 31n ? operand(e.left, ctx, p, false) : borrow(e.left, ctx), e.right, op, ctx);
  }
  // `&a + 1i32`: num-bigint takes a small number on one side of an arithmetic operation.
  // Its type is written: with a bare `1`, Rust does not know the type of the result.
  const arithmetic = ARITHMETIC.has(op), leftKnown = known(e.left) !== undefined;
  const side = (x: Expr, prec: number, number: boolean) => {
    const code = operand(x, ctx, prec, number);
    return /^-?\d+$/.test(code) ? code + "i32" : code;
  };
  return `${side(e.left, p, arithmetic && known(e.right) === undefined)} ${op} ${side(e.right, p + 1, arithmetic && !leftKnown)}`;
}

export function emitBigIntUnary(e: UnaryExpr, ctx: Ctx): string | undefined {
  if ((e.op !== "-" && e.op !== "~" && e.op !== "+") || !isBigInt(inferType(e.operand, ctx))) return undefined;
  if (e.op === "+") return fail("+ does not convert a bigint", e.pos, "Number(big)");
  const n = known(e);
  if (n !== undefined) return value(n);
  return (e.op === "-" ? "-" : "!") + operand(e.operand, ctx, UNARY, false);
}

/** `total += 1n`, `n++`: in place. */
export function emitBigIntAssign(e: AssignExpr, target: string, targetTy: Ty, ctx: Ctx): string | undefined {
  if (!isBigInt(targetTy) || e.op === "=" || e.op === "??=") return undefined;
  const op = e.op.slice(0, -1), place = lent(e.target, ctx) ? "*" + target : target;
  // `m *= m`: the variable cannot be read while it changes.
  let root = e.value;
  while (root.kind === "MemberExpr" || root.kind === "IndexExpr") root = root.object;
  const same = isPlace(e.value) && usesName(e.target, root) && isBigInt(inferType(e.value, ctx));
  if (same && !catches(e, ctx) && !SHIFTS.has(op)) return `${place} = &${place} ${op} ${operand(e.value, ctx, UNARY, false)}`;
  if (e.postfix) return `${place} ${e.op} 1`;
  if (!isBigInt(inferType(e.value, ctx))) mixed(e.op, e.pos);
  if (catches(e, ctx)) return `${place} = ${tested(op, "&" + place, borrow(e.value, ctx), e, ctx)}`;
  if (ARITHMETIC.has(op)) return `${place} ${e.op} ${operand(e.value, ctx, 0, true)}`;
  if (BITS.has(op)) return `${place} ${e.op} ${operand(e.value, ctx, 0, false)}`;
  if (!SHIFTS.has(op)) return fail(`${e.op} is not supported on a bigint`, e.pos);
  const n = known(e.value);
  return n !== undefined && n >= 0n && n < 2n ** 31n ? `${place} ${e.op} ${n}` : `${place} = ${shift("&" + place, e.value, op, ctx)}`;
}

// ---------- BigInt(x), Number(big), big.toString(16), BigInt.asIntN(64, big) ----------

/** Does the target start from the same variable? */
function usesName(target: Expr, root: Expr): boolean {
  while (target.kind === "MemberExpr" || target.kind === "IndexExpr") target = target.object;
  return target.kind === root.kind && (target.kind !== "Identifier" || target.name === (root as typeof target).name);
}

type Call = { kind: "from" | "number" | "text" | "wrap"; ret: Ty };

function bigIntCall(e: CallExpr, ctx: Ctx): Call | undefined {
  const c = e.callee;
  if (c.kind === "Identifier") {
    if (c.name === "BigInt" && ctx.unbound("BigInt")) return { kind: "from", ret: BIGINT };
    if (c.name === "Number" && ctx.unbound("Number") && e.args.length === 1 && isBigInt(inferType(e.args[0]!, ctx))) return { kind: "number", ret: F64 };
    return undefined;
  }
  if (c.kind !== "MemberExpr") return undefined;
  if (c.object.kind === "Identifier" && c.object.name === "BigInt" && ctx.unbound("BigInt")) {
    if (c.property !== "asIntN" && c.property !== "asUintN") fail(`BigInt.${c.property} is not supported`, c.pos, "available: BigInt(x), BigInt.asIntN, BigInt.asUintN");
    return { kind: "wrap", ret: BIGINT };
  }
  if (c.property === "toString" && isBigInt(inferType(c.object, ctx))) return { kind: "text", ret: STRING };
  return undefined;
}

export function bigIntSig(e: CallExpr, ctx: Ctx): FnSig | undefined {
  const call = bigIntCall(e, ctx);
  return call && { params: [], ret: call.ret };
}

export function emitBigIntCall(e: CallExpr, ctx: Ctx): string | undefined {
  const call = bigIntCall(e, ctx);
  if (!call) return undefined;
  const [arg, second] = e.args;
  if (call.kind === "number") return `crate::rust_ts_bigint_number(${borrow(arg!, ctx)})`;
  if (call.kind === "text") {
    const object = (e.callee as Expr & { kind: "MemberExpr" }).object;
    const n = known(object), code = n === undefined ? wrap(object, ctx, ATOM) : value(n);
    if (!arg) return `${code}.to_string()`;
    if (!isInt(inferType(arg, ctx))) fail("the radix is an integer from 2 to 36", arg.pos);
    if (arg.kind === "Literal" && (Number(arg.value) < 2 || Number(arg.value) > 36)) fail("the radix is an integer from 2 to 36", arg.pos);
    return `${code}.to_str_radix(${arg.kind === "Literal" ? emitExpr(arg, ctx) : `${wrap(arg, ctx, UNARY)} as u32`})`;
  }
  if (call.kind === "wrap") {
    if (!arg || !second || e.args.length !== 2 || !isInt(inferType(arg, ctx)) || !isBigInt(inferType(second, ctx)))
      fail("expected BigInt.asIntN(bits, big)", e.pos);
    const bits = arg.kind === "Literal" ? emitExpr(arg, ctx) : `${wrap(arg, ctx, UNARY)} as u32`;
    return `crate::rust_ts_bigint_wrap(${bits}, ${borrow(second, ctx)}, ${(e.callee as Expr & { kind: "MemberExpr" }).property === "asIntN"})`;
  }
  if (!arg || e.args.length !== 1) return fail("BigInt expects one value", e.pos);
  const t = inferType(arg, ctx);
  if (isBigInt(t)) return `${wrap(arg, ctx, ATOM)}.clone()`;
  if (isInt(t) || t.name === "bool") return `${NAME}::from(${arg.kind === "Literal" || t.name !== "bool" ? "" : "u8::from("}${emitExpr(arg, ctx)}${arg.kind === "Literal" || t.name !== "bool" ? "" : ")"})`;
  const caught = catches(e, ctx);
  if (isFloat(t) && caught) return propagate(`crate::rust_ts_try_double(${emitExpr(arg, ctx)}, crate::rust_ts_double)`, e, ctx);
  if (isFloat(t)) return `crate::rust_ts_bigint_double(${emitExpr(arg, ctx)})`;
  if (isString(t)) {
    const text = arg.kind === "Literal" ? JSON.stringify(String(arg.value)) : `${lent(arg, ctx) ? "" : "&"}${wrap(arg, ctx, UNARY)}`;
    return caught ? propagate(`crate::rust_ts_try_bigint(${text})`, e, ctx) : `crate::rust_ts_bigint(${text})`;
  }
  return fail(isKnown(t) ? "BigInt converts a number, a boolean or a string" : "BigInt needs a value of a known type", arg.pos);
}

/** The argument of `view.setBigInt64(offset, big)`, reduced to 64 bits. */
export const bigIntBits = (e: Expr, name: string, ctx: Ctx): string => {
  if (!isBigInt(inferType(e, ctx))) fail("binary write requires a bigint", e.pos, "BigInt(n)");
  const n = known(e);
  if (n !== undefined) return `${name === "u64" ? BigInt.asUintN(64, n) : BigInt.asIntN(64, n)}${name}`;
  return `<${name} as std::convert::TryFrom<_>>::try_from(crate::rust_ts_bigint_wrap(64, ${borrow(e, ctx)}, ${name === "i64"})).unwrap()`;
};

export const fromBits = (code: string): string => `${NAME}::from(${code})`;

export const usesBigInt = (rust: string, ctx: Ctx): boolean => (/\bBigInt\b/.test(rust) && !ctx.types.has("BigInt")) || rust.includes("num_bigint::") || /\brust_ts_(?:bigint|try_(?:bigint|double|divide|pow|shift)\b)/.test(rust);

const HELPERS: Record<string, string> = {
  rust_ts_bigint: `/** BigInt(text): decimal, or 0x, 0o and 0b digits; spaces around them are ignored. */
pub fn rust_ts_bigint(text: &str) -> BigInt {
    let digits = text.trim();
    let radix = match digits.get(..2) {
        Some("0x") | Some("0X") => 16,
        Some("0o") | Some("0O") => 8,
        Some("0b") | Some("0B") => 2,
        _ => 10,
    };
    let body = if radix == 10 { digits } else { &digits[2..] };
    if digits.is_empty() {
        return BigInt::from(0);
    }
    // num-bigint would accept 1_000 and 0x-5.
    let unsigned = if radix == 10 { body.strip_prefix(|c| c == '-' || c == '+').unwrap_or(body) } else { body };
    if unsigned.chars().all(|c| c.is_digit(radix)) {
        if let Some(value) = BigInt::parse_bytes(body.as_bytes(), radix) {
            return value;
        }
    }
    panic!("SyntaxError: Cannot convert {text} to a BigInt")
}`,
  rust_ts_bigint_double: `/** BigInt(x): only an integer has a value. */
pub fn rust_ts_bigint_double(x: f64) -> BigInt {
    if !x.is_finite() || x.fract() != 0.0 {
        panic!("RangeError: The number {x} cannot be converted to a BigInt because it is not an integer");
    }
    format!("{x:.0}").parse().unwrap()
}`,
  rust_ts_bigint_number: `/** Number(big): the nearest double, Infinity beyond the largest one. */
pub fn rust_ts_bigint_number(x: &BigInt) -> f64 {
    x.to_string().parse().unwrap()
}`,
  rust_ts_bigint_exponent: `/** The exponent of **. */
pub fn rust_ts_bigint_exponent(x: &BigInt) -> u32 {
    if x < &BigInt::from(0) {
        panic!("RangeError: Exponent must be non-negative");
    }
    u32::try_from(x).expect("RangeError: Maximum BigInt size exceeded")
}`,
  rust_ts_bigint_shift: `/** x << by and x >> by: a negative distance shifts the other way. */
pub fn rust_ts_bigint_shift(x: &BigInt, by: &BigInt, left: bool) -> BigInt {
    let left = left == (by >= &BigInt::from(0));
    match u32::try_from(by.magnitude()) {
        Ok(n) if left => x << n,
        Ok(n) => x >> n,
        Err(_) if !left => BigInt::from(if x < &BigInt::from(0) { -1 } else { 0 }),
        Err(_) if x == &BigInt::from(0) => BigInt::from(0),
        Err(_) => panic!("RangeError: Maximum BigInt size exceeded"),
    }
}`,
  rust_ts_bigint_wrap: `/** BigInt.asIntN(bits, x) and BigInt.asUintN(bits, x): the low bits, with or without a sign. */
pub fn rust_ts_bigint_wrap(bits: u32, x: &BigInt, signed: bool) -> BigInt {
    let size = BigInt::from(1) << bits;
    let mut low = x & (&size - 1);
    if signed && bits > 0 && low >= &size >> 1 {
        low -= size;
    }
    low
}`,
};

/** The helpers above, for a try: their name there, and the type that they give. */
const CAUGHT: Record<string, [string, string]> = { rust_ts_try_bigint: ["rust_ts_bigint", "BigInt"] };

const TESTED: Record<string, string> = {
  rust_ts_try_double: `/** BigInt(x): only an integer has a value. */
pub fn rust_ts_try_double<D: std::fmt::Display>(x: f64, shown: impl Fn(f64) -> D) -> Result<BigInt, RustTsError> {
    if !x.is_finite() || x.fract() != 0.0 {
        let message = format!("The number {} cannot be converted to a BigInt because it is not an integer", shown(x));
        return Err(RustTsError::new("RangeError", message));
    }
    Ok(format!("{x:.0}").parse().unwrap())
}`,
  rust_ts_try_divide: `/** a / b, or the rest of the division. */
pub fn rust_ts_try_divide(a: &BigInt, b: &BigInt, rest: bool) -> Result<BigInt, RustTsError> {
    if b == &BigInt::from(0) {
        return Err(RustTsError::new("RangeError", "Division by zero".to_string()));
    }
    Ok(if rest { a % b } else { a / b })
}`,
  rust_ts_try_pow: `/** a ** b: JavaScript stops at 2 ** 30 bits. */
pub fn rust_ts_try_pow(a: &BigInt, b: &BigInt) -> Result<BigInt, RustTsError> {
    if b < &BigInt::from(0) {
        return Err(RustTsError::new("RangeError", "Exponent must be non-negative".to_string()));
    }
    // 0, 1 and -1 stay small.
    if a.bits() <= 1 {
        let exponent = if b == &BigInt::from(0) { 0 } else if b.bit(0) { 1 } else { 2 };
        return Ok(a.pow(exponent));
    }
    match u32::try_from(b) {
        Ok(n) if (a.bits() - 1).saturating_mul(u64::from(n)) < 1 << 30 => Ok(a.pow(n)),
        _ => Err(RustTsError::new("RangeError", "Maximum BigInt size exceeded".to_string())),
    }
}`,
  rust_ts_try_shift: `/** a << by and a >> by: a negative distance shifts the other way. */
pub fn rust_ts_try_shift(a: &BigInt, by: &BigInt, left: bool) -> Result<BigInt, RustTsError> {
    let zero = BigInt::from(0);
    let left = left == (by >= &zero);
    match u32::try_from(by.magnitude()) {
        _ if a == &zero => Ok(zero),
        Ok(n) if !left => Ok(a >> n),
        Ok(n) if a.bits() + u64::from(n) <= 1 << 30 => Ok(a << n),
        Err(_) if !left => Ok(BigInt::from(if a < &zero { -1 } else { 0 })),
        _ => Err(RustTsError::new("RangeError", "Maximum BigInt size exceeded".to_string())),
    }
}`,
};

/** rust_ts/bigints.rs: the conversions that the program uses. */
export function bigIntRuntime(rust: string): string | undefined {
  const used = Object.keys(HELPERS).filter(name => new RegExp(`\\b${name}\\b`).test(rust));
  // The form for a try gives the error instead of ending the program.
  const code = used.map(name => HELPERS[name]!);
  for (const [name, [plain, ret]] of Object.entries(CAUGHT)) {
    if (!new RegExp(`\\b${name}\\b`).test(rust)) continue;
    const [doc, ...rest] = HELPERS[plain]!.split("\n");
    code.push([doc!, rest.join("\n").replace(plain, name).replace(`-> ${ret} {`, `-> Result<${ret}, RustTsError> {`)
      .replace(/return (.*);/g, "return Ok($1);")
      .replace(/panic!\("(\w+): (.*)"\)/, 'Err(RustTsError::new("$1", format!("$2")))')].join("\n"));
  }
  for (const [name, text] of Object.entries(TESTED)) if (new RegExp(`\\b${name}\\b`).test(rust)) code.push(text);
  return code.length ? `use num_bigint::BigInt;\n${code.some(c => c.includes("RustTsError")) ? "use super::error::RustTsError;\n" : ""}\n${code.join("\n\n")}\n` : undefined;
}
