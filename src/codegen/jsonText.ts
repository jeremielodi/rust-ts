// JSON.stringify: the text that JavaScript writes, with Serde.
//
//   JSON.stringify(user)            → crate::rust_ts_json_text(&user)
//   JSON.stringify({ id, tags })    → crate::rust_ts_json_text(&serde_json::json!({ "id": id, "tags": tags }))
//   JSON.stringify(user, null, 2)   → crate::rust_ts_json_lines(&user, "  ")
//
// The values are those of res.json (expr.ts): primitives, arrays, tuples, records, dates and local
// interfaces, whose optional fields are left out when undefined.
import type { CallExpr, Expr } from "../ast.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { UNARY, emitExpr, inferType, jsonReference, rustStringLiteral, wrap } from "./expr.js";
import { STRING, isInt, renderType } from "./types.js";

function stringified(e: CallExpr, ctx: Ctx): Expr | undefined {
  const c = e.callee;
  if (c.kind !== "MemberExpr" || c.property !== "stringify" || c.object.kind !== "Identifier" || c.object.name !== "JSON" || !ctx.unbound("JSON")) return undefined;
  if (!e.args[0] || e.args.length > 2) fail("JSON.stringify expects a value and an indentation", e.pos, "JSON.stringify(value) or JSON.stringify(value, null, 2)");
  return e.args[0];
}

export function jsonTextSig(e: CallExpr, ctx: Ctx): FnSig | undefined {
  return stringified(e, ctx) && { params: [], ret: STRING };
}

/** The text of one level, `""` for the short form: at most 10 characters, as in JavaScript. */
function indentation(space: Expr, ctx: Ctx): string {
  if (space.kind === "Literal" && space.litKind === "string") return rustStringLiteral([...String(space.value)].slice(0, 10).join(""));
  const t = inferType(space, ctx);
  if (!isInt(t)) fail(`the indentation of JSON.stringify is an integer or a string literal, not \`${renderType(t)}\``, space.pos, "JSON.stringify(value, null, 2)");
  if (space.kind === "Literal") return rustStringLiteral(" ".repeat(Math.min(10, Number(space.value))));
  return `&" ".repeat(${wrap(space, ctx, UNARY)}.max(0).min(10) as usize)`;
}

export function emitJsonText(e: CallExpr, ctx: Ctx): string | undefined {
  const value = stringified(e, ctx);
  if (!value) return undefined;
  const t = inferType(value, ctx);
  if (t.name === "Option") fail("JSON.stringify gives undefined for an absent value", value.pos, 'test it first: value === undefined ? "" : JSON.stringify(value)');
  ctx.features.add("json");
  // The keys of an object literal keep their order.
  ctx.features.add("orderedJson");
  const json = value.kind === "Literal" ? "&" + emitExpr(value, ctx) : jsonReference(value, ctx, "JSON.stringify");
  const indent = e.args[1] ? indentation(e.args[1], ctx) : '""';
  return indent === '""' ? `crate::rust_ts_json_text(${json})` : `crate::rust_ts_json_lines(${json}, ${indent})`;
}

const NUMBERS = String.raw`
use serde_json::ser::{CompactFormatter, Formatter};
use std::io::{Result, Write};

/// Numbers as JSON.stringify writes them: 2 rather than 2.0, 1e+21 rather than 1e21.
fn write_number<W: ?Sized + Write>(writer: &mut W, value: f64) -> Result<()> {
    let abs = value.abs();
    if value.fract() == 0.0 && abs < 1e15 {
        return CompactFormatter.write_i64(writer, value as i64);
    }
    if (1e-4..1e15).contains(&abs) {
        return CompactFormatter.write_f64(writer, value);
    }
    write!(writer, "{}", super::double::rust_ts_double_text(value))
}

fn json_text<T: serde::Serialize + ?Sized, F: Formatter>(value: &T, formatter: F) -> String {
    let mut out = Vec::new();
    value.serialize(&mut serde_json::Serializer::with_formatter(&mut out, formatter)).expect("a value that JSON can hold");
    String::from_utf8(out).expect("JSON is UTF-8")
}
`;

const FLOATS = `    fn write_f64<W: ?Sized + Write>(&mut self, writer: &mut W, value: f64) -> Result<()> {
        write_number(writer, value)
    }

    fn write_f32<W: ?Sized + Write>(&mut self, writer: &mut W, value: f32) -> Result<()> {
        write_number(writer, f64::from(value))
    }
`;

const COMPACT = String.raw`
struct JsonText;

impl Formatter for JsonText {
${FLOATS}}

/// JSON.stringify(value)
pub fn rust_ts_json_text<T: serde::Serialize + ?Sized>(value: &T) -> String {
    json_text(value, JsonText)
}
`;

/** The methods of the pretty formatter of serde_json: its layout is that of JavaScript. */
const LAYOUT = [["begin_array"], ["end_array"], ["begin_array_value", "first"], ["end_array_value"], ["begin_object"], ["end_object"],
  ["begin_object_key", "first"], ["begin_object_value"], ["end_object_value"]].map(([name, first]) => `
    fn ${name}<W: ?Sized + Write>(&mut self, writer: &mut W${first ? ", first: bool" : ""}) -> Result<()> {
        self.0.${name}(writer${first ? ", first" : ""})
    }
`).join("");

const INDENTED = String.raw`
struct JsonLines<'a>(serde_json::ser::PrettyFormatter<'a>);

impl Formatter for JsonLines<'_> {
${FLOATS}${LAYOUT}}

/// JSON.stringify(value, null, indent)
pub fn rust_ts_json_lines<T: serde::Serialize + ?Sized>(value: &T, indent: &str) -> String {
    if indent.is_empty() {
        return rust_ts_json_text(value);
    }
    json_text(value, JsonLines(serde_json::ser::PrettyFormatter::with_indent(indent.as_bytes())))
}
`;

/** `rust_ts/json.rs`. */
export function jsonTextRuntime(rust: string): string | undefined {
  const lines = /\brust_ts_json_lines\b/.test(rust);
  return lines || /\brust_ts_json_text\b/.test(rust) ? NUMBERS + COMPACT + (lines ? INDENTED : "") : undefined;
}
