// encodeURIComponent(text) → crate::rust_ts_encode_uri_component(text): the UTF-8 bytes of
// the text as %XX, except the characters JavaScript keeps (A-Z a-z 0-9 - _ . ! ~ * ' ( )).
// Used for the file names of Content-Disposition headers.

import type { CallExpr } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { asStr, inferType, rustStringLiteral, UNARY, wrap } from "./expr.js";
import { isString } from "./types.js";

export const URI_FUNCTIONS = new Set(["encodeURIComponent"]);

export function emitUriCall(e: CallExpr, ctx: Ctx): string {
  const [text] = e.args;
  if (!text || e.args.length !== 1 || !isString(inferType(text, ctx))) fail("encodeURIComponent expects one string", e.pos);
  const arg = text.kind === "Literal" ? rustStringLiteral(String(text.value)) : asStr(text, wrap(text, ctx, UNARY), ctx);
  return `crate::rust_ts_encode_uri_component(${arg})`;
}

export function uriRuntime(rust: string): string | undefined {
  if (!/\brust_ts_encode_uri_component\b/.test(rust)) return undefined;
  return `/// encodeURIComponent: the UTF-8 bytes as %XX, except A-Z a-z 0-9 - _ . ! ~ * ' ( ).
pub fn rust_ts_encode_uri_component(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}`;
}
