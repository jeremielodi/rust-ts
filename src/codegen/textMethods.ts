// The string methods that build a text from another one, with the results of JavaScript.
//
//   s.replace("a", "b")       →  s.replacen("a", "b", 1): only the first match
//   s.replaceAll("a", "b")    →  s.replace("a", "b")
//   s.replace(a, b)           →  crate::rust_ts_replace(&s, &a, &b): `$&`, `$$`... in b are read
//   s.padStart(5, "0")        →  crate::rust_ts_pad_start(&s, 5, "0")
//   s.repeat(n)               →  s.repeat(usize::try_from(n)...)
//
// A regular expression as the first argument of replace is handled by regex.ts.
import type { ArrowExpr, CallExpr, Expr, MemberExpr } from "../ast.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { emitClosure, emitExpr, inferType, UNARY, wrap } from "./expr.js";
import { regexText } from "./regex.js";
import { emitNormalize } from "./normalize.js";
import { I32, isInt, isKnown, isString, renderType, STRING, ty, type Ty } from "./types.js";

const BUILDERS = new Set(["replace", "replaceAll", "padStart", "padEnd", "repeat", "trimStart", "trimEnd", "normalize"]);

/** The result is a string; the arguments are read, never moved. */
export function textMethodSig(e: CallExpr, c: MemberExpr, t: Ty, ctx: Ctx): FnSig | undefined {
  if (!isString(t) || !BUILDERS.has(c.property)) return undefined;
  return { params: e.args.map((a, i) => ({ name: "arg" + i, ty: inferType(a, ctx), mode: "ref" as const })), ret: STRING };
}

export function emitTextMethod(e: CallExpr, c: MemberExpr, recv: string, ctx: Ctx): string | undefined {
  switch (c.property) {
    case "replace": case "replaceAll": return replace(e, c, recv, ctx);
    case "padStart": case "padEnd": return pad(e, c, ctx);
    case "repeat": return repeat(e, recv, ctx);
    case "normalize": return emitNormalize(e, c, ctx);
    case "trimStart": case "trimEnd":
      if (e.args.length) fail(`${c.property} takes no argument`, e.pos);
      return `${recv}.${c.property === "trimStart" ? "trim_start" : "trim_end"}().to_string()`;
    case "toString": return undefined;
  }
  return fail(`\`string\` has no method \`${c.property}\` in rust-ts`, c.pos);
}

function replace(e: CallExpr, c: MemberExpr, recv: string, ctx: Ctx): string {
  const [from, to] = e.args;
  if (!from || !to || e.args.length !== 2) return fail(`${c.property} takes the text to find and its replacement`, e.pos, `s.${c.property}("a", "b")`);
  if (to.kind === "ArrowExpr") return replaceWith(c, from, to, ctx);
  for (const arg of [from, to]) {
    const t = inferType(arg, ctx);
    if (!isString(t)) fail(`${c.property} expects two strings${isKnown(t) ? `, not \`${renderType(t)}\`` : ""}`, arg.pos);
  }
  const all = c.property === "replaceAll";
  // `$` has a meaning in the replacement: `$&` is the text that was found.
  if (to.kind === "Literal" && !String(to.value).includes("$"))
    return `${recv}.${all ? "replace" : "replacen"}(${regexText(from, ctx)}, ${regexText(to, ctx)}${all ? "" : ", 1"})`;
  return `crate::rust_ts_replace${all ? "_all" : ""}(${regexText(c.object, ctx)}, ${regexText(from, ctx)}, ${regexText(to, ctx)})`;
}

/** s.replace("a", (match, offset, text) => ...): the function gives the text of each match. */
function replaceWith(c: MemberExpr, from: Expr, change: ArrowExpr, ctx: Ctx): string {
  if (!isString(inferType(from, ctx))) fail(`${c.property} expects a string`, from.pos);
  if (change.params.length > 3) fail(`the function of ${c.property} takes the match, its position and the text`, change.pos);
  const closure = emitClosure(change, ctx, ty("Fn", STRING, I32, STRING, STRING));
  const matches = `text.match_indices(from)${c.property === "replace" ? ".take(1)" : ""}`;
  return `{
    let (text, from, change) = (${regexText(c.object, ctx)}, ${regexText(from, ctx)}, &mut ${closure.split("\n").join("\n    ")});
    let (mut out, mut end) = (String::new(), 0);
    for (at, found) in ${matches} {
        out.push_str(&text[end..at]);
        out.push_str(&change(found, ${change.params[1] ? "text[..at].encode_utf16().count() as i32" : "0"}, text));
        end = at + found.len();
    }
    out + &text[end..]
}`;
}

/** The parameters of the function given to replace, when the pattern is a text. */
export function textCallbackTypes(e: CallExpr, ctx: Ctx): Ty[] | undefined {
  const c = e.callee;
  if (c.kind !== "MemberExpr" || (c.property !== "replace" && c.property !== "replaceAll") || !isString(inferType(c.object, ctx))) return undefined;
  return [STRING, I32, STRING];
}

function pad(e: CallExpr, c: MemberExpr, ctx: Ctx): string {
  const [length, fill] = e.args;
  if (!length || e.args.length > 2 || !isInt(inferType(length, ctx))) return fail(`${c.property} takes a length, an integer, and a text`, e.pos, `s.${c.property}(5, "0")`);
  if (fill && !isString(inferType(fill, ctx))) fail(`${c.property} fills with a string`, fill.pos);
  const size = length.kind === "Literal" ? emitExpr(length, ctx) : wrap(length, ctx, UNARY) + " as i64";
  return `crate::rust_ts_pad_${c.property === "padStart" ? "start" : "end"}(${regexText(c.object, ctx)}, ${size}, ${fill ? regexText(fill, ctx) : '" "'})`;
}

function repeat(e: CallExpr, recv: string, ctx: Ctx): string {
  const [count] = e.args;
  if (!count || e.args.length !== 1 || !isInt(inferType(count, ctx))) return fail("repeat takes a number of times, an integer", e.pos, "s.repeat(3)");
  if (count.kind === "Literal") return `${recv}.repeat(${emitExpr(count, ctx)})`;
  return `${recv}.repeat(<usize as std::convert::TryFrom<_>>::try_from(${emitExpr(count, ctx)}).expect("Invalid count value"))`;
}

const REPLACE = `/// Replaces up to \`count\` matches. In the replacement, \`$$\` is a dollar, \`$&\` the text found,
/// and \`$\` followed by a backquote or a quote the text before or after it, as in JavaScript.
fn replace_matches(text: &str, from: &str, to: &str, count: usize) -> String {
    if !to.contains('$') {
        return text.replacen(from, to, count);
    }
    let mut out = String::with_capacity(text.len());
    let mut end = 0;
    for (at, found) in text.match_indices(from).take(count) {
        out.push_str(&text[end..at]);
        end = at + found.len();
        let mut rest = to;
        while let Some(i) = rest.find('$') {
            out.push_str(&rest[..i]);
            let value = match rest.as_bytes().get(i + 1) {
                Some(b'$') => Some("$"),
                Some(b'&') => Some(found),
                Some(b'\`') => Some(&text[..at]),
                Some(b'\\'') => Some(&text[end..]),
                _ => None,
            };
            out.push_str(value.unwrap_or("$"));
            rest = &rest[i + if value.is_some() { 2 } else { 1 }..];
        }
        out.push_str(rest);
    }
    out.push_str(&text[end..]);
    out
}`;

const PADDING = `/// The text that brings \`text\` to \`length\` UTF-16 units: \`fill\`, repeated and cut.
fn padding(text: &str, length: i64, fill: &str) -> String {
    let missing = (length - text.encode_utf16().count() as i64).max(0) as usize;
    if fill.is_ascii() {
        return fill.chars().cycle().take(missing).collect();
    }
    let units: Vec<u16> = fill.encode_utf16().cycle().take(missing).collect();
    String::from_utf16_lossy(&units)
}`;

/** The functions of rust_ts/text.rs that the program calls. */
export function textRuntime(rust: string): string | undefined {
  const used = (name: string) => new RegExp(`\\b${name}\\b`).test(rust);
  const parts: string[] = [];
  const first = used("rust_ts_replace"), all = used("rust_ts_replace_all");
  if (first) parts.push(`/// text.replace(from, to): the first match.
pub fn rust_ts_replace(text: &str, from: &str, to: &str) -> String {
    replace_matches(text, from, to, 1)
}`);
  if (all) parts.push(`/// text.replaceAll(from, to): every match.
pub fn rust_ts_replace_all(text: &str, from: &str, to: &str) -> String {
    replace_matches(text, from, to, usize::MAX)
}`);
  if (first || all) parts.push(REPLACE);
  const start = used("rust_ts_pad_start"), end = used("rust_ts_pad_end");
  if (start) parts.push(`/// text.padStart(length, fill).
pub fn rust_ts_pad_start(text: &str, length: i64, fill: &str) -> String {
    padding(text, length, fill) + text
}`);
  if (end) parts.push(`/// text.padEnd(length, fill).
pub fn rust_ts_pad_end(text: &str, length: i64, fill: &str) -> String {
    text.to_string() + &padding(text, length, fill)
}`);
  if (start || end) parts.push(PADDING);
  return parts.length ? parts.join("\n\n") : undefined;
}
