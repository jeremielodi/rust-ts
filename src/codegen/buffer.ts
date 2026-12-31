import type { CallExpr, Expr, MemberExpr } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { ATOM, inferType, wrap } from "./expr.js";
import { BYTES, isBytes, isInt, isString } from "./types.js";
import { ENCODINGS, emitDecoded, emitEncoded, type Encoding } from "./base64.js";

export function bufferStatic(c: Expr, ctx: Ctx): boolean {
  return c.kind === "MemberExpr" && c.object.kind === "Identifier" &&
    c.object.name === "Buffer" && ctx.unbound("Buffer");
}

function encoding(arg: Expr | undefined, all: boolean): "utf8" | "hex" | Encoding {
  if (!arg) return "utf8";
  if (arg.kind === "Literal") {
    if (arg.value === "utf8" || arg.value === "utf-8") return "utf8";
    if (all && arg.value === "hex") return "hex";
    const other = ENCODINGS.find(name => name === arg.value);
    if (all && other) return other;
  }
  return fail(all ? "expected a literal utf8, hex, base64, base64url or latin1 encoding" : "expected a literal utf8 encoding", arg.pos);
}

export function emitBuffer(e: CallExpr, c: MemberExpr, ctx: Ctx): string {
  if (ctx.typeOnly.has("Buffer")) fail("Buffer was imported as a type only", c.pos);
  const [arg, enc] = e.args;
  if (c.property === "concat") {
    const list = arg && inferType(arg, ctx);
    if (!arg || enc || (arg.kind === "ArrayExpr" && !arg.items.length) || list!.name !== "Vec" || !isBytes(list!.args[0] ?? BYTES)) fail("Buffer.concat expects a list of Buffers", e.pos, "syntax: Buffer.concat([a, b])");
    return `${wrap(arg!, ctx, ATOM)}.concat()`;
  }
  if (c.property !== "from" && c.property !== "byteLength")
    fail("unsupported Buffer method " + c.property, c.pos);
  if (!arg || e.args.length > 2) fail("Buffer." + c.property + " expects a value and optional encoding", e.pos);
  if (c.property === "from" && !enc && arg.kind === "ArrayExpr" && !arg.items.length) return "Vec::<u8>::new()";
  const t = inferType(arg, ctx);
  const value = wrap(arg, ctx, ATOM);
  if (c.property === "byteLength") {
    if (!isString(t) && !isBytes(t)) fail("Buffer.byteLength expects a string or Buffer", arg.pos);
    encoding(enc, false);
    return `(${value}.len() as i32)`;
  }
  if (isString(t)) {
    const name = encoding(enc, true);
    if (name === "utf8") return `${value}.as_bytes().to_vec()`;
    if (name !== "hex") return emitDecoded(value, name);
    // Node stops at the first invalid pair, ignoring a final unmatched nibble.
    return `${value}.as_bytes().chunks_exact(2).map_while(|pair| {
    let high = (pair[0] as char).to_digit(16)?;
    let low = (pair[1] as char).to_digit(16)?;
    Some((high * 16 + low) as u8)
}).collect::<Vec<u8>>()`;
  }
  if (enc) fail("encoding is only supported for strings", enc.pos);
  if (isBytes(t)) return `${value}.to_vec()`;
  if (t.name === "Vec" && t.args[0] && isInt(t.args[0]))
    return `${value}.iter().map(|&byte| byte as u8).collect::<Vec<u8>>()`;
  return fail("Buffer.from expects a string, Buffer or integer array", arg.pos);
}

export function emitBufferString(e: CallExpr, recv: string): string {
  if (e.args.length > 1) fail("Buffer.toString accepts only an optional encoding", e.pos);
  const name = encoding(e.args[0], true);
  if (name === "utf8") return `String::from_utf8_lossy(&${recv}).into_owned()`;
  if (name !== "hex") return emitEncoded(recv, name);
  return `{
    use std::fmt::Write;
    let bytes = &${recv};
    let mut hex = String::with_capacity(bytes.len() * 2);
    for byte in bytes.iter() { write!(hex, "{byte:02x}").unwrap(); }
    hex
}`;
}
