// A double printed as JavaScript prints it. Rust writes 1e21 and 1e-7 in full, `inf`, and may end
// a number of 16 or 17 digits with another digit.
//
//   console.log(x)     →  println!("{}", crate::rust_ts_double(x))        -0 is shown as -0
//   `${x}`, String(x)  →  format!("{}", crate::rust_ts_double_text(x))    -0 gives 0

import type { Expr } from "../ast.js";
import type { Ctx } from "./context.js";
import { emitExpr, inferType, wrap, ATOM } from "./expr.js";
import type { Ty } from "./types.js";

const isInteger = (t: Ty) => /^[iu](8|16|32)$/.test(t.name);

/** True when Rust writes every value of this expression as JavaScript does: `n as double` of an int. */
function plain(e: Expr, ctx: Ctx): boolean {
  return e.kind === "CastExpr" && isInteger(inferType(e.value, ctx));
}

/** The printed form of a double; undefined for another type. `printed`: an argument of console.log. */
export function shownDouble(e: Expr, t: Ty, printed: boolean, ctx: Ctx): string | undefined {
  // A program without the standard library has no support modules.
  if (t.name !== "f64" || ctx.plainDoubles || plain(e, ctx)) return undefined;
  return `crate::${doubleFunction(printed)}(${emitExpr(e, ctx)})`;
}

export const doubleFunction = (printed: boolean): string => printed ? "rust_ts_double" : "rust_ts_double_text";

/** `x.toString()` of a double. */
export function doubleToString(object: Expr, ctx: Ctx): string {
  return ctx.plainDoubles ? wrap(object, ctx, ATOM) + ".to_string()" : `crate::rust_ts_double_text(${emitExpr(object, ctx)}).to_string()`;
}

/** rust_ts/double.rs, when the program prints a double. */
export function doubleRuntime(rust: string): string | undefined {
  const shown = /\brust_ts_double\b/.test(rust), text = /\brust_ts_(?:double_text|radix_double|json_text|json_lines)\b/.test(rust);
  if (!shown && !text) return undefined;
  return `/** A number written with the digits and the exponent of JavaScript. */
#[derive(Clone, Copy)]
pub struct RustTsDouble(f64);
${shown ? `
/** console.log(x): -0 is shown with its sign. */
pub fn rust_ts_double(x: f64) -> RustTsDouble {
    RustTsDouble(x)
}
` : ""}${text ? `
/** \`\${x}\`, String(x) and x.toString(): -0 gives 0. */
pub fn rust_ts_double_text(x: f64) -> RustTsDouble {
    RustTsDouble(if x == 0.0 { 0.0 } else { x })
}
` : ""}
impl std::fmt::Display for RustTsDouble {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let x = self.0;
        let size = x.abs();
        // Rust writes these numbers in the same way: they have at most 16 digits.
        if size == 0.0 || (size < 1e15 && x.fract() == 0.0) || ((1e-6..1e6).contains(&size) && (x * 1024.0).fract() == 0.0) {
            return write!(f, "{x}");
        }
        if !x.is_finite() {
            return f.write_str(if x.is_nan() { "NaN" } else if x > 0.0 { "Infinity" } else { "-Infinity" });
        }
        if (1e-6..1e21).contains(&size) && !halfway(x) {
            return write!(f, "{x}");
        }
        // The shortest digits: "-1.25e-7".
        let mut scientific = format!("{x:e}");
        let digits = scientific.split('e').next().map_or(0, |digits| digits.bytes().filter(u8::is_ascii_digit).count());
        // Between two forms of the same length, JavaScript takes the nearest one, then the even digit.
        let nearest = format!("{x:.*e}", digits - 1);
        if nearest.parse() == Ok(x) {
            scientific = nearest;
        }
        let (digits, exponent) = scientific.split_once('e').unwrap_or((&scientific, "0"));
        let exponent: i32 = exponent.parse().unwrap_or(0);
        if exponent >= 21 {
            return write!(f, "{digits}e+{exponent}");
        }
        if exponent < -6 {
            return write!(f, "{digits}e{exponent}");
        }
        let (sign, digits) = digits.strip_prefix('-').map_or(("", digits), |digits| ("-", digits));
        let digits = digits.replace('.', "");
        f.write_str(sign)?;
        if exponent < 0 {
            return write!(f, "0.{}{digits}", "0".repeat((-exponent - 1) as usize));
        }
        let whole = exponent as usize + 1;
        if digits.len() <= whole {
            return write!(f, "{digits}{}", "0".repeat(whole - digits.len()));
        }
        write!(f, "{}.{}", &digits[..whole], &digits[whole..])
    }
}

/** Few enough binary decimals to stand exactly between two numbers of 16 or 17 digits. */
fn halfway(x: f64) -> bool {
    (x * 67_108_864.0).fract() == 0.0
}`;
}
