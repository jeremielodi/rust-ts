// The headers and the raw bodies of an Express reply, for expr.ts:
//
//   res.set("Content-Type", "text/csv")      → res.set("Content-Type", "text/csv")   (adds charset=utf-8)
//   res.set({ "Content-Type": t, ... })      → res.set("Content-Type", &t).set(...)
//   res.setHeader("Content-Length", "3")     → res.set_header(...)                   (as given)
//   res.end(pdf)                             → res.end(&pdf)                         (a Buffer or a string)
//   res.send(pdf)                            → res.send_bytes(&pdf)                  (application/octet-stream)
//
// The runtime (express.ts) applies the Content-Type rules of Express: res.set adds the
// charset of text types, res.send and res.json set the charset to utf-8.

import type { CallExpr, Expr, MemberExpr } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { UNARY, inferType, rustStringLiteral, wrap, emitExpr } from "./expr.js";
import { isBytes, isNumeric, isString } from "./types.js";
import { emitCookie } from "./expressCookie.js";
import { emitSendStatus } from "./expressStatus.js";
import { emitDownload } from "./expressDownload.js";
import { emitRedirect } from "./expressRedirect.js";
import { emitSendFile } from "./expressStatic.js";

/** Methods that set a header and return the response, for chaining: not a reply. */
export const HEADER_METHODS = new Set(["set", "setHeader", "header", "type", "contentType", "attachment", "location", "cookie", "clearCookie", "append"]);
/** Methods of the response beyond status, json and send. */
export const REPLY_METHODS = ["set", "setHeader", "header", "end"];

/** A text argument: a literal as is, a value borrowed. Numbers become their text, as String(value). */
function text(arg: Expr, what: string, ctx: Ctx): string {
  if (arg.kind === "Literal" && arg.litKind === "string") return rustStringLiteral(String(arg.value));
  const t = inferType(arg, ctx);
  if (isNumeric(t)) return `&${wrap(arg, ctx, UNARY)}.to_string()`;
  if (!isString(t)) fail(`${what} is a string`, arg.pos);
  return "&" + wrap(arg, ctx, UNARY);
}

/** `res.set(...)`, `res.setHeader(...)`, `res.end(...)`, `res.send(buffer)`; undefined for the other calls. */
export function emitReplyCall(e: CallExpr, c: MemberExpr, ctx: Ctx): string | undefined {
  const method = c.property;
  if (method === "send" && e.args.length === 1 && isBytes(inferType(e.args[0]!, ctx)))
    return `${emitExpr(c.object, ctx)}.send_bytes(&${wrap(e.args[0]!, ctx, UNARY)})`;
  if (method === "sendFile") return emitSendFile(e, emitExpr(c.object, ctx), ctx);
  const download = emitDownload(e, method, c.object, ctx);
  if (download) return download;
  const redirect = emitRedirect(e, method, c.object, ctx);
  if (redirect) return redirect;
  const cookie = emitCookie(e, method, c.object, ctx);
  if (cookie) return cookie;
  const status = emitSendStatus(e, method, c.object, ctx);
  if (status) return status;
  if (!REPLY_METHODS.includes(method)) return undefined;
  if (e.typeArgs || e.awaited) fail(`res.${method} is not awaited`, e.pos);
  const recv = emitExpr(c.object, ctx);
  if (method === "end") {
    const [body] = e.args;
    if (e.args.length > 1) fail("res.end expects at most one body", e.pos, "res.end(buffer) or res.end(text)");
    if (!body) return `${recv}.end(b"")`;
    const t = inferType(body, ctx);
    if (isBytes(t)) return `${recv}.end(&${wrap(body, ctx, UNARY)})`;
    if (!isString(t)) fail("res.end expects a Buffer or a string", body.pos, "use res.json(value) for other values");
    return `${recv}.end(${body.kind === "Literal" ? `${rustStringLiteral(String(body.value))}.as_bytes()` : `${wrap(body, ctx, UNARY)}.as_bytes()`})`;
  }
  const rust = method === "setHeader" ? "set_header" : "set";
  // res.set({ "Content-Type": "text/csv", "Content-Disposition": ... }): one call per field.
  if (method !== "setHeader" && e.args.length === 1 && e.args[0]!.kind === "ObjectExpr") {
    const fields = e.args[0]!.fields;
    if (!fields.length) fail("res.set expects headers", e.pos);
    return recv + fields.map(f => `.${rust}(${rustStringLiteral(f.name)}, ${text(f.value, "a header value", ctx)})`).join("");
  }
  if (e.args.length !== 2) fail(`res.${method} expects a header name and its value`, e.pos, `res.${method}("Content-Type", "text/csv")`);
  const [name, value] = e.args as [Expr, Expr];
  if (name.kind !== "Literal" && !isString(inferType(name, ctx))) fail("a header name is a string", name.pos);
  return `${recv}.${rust}(${text(name, "a header name", ctx)}, ${text(value, "a header value", ctx)})`;
}
