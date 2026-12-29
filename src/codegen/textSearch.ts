// The string methods that read units or search from a position, counted in UTF-16 units.
//
//   s.charCodeAt(i)       →  crate::rust_ts_char_code(&s, i)       an index outside of the text stops the program
//   s.codePointAt(i)      →  crate::rust_ts_code_point(&s, i)      Option<i32>
//   s.substring(a, b)     →  crate::rust_ts_substring(&s, a, b)
//   s.indexOf(t, i)       →  crate::rust_ts_index_of(&s, &t, i)
//   s.startsWith(t, i)    →  crate::rust_ts_starts_with(&s, &t, i)
//   s.concat(a, b)        →  format!("{s}{a}{b}")
import type { CallExpr, Expr, MemberExpr } from "../ast.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { emitExpr, inferType, UNARY, wrap } from "./expr.js";
import { regexText } from "./regex.js";
import { BOOL, I32, isInt, isString, STRING, ty, type Ty } from "./types.js";

const RESULTS: Record<string, Ty> = { charCodeAt: I32, codePointAt: ty("Option", I32), substring: STRING, concat: STRING };
const POSITIONS: Record<string, [string, Ty]> = {
  indexOf: ["index_of", I32], lastIndexOf: ["last_index_of", I32],
  includes: ["includes", BOOL], startsWith: ["starts_with", BOOL], endsWith: ["ends_with", BOOL],
};

const handled = (e: CallExpr, c: MemberExpr): boolean =>
  Object.hasOwn(RESULTS, c.property) || (Object.hasOwn(POSITIONS, c.property) && e.args.length === 2);

/** The arguments are read, never moved. */
export function textSearchSig(e: CallExpr, c: MemberExpr, t: Ty, ctx: Ctx): FnSig | undefined {
  if (!isString(t) || !handled(e, c)) return undefined;
  return { params: e.args.map((a, i) => ({ name: "arg" + i, ty: inferType(a, ctx), mode: "ref" as const })), ret: RESULTS[c.property] ?? POSITIONS[c.property]![1] };
}

export function emitTextSearch(e: CallExpr, c: MemberExpr, ctx: Ctx): string | undefined {
  if (!handled(e, c)) return undefined;
  const text = () => regexText(c.object, ctx);
  const index = (a: Expr): string => {
    if (!isInt(inferType(a, ctx))) fail(`${c.property} expects an integer index`, a.pos);
    return a.kind === "Literal" ? emitExpr(a, ctx) : wrap(a, ctx, UNARY) + " as i64";
  };
  const count = (max: number, usage: string) => { if (e.args.length > max) fail(`too many arguments for ${c.property}`, e.pos, usage); };
  const [first, second] = e.args;
  switch (c.property) {
    case "charCodeAt": case "codePointAt":
      count(1, `s.${c.property}(0)`);
      return `crate::rust_ts_${c.property === "charCodeAt" ? "char_code" : "code_point"}(${text()}, ${first ? index(first) : "0"})`;
    case "substring":
      count(2, "s.substring(0, 3)");
      return `crate::rust_ts_substring(${text()}, ${first ? index(first) : "0"}, ${second ? index(second) : "i64::MAX"})`;
    case "concat":
      for (const a of e.args) if (!isString(inferType(a, ctx))) fail("concat expects strings", a.pos, "use a template: `${s}${value}`");
      return emitExpr({ kind: "TemplateExpr", head: "", spans: [c.object, ...e.args].map(expr => ({ expr, text: "" })), pos: e.pos }, ctx);
  }
  if (!isString(inferType(first!, ctx))) fail(`${c.property} expects a string`, first!.pos);
  return `crate::rust_ts_${POSITIONS[c.property]![0]}(${text()}, ${regexText(first!, ctx)}, ${index(second!)})`;
}

const RUNTIME: [string, string][] = [
  ["rust_ts_char_code", `/// text.charCodeAt(index): JavaScript gives NaN outside of the text, the program stops here.
pub fn rust_ts_char_code(text: &str, index: i64) -> i32 {
    let unit = <usize as std::convert::TryFrom<_>>::try_from(index).ok().and_then(|i| match text.is_ascii() {
        true => text.as_bytes().get(i).map(|b| u16::from(*b)),
        false => text.encode_utf16().nth(i),
    });
    unit.expect("charCodeAt: index out of range").into()
}`],
  ["rust_ts_code_point", `/// text.codePointAt(index).
pub fn rust_ts_code_point(text: &str, index: i64) -> Option<i32> {
    let mut units = text.encode_utf16().skip(<usize as std::convert::TryFrom<_>>::try_from(index).ok()?);
    let first = units.next()?;
    let pair = [first, units.next().unwrap_or(0)];
    let point = char::decode_utf16(pair).next()?;
    Some(point.map_or(first.into(), |c| c as i32))
}`],
  ["rust_ts_substring", `/// text.substring(start, end): negative bounds are 0, and the bounds are swapped when needed.
pub fn rust_ts_substring(text: &str, start: i64, end: i64) -> String {
    let (from, to) = (start.min(end).max(0) as usize, start.max(end).max(0) as usize);
    if text.is_ascii() {
        return text[from.min(text.len())..to.min(text.len())].to_string();
    }
    let units: Vec<u16> = text.encode_utf16().skip(from).take(to - from).collect();
    String::from_utf16_lossy(&units)
}`],
  ["rust_ts_index_of", `/// text.indexOf(part, start).
pub fn rust_ts_index_of(text: &str, part: &str, start: i64) -> i32 {
    if part.is_empty() {
        return start.clamp(0, text.encode_utf16().count() as i64) as i32;
    }
    let from = byte_at(text, start).0;
    text[from..].find(part).map_or(-1, |i| text[..from + i].encode_utf16().count() as i32)
}`],
  ["rust_ts_last_index_of", `/// text.lastIndexOf(part, start): the last match that starts at \`start\` or before.
pub fn rust_ts_last_index_of(text: &str, part: &str, start: i64) -> i32 {
    if part.is_empty() {
        return start.clamp(0, text.encode_utf16().count() as i64) as i32;
    }
    let (from, exact) = byte_at(text, start);
    let mut starts = text.char_indices().map(|(i, _)| i).chain([text.len()]).rev();
    starts.find(|&i| (i < from || (exact && i == from)) && text[i..].starts_with(part)).map_or(-1, |i| text[..i].encode_utf16().count() as i32)
}`],
  ["rust_ts_includes", `/// text.includes(part, start).
pub fn rust_ts_includes(text: &str, part: &str, start: i64) -> bool {
    text[byte_at(text, start).0..].contains(part)
}`],
  ["rust_ts_starts_with", `/// text.startsWith(part, start).
pub fn rust_ts_starts_with(text: &str, part: &str, start: i64) -> bool {
    let (from, exact) = byte_at(text, start);
    part.is_empty() || (exact && text[from..].starts_with(part))
}`],
  ["rust_ts_ends_with", `/// text.endsWith(part, end).
pub fn rust_ts_ends_with(text: &str, part: &str, end: i64) -> bool {
    let (to, exact) = byte_at(text, end);
    part.is_empty() || (exact && text[..to].ends_with(part))
}`],
];

const BYTE_AT = `/// The byte of a UTF-16 position, and whether it is between two characters: the middle
/// of a pair gives the next character.
fn byte_at(text: &str, position: i64) -> (usize, bool) {
    let position = position.max(0) as usize;
    if text.is_ascii() {
        return (position.min(text.len()), true);
    }
    let mut units = 0;
    for (byte, c) in text.char_indices() {
        if units >= position {
            return (byte, units == position);
        }
        units += c.len_utf16();
    }
    (text.len(), units <= position)
}`;

/** The functions of rust_ts/search.rs that the program calls. */
export function searchRuntime(rust: string): string | undefined {
  const parts = RUNTIME.filter(([name]) => new RegExp(`\\b${name}\\b`).test(rust)).map(([, code]) => code);
  if (parts.some(p => p.includes("byte_at("))) parts.push(BYTE_AT);
  return parts.length ? parts.join("\n\n") : undefined;
}
