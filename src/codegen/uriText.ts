// decodeURIComponent, decodeURI and encodeURI, with the characters and the errors of JavaScript:
//   decodeURIComponent(text)  →  crate::rust_ts_decode_uri(text, "")
// A % that is not followed by two hexadecimal digits, or bytes that are not UTF-8, give
// "URIError: URI malformed": a try catches it, elsewhere the program stops with it.
import type { CallExpr, Expr } from "../ast.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { catches, propagate } from "./errors.js";
import { asStr, inferType, rustStringLiteral, UNARY, wrap } from "./expr.js";
import { STRING, isString } from "./types.js";

/** The characters that encodeURI and decodeURI leave as they are. */
const RESERVED = ";/?:@&=+$,#";
const FUNCTIONS: Record<string, string> = { decodeURIComponent: "", decodeURI: RESERVED, encodeURI: RESERVED };

function uriFunction(e: Expr, ctx: Ctx): string | undefined {
  const name = e.kind === "CallExpr" && e.callee.kind === "Identifier" ? e.callee.name : "";
  return Object.hasOwn(FUNCTIONS, name) && ctx.unbound(name) ? name : undefined;
}

export const uriTextSig = (e: CallExpr, ctx: Ctx): FnSig | undefined => uriFunction(e, ctx) ? { params: [], ret: STRING } : undefined;

/** The call can throw a URIError. */
export const uriFails = (e: Expr, ctx: Ctx): boolean => !!uriFunction(e, ctx)?.startsWith("decode");

export function emitUriText(e: CallExpr, ctx: Ctx): string | undefined {
  const name = uriFunction(e, ctx);
  if (!name) return undefined;
  const [text] = e.args;
  if (!text || e.args.length !== 1 || !isString(inferType(text, ctx))) return fail(`${name} expects one string`, e.pos);
  const arg = text.kind === "Literal" ? rustStringLiteral(String(text.value)) : asStr(text, wrap(text, ctx, UNARY), ctx);
  const args = `(${arg}, "${FUNCTIONS[name]}")`;
  if (name === "encodeURI") return "crate::rust_ts_encode_uri" + args;
  return catches(e, ctx) ? propagate("crate::rust_ts_try_decode_uri" + args, e, ctx) : "crate::rust_ts_decode_uri" + args;
}

const body = (failure: string, done: string): string => `    let mut bytes = Vec::with_capacity(text.len());
    let mut rest = text.as_bytes();
    while let Some((&byte, after)) = rest.split_first() {
        rest = after;
        if byte != b'%' {
            bytes.push(byte);
            continue;
        }
        let digit = |at: usize| after.get(at).and_then(|&d| (d as char).to_digit(16));
        let value = match (digit(0), digit(1)) {
            (Some(high), Some(low)) => (high * 16 + low) as u8,
            _ => ${failure},
        };
        if kept.as_bytes().contains(&value) {
            bytes.push(byte);
            continue;
        }
        bytes.push(value);
        rest = &after[2..];
    }
    match String::from_utf8(bytes) {
        Ok(decoded) => ${done},
        Err(_) => ${failure.replace("return ", "")},
    }`;

const HELPERS: Record<string, string> = {
  rust_ts_encode_uri: `/// encodeURI: the UTF-8 bytes as %XX, except A-Z a-z 0-9 - _ . ! ~ * ' ( ) and the kept characters.
pub fn rust_ts_encode_uri(text: &str, kept: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) || kept.as_bytes().contains(&byte) {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{:02X}", byte));
        }
    }
    out
}`,
  rust_ts_decode_uri: `/// The text of the %XX bytes; the escapes of the kept characters stay as they are.
pub fn rust_ts_decode_uri(text: &str, kept: &str) -> String {
${body('panic!("URIError: URI malformed")', "decoded")}
}`,
  rust_ts_try_decode_uri: `/// The text of the %XX bytes, or the URIError that a try catches.
pub fn rust_ts_try_decode_uri(text: &str, kept: &str) -> Result<String, RustTsError> {
${body('return Err(RustTsError::new("URIError", "URI malformed".to_string()))', "Ok(decoded)")}
}`,
};

/** rust_ts/uri_text.rs */
export function uriTextRuntime(rust: string): string | undefined {
  const code = Object.keys(HELPERS).filter(name => new RegExp(`\\b${name}\\b`).test(rust)).map(name => HELPERS[name]!);
  return code.length ? `${code.some(c => c.includes("RustTsError")) ? "use super::error::RustTsError;\n\n" : ""}${code.join("\n\n")}\n` : undefined;
}
