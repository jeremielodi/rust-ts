// n.toString(16): a number written in another base, as JavaScript does.
//   n.toString(16)  →  crate::rust_ts_radix(i128::from(n), 16)
//   x.toString(2)   →  crate::rust_ts_radix_double(x, 2)
// A bigint has to_str_radix (bigInts.ts).
import type { CallExpr, Expr } from "../ast.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { catches, propagate } from "./errors.js";
import { doubleToString } from "./doubleText.js";
import { ATOM, emitExpr, inferType, wrap } from "./expr.js";
import { STRING, isFloat, isInt } from "./types.js";

function radixCall(e: Expr, ctx: Ctx): { object: Expr; radix: Expr } | undefined {
  if (e.kind !== "CallExpr" || e.callee.kind !== "MemberExpr" || e.callee.property !== "toString" || !e.args[0]) return undefined;
  const t = inferType(e.callee.object, ctx);
  return isInt(t) || isFloat(t) ? { object: e.callee.object, radix: e.args[0] } : undefined;
}

const literal = (e: Expr): number | undefined => e.kind === "Literal" && e.litKind === "number" ? Number(e.value) : undefined;

/** A base known only at run time can be out of range: a RangeError. */
export function radixFails(e: Expr, ctx: Ctx): boolean {
  const call = radixCall(e, ctx);
  return !!call && literal(call.radix) === undefined;
}

export const radixSig = (e: CallExpr, ctx: Ctx): FnSig | undefined => radixCall(e, ctx) ? { params: [], ret: STRING } : undefined;

export function emitRadix(e: CallExpr, ctx: Ctx): string | undefined {
  const call = radixCall(e, ctx);
  if (!call) return undefined;
  const { object, radix } = call, t = inferType(object, ctx), base = literal(radix), of = inferType(radix, ctx);
  if (ctx.plainDoubles) fail("toString(radix) needs the standard library", e.pos);
  if (e.args.length > 1) fail("toString takes one radix", e.pos);
  if (!isInt(of) || (base !== undefined && (base < 2 || base > 36))) fail("the radix is an integer from 2 to 36", radix.pos);
  // Base 10 is the ordinary text of the number.
  if (base === 10) return t.name === "f64" ? doubleToString(object, ctx) : `${object.kind === "Literal" ? emitExpr(object, ctx) : wrap(object, ctx, ATOM)}.to_string()`;
  const wide = (name: string) => ["isize", "usize", "u128"].includes(name);
  const whole = (x: Expr, name: string) => x.kind === "Literal" || name === "i128" ? emitExpr(x, ctx) : wide(name) ? `${wrap(x, ctx, ATOM)} as i128` : `i128::from(${emitExpr(x, ctx)})`;
  const value = isInt(t) ? whole(object, t.name) : t.name === "f32" ? `f64::from(${emitExpr(object, ctx)})` : emitExpr(object, ctx);
  const name = isInt(t) ? "rust_ts_radix" : "rust_ts_radix_double", args = `${value}, ${whole(radix, of.name)}`;
  return base === undefined && catches(e, ctx) ? `{ let radix = ${propagate(`crate::rust_ts_try_radix(${whole(radix, of.name)})`, e, ctx)}; crate::${name}(${value}, radix) }` : `crate::${name}(${args})`;
}

/** rust_ts/radix.rs */
export function radixRuntime(rust: string): string | undefined {
  if (!/\brust_ts_radix\b|\brust_ts_radix_double\b/.test(rust)) return undefined;
  const tried = /\brust_ts_try_radix\b/.test(rust), double = /\brust_ts_radix_double\b/.test(rust);
  return `const DIGITS: &[u8; 36] = b"0123456789abcdefghijklmnopqrstuvwxyz";

fn check(radix: i128) {
    if !(2..=36).contains(&radix) {
        panic!("toString() radix argument must be between 2 and 36");
    }
}
${tried ? `
/// The base of toString(radix), where a try catches its RangeError.
pub fn rust_ts_try_radix(radix: i128) -> Result<i128, super::error::RustTsError> {
    if (2..=36).contains(&radix) {
        Ok(radix)
    } else {
        Err(super::error::RustTsError::new("RangeError", "toString() radix argument must be between 2 and 36".to_string()))
    }
}
` : ""}
/// n.toString(radix)
#[allow(dead_code)]
pub fn rust_ts_radix(n: i128, radix: i128) -> String {
    check(radix);
    let (mut rest, base) = (n.unsigned_abs(), radix as u128);
    let mut digits = Vec::new();
    loop {
        digits.push(DIGITS[(rest % base) as usize]);
        rest /= base;
        if rest == 0 { break; }
    }
    if n < 0 {
        digits.push(b'-');
    }
    digits.into_iter().rev().map(char::from).collect()
}
${double ? `
/// x.toString(radix): the digits that JavaScript engines keep, enough to find the double again.
pub fn rust_ts_radix_double(x: f64, radix: i128) -> String {
    check(radix);
    if radix == 10 {
        return super::double::rust_ts_double_text(x).to_string();
    }
    if !x.is_finite() {
        return String::from(if x.is_nan() { "NaN" } else if x > 0.0 { "Infinity" } else { "-Infinity" });
    }
    let (size, base) = (x.abs(), radix as f64);
    let mut whole = size.floor();
    let mut rest = size - whole;
    let mut decimals: Vec<u8> = Vec::new();
    // Half the distance to the next double.
    let mut delta = (0.5 * (f64::from_bits(size.to_bits() + 1) - size)).max(f64::from_bits(1));
    if rest >= delta {
        loop {
            rest *= base;
            delta *= base;
            let digit = rest as u8;
            decimals.push(digit);
            rest -= f64::from(digit);
            if (rest > 0.5 || (rest == 0.5 && digit % 2 == 1)) && rest + delta > 1.0 {
                // Round up, with the carry.
                loop {
                    match decimals.pop() {
                        None => {
                            whole += 1.0;
                            break;
                        }
                        Some(digit) if i128::from(digit) + 1 < radix => {
                            decimals.push(digit + 1);
                            break;
                        }
                        Some(_) => {}
                    }
                }
                break;
            }
            if rest < delta { break; }
        }
    }
    let mut digits: Vec<u8> = Vec::new();
    // The digits beyond the 53 bits of a double are zeros.
    while whole / base >= 9007199254740992.0 {
        whole /= base;
        digits.push(b'0');
    }
    loop {
        let digit = whole % base;
        digits.push(DIGITS[digit as usize]);
        whole = (whole - digit) / base;
        if whole <= 0.0 { break; }
    }
    let mut text = String::from(if x < 0.0 { "-" } else { "" });
    text.extend(digits.into_iter().rev().map(char::from));
    if !decimals.is_empty() {
        text.push('.');
        text.extend(decimals.into_iter().map(|digit| char::from(DIGITS[usize::from(digit)])));
    }
    text
}
` : ""}`;
}
