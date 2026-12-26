// Numbers read from text, with the rules of JavaScript: a double, NaN when the text is not a number.
//   Number(text)              → crate::rust_ts_number(text)        "" and " " are 0, "0x1F" is 31, "1e3" is 1000, "12px" is NaN
//   parseFloat(text)          → crate::rust_ts_parse_float(text)   the number at the start: "12px" is 12
//   Number.parseInt(text, 16) → crate::rust_ts_parse_int(text, 16) the integer at the start, in a radix from 2 to 36
//   Number(process.env.PORT) || 3000                               NaN and 0 are false: || gives the default
//   Number(n), Number(flag), Number(date)                          an int as a double, 1 or 0, the time of the date
// An optional text that is absent gives NaN, as `undefined` does in JavaScript. The global
// parseInt keeps the Result of rust-ts (`parseInt("42").unwrap()`).

import type { CallExpr, Expr } from "../ast.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { ATOM, UNARY, inferType, wrap } from "./expr.js";
import { regexText } from "./regex.js";
import { DATE, F64, isFloat, isInt, isKnown, isString, renderType, type Ty } from "./types.js";

type Parse = "Number" | "parseFloat" | "parseInt";

function parse(e: CallExpr, ctx: Ctx): Parse | undefined {
  const c = e.callee;
  if (c.kind === "Identifier") {
    if (c.name === "Number" && ctx.unbound("Number")) return "Number";
    if (c.name === "parseFloat" && ctx.unbound("parseFloat") && !ctx.fns.has("parseFloat")) return "parseFloat";
    return undefined;
  }
  if (c.kind !== "MemberExpr" || c.object.kind !== "Identifier" || c.object.name !== "Number" || !ctx.unbound("Number")) return undefined;
  return c.property === "parseFloat" || c.property === "parseInt" ? c.property : undefined;
}

export function numberParseSig(e: CallExpr, ctx: Ctx): FnSig | undefined {
  return parse(e, ctx) ? { params: [], ret: F64 } : undefined;
}

const inner = (t: Ty): Ty | undefined => (t.name === "Option" ? t.args[0] : undefined);

/** The text argument, or the code that gives NaN when an optional text is absent. */
function fromText(arg: Expr, ctx: Ctx, call: (text: string) => string): string | undefined {
  const t = inferType(arg, ctx);
  if (isString(t)) return call(regexText(arg, ctx));
  const opt = inner(t);
  if (opt && isString(opt)) return `${wrap(arg, ctx, ATOM)}.as_deref().map_or(f64::NAN, |text| ${call("text")})`;
  return undefined;
}

export function emitNumberParse(e: CallExpr, ctx: Ctx): string | undefined {
  const kind = parse(e, ctx);
  if (!kind) return undefined;
  const [arg, radix] = e.args;
  const name = kind === "Number" ? "Number" : `${e.callee.kind === "MemberExpr" ? "Number." : ""}${kind}`;
  if (kind === "Number") {
    if (!arg) return "0.0";
    if (e.args.length > 1) fail("Number takes one value", e.args[1]!.pos);
    const text = fromText(arg, ctx, t => `crate::rust_ts_number(${t})`);
    if (text) return text;
    const t = inferType(arg, ctx);
    if (isFloat(t)) return wrap(arg, ctx, ATOM);
    if (isInt(t)) return `${wrap(arg, ctx, UNARY)} as f64`;
    if (t.name === "bool") return `f64::from(u8::from(${wrap(arg, ctx, ATOM)}))`;
    if (t.name === DATE.name) return `${wrap(arg, ctx, ATOM)}.get_time()`;
    const opt = inner(t);
    if (opt && (isInt(opt) || isFloat(opt))) return `${wrap(arg, ctx, ATOM)}.map_or(f64::NAN, |value| value as f64)`;
    if (isKnown(t)) fail(`Number converts a string, a number, a boolean or a date, not \`${renderType(t)}\``, arg.pos);
    return fail("Number needs a value of a known type", arg.pos);
  }
  if (!arg) fail(`${name} expects a string`, e.pos);
  if (e.args.length > (kind === "parseInt" ? 2 : 1)) fail(`wrong number of arguments for ${name}`, e.pos);
  let base = "0";
  if (radix) {
    if (!isInt(inferType(radix, ctx))) fail("the radix must be an integer", radix.pos);
    base = wrap(radix, ctx, UNARY);
  }
  const call = (text: string) => kind === "parseInt" ? `crate::rust_ts_parse_int(${text}, ${base})` : `crate::rust_ts_parse_float(${text})`;
  const text = fromText(arg, ctx, call);
  if (text) return text;
  const t = inferType(arg, ctx);
  return fail(`${name} expects a string${isKnown(t) ? `, not \`${renderType(t)}\`` : ""}`, arg.pos,
    isInt(t) || isFloat(t) ? "the value already is a number: Math.trunc(x) or x" : undefined);
}

const NUMBER_RUNTIME = String.raw`
/// \s of JavaScript, which Number and parseFloat skip around the number.
fn number_space(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{B}' | '\u{C}' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'..='\u{200A}'
        | '\u{2028}' | '\u{2029}' | '\u{202F}' | '\u{205F}' | '\u{3000}' | '\u{FEFF}')
}

/// The length of the decimal number at the start: digits, a point, digits, an exponent.
fn decimal_length(s: &[u8]) -> usize {
    let digits = |from: usize| s[from..].iter().take_while(|b| b.is_ascii_digit()).count();
    let whole = digits(0);
    let mut end = whole;
    let mut fraction = 0;
    if s.get(end) == Some(&b'.') {
        fraction = digits(end + 1);
        if whole + fraction > 0 { end += 1 + fraction; }
    }
    if whole + fraction == 0 { return 0; }
    if matches!(s.get(end), Some(b'e' | b'E')) {
        let sign = usize::from(matches!(s.get(end + 1), Some(b'+' | b'-')));
        let exponent = digits(end + 1 + sign);
        if exponent > 0 { end += 1 + sign + exponent; }
    }
    end
}

/// The value of digits in a radix, as V8 computes it: rounded to the nearest double in
/// radix 10 and in the powers of 2; in the other radixes, parts of 32 bits added up as doubles
/// (an approximation that the standard allows past 2^53).
fn radix_value(digits: &str, radix: u32) -> f64 {
    if radix == 10 { return digits.parse().unwrap_or(f64::NAN); }
    let values = digits.chars().map(|c| c.to_digit(radix).unwrap() as u128);
    if radix.is_power_of_two() {
        let bits = radix.trailing_zeros() as i32;
        let (mut acc, mut exponent, mut sticky) = (0u128, 0i32, false);
        for d in values {
            if acc >> 120 == 0 {
                acc = (acc << bits) | d;
            } else {
                exponent = exponent.saturating_add(bits);
                sticky |= d != 0;
            }
        }
        let size = 128 - acc.leading_zeros() as i32;
        if size <= 64 && !sticky { return acc as f64; }
        let shift = (size - 64).max(0);
        let lost = shift > 0 && acc & ((1u128 << shift) - 1) != 0;
        let mantissa = (acc >> shift) as u64 | u64::from(lost || sticky);
        return mantissa as f64 * 2f64.powi(shift.saturating_add(exponent).min(2000));
    }
    let limit = u32::MAX / 36;
    // V8 skips the leading zeros, which would move the parts.
    let digits: Vec<u32> = values.map(|d| d as u32).skip_while(|&d| d == 0).collect();
    let (mut result, mut i) = (0.0f64, 0);
    while i < digits.len() {
        let (mut part, mut multiplier) = (0u32, 1u32);
        while i < digits.len() {
            let m = multiplier * radix;
            if m > limit { break; }
            part = part * radix + digits[i];
            multiplier = m;
            i += 1;
        }
        result = result * multiplier as f64 + part as f64;
    }
    result
}

/// ${"`Number(text)`"}: the whole text, spaces around it aside, is a number; "" is 0.
#[allow(dead_code)]
pub fn rust_ts_number(text: &str) -> f64 {
    let s = text.trim_matches(number_space);
    let b = s.as_bytes();
    if b.is_empty() { return 0.0; }
    if b.len() > 2 && b[0] == b'0' {
        let radix = match b[1] { b'x' | b'X' => 16, b'o' | b'O' => 8, b'b' | b'B' => 2, _ => 0 };
        if radix != 0 {
            let digits = &s[2..];
            return if digits.chars().all(|c| c.is_digit(radix)) { radix_value(digits, radix) } else { f64::NAN };
        }
    }
    let unsigned = if matches!(b[0], b'+' | b'-') { &s[1..] } else { s };
    if unsigned == "Infinity" { return if b[0] == b'-' { f64::NEG_INFINITY } else { f64::INFINITY }; }
    if !unsigned.is_empty() && decimal_length(unsigned.as_bytes()) == unsigned.len() { s.parse().unwrap_or(f64::NAN) } else { f64::NAN }
}

/// ${"`parseFloat(text)`"}: the decimal number at the start of the text.
#[allow(dead_code)]
pub fn rust_ts_parse_float(text: &str) -> f64 {
    let s = text.trim_start_matches(number_space);
    let sign = usize::from(s.starts_with(['+', '-']));
    if s[sign..].starts_with("Infinity") { return if s.starts_with('-') { f64::NEG_INFINITY } else { f64::INFINITY }; }
    match decimal_length(&s.as_bytes()[sign..]) {
        0 => f64::NAN,
        n => s[..sign + n].parse().unwrap_or(f64::NAN),
    }
}

/// ${"`Number.parseInt(text, radix)`"}: the integer at the start of the text; radix 0 is 10, or 16 after 0x.
#[allow(dead_code)]
pub fn rust_ts_parse_int(text: &str, radix: i32) -> f64 {
    let s = text.trim_start_matches(number_space);
    let negative = s.starts_with('-');
    let mut s = s.strip_prefix(['+', '-']).unwrap_or(s);
    let mut radix = radix;
    let mut strip = true;
    if radix != 0 {
        if !(2..=36).contains(&radix) { return f64::NAN; }
        strip = radix == 16;
    } else {
        radix = 10;
    }
    if strip && (s.starts_with("0x") || s.starts_with("0X")) {
        s = &s[2..];
        radix = 16;
    }
    let end = s.find(|c: char| !c.is_digit(radix as u32)).unwrap_or(s.len());
    if end == 0 { return f64::NAN; }
    let value = radix_value(&s[..end], radix as u32);
    if negative { -value } else { value }
}
`;

/** `rust_ts/number.rs`, when the program reads numbers from text. */
export function numberParseRuntime(rust: string): string | undefined {
  return /\brust_ts_(number|parse_float|parse_int)\b/.test(rust) ? NUMBER_RUNTIME : undefined;
}
