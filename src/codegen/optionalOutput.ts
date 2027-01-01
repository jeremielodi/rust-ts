// Optional values printed and sent as JSON, as JavaScript does.
// console.log(x) and `${x}` show the value, or `undefined` (not `Some(...)` / `None`):
//   console.log(nickname)  →  println!("{}", crate::rust_ts_shown(&nickname))
// res.json and JSON.stringify leave out a key whose value is undefined, as JSON.stringify:
// the optional fields of a struct get `#[serde(skip_serializing_if = "Option::is_none")]`,
// and an optional value in an object literal is inserted when it is present:
//   res.json({ id, nickname })  →  let mut object = json!({ "id": id });
//                                  if let Some(nickname) = &nickname { object["nickname"] = json!(nickname); }
// In an array, undefined becomes null, as in JavaScript (and in Serde).
import type { Expr, Identifier, ObjectExpr } from "../ast.js";
import { applyComments } from "./comments.js";
import { rustName, type Ctx } from "./context.js";
import { doubleFunction } from "./doubleText.js";
import { ATOM, UNARY, emitExpr, inferType, wrap } from "./expr.js";
import { requireBound } from "./generics.js";
import { isBigInt, isDisplay, isKnown, type Ty } from "./types.js";

/** The value type of an optional type, when it is known. */
function optionalValue(t: Ty): Ty | undefined {
  return t.name === "Option" && t.args[0] && isKnown(t.args[0]) && t.args[0].name !== "Option" ? t.args[0] : undefined;
}

/** The value of a key that JSON leaves out when it is missing; null stays in the object. */
const omitted = (t: Ty): Ty | undefined => t.nullable ? undefined : optionalValue(t);

/** `console.log(x)` with an optional `x`: its format spec and its argument. */
export function shownOptional(e: Expr, t: Ty, ctx: Ctx, printed = false): { spec: string; code: string; inner: Ty } | undefined {
  const inner = optionalValue(t);
  if (!inner) return undefined;
  const display = isDisplay(inner) || !!ctx.types.get(inner.name)?.standard?.display;
  if (!display) requireBound(inner, "std::fmt::Debug", ctx);
  if (inner.name === "f64" && !ctx.plainDoubles)
    return { spec: "", code: `crate::rust_ts_shown(&${wrap(e, ctx, ATOM)}.map(crate::${doubleFunction(printed)}))`, inner };
  // console.log(5n) prints `5n`, and `${5n}` is "5".
  if (printed && isBigInt(inner))
    return { spec: "", code: `crate::rust_ts_shown(&${wrap(e, ctx, ATOM)}.as_ref().map(|n| format!("{}n", n)))`, inner };
  return { spec: display ? "" : ":?", code: `crate::${t.nullable ? "rust_ts_shown_null" : "rust_ts_shown"}(&${wrap(e, ctx, UNARY)})`, inner };
}

/** The optional fields of a serialized struct: left out of the JSON when undefined. */
export const SKIP_UNDEFINED = `    #[serde(skip_serializing_if = "Option::is_none")]`;

/** An object literal of res.json with an optional value: built key by key. */
export function hasOptionalField(e: ObjectExpr, ctx: Ctx): boolean {
  return e.fields.some(f => !!omitted(inferType(f.value, ctx)));
}

const indent = (code: string): string => code.split("\n").map(l => (l ? "    " + l : l)).join("\n");
const isPlace = (e: Expr): boolean => e.kind === "Identifier" || (e.kind === "MemberExpr" && isPlace(e.object)) || e.kind === "ThisExpr";

/**
 * `{ id, nickname }` with an optional `nickname`: the keys keep their order, and the key
 * of a value that is undefined is left out.
 */
export function optionalJsonObject(e: ObjectExpr, ctx: Ctx, json: (e: Expr) => string): string {
  const object = ctx.freshName("object");
  const key = (name: string) => JSON.stringify(name);
  const first = e.fields.findIndex(f => !!omitted(inferType(f.value, ctx)));
  const lead = e.fields.slice(0, first);
  const lines = [`let mut ${object} = serde_json::json!({${lead.length ? " " + lead.map(f => `${key(f.name)}: ${json(f.value)}`).join(", ") + " " : ""}});`];
  const insert = (name: string, value: Expr) => {
    const code = json(value);
    return `${object}[${key(name)}] = serde_json::json!(${/^\([^()]*\)$/.test(code) ? code.slice(1, -1) : code});`;
  };
  for (const f of e.fields.slice(first)) {
    applyComments(lines, f.comments);
    const inner = omitted(inferType(f.value, ctx));
    if (!inner) {
      lines.push(insert(f.name, f.value));
      continue;
    }
    // A variable is narrowed in place (`if let Some(nickname) = &nickname`); another value gets the key's name.
    const variable = f.value.kind === "Identifier" ? ctx.lookup(f.value.name) : undefined;
    const bound = variable?.rustName ?? ctx.freshName(rustName(f.name));
    const place = isPlace(f.value);
    const code = place ? "&" + wrap(f.value, ctx, UNARY) : emitExpr(f.value, ctx);
    ctx.pushScope();
    const name = f.value.kind === "Identifier" ? f.value.name : bound;
    ctx.declare(name, { rustName: bound, ty: inner, mutable: false, ...(place && { mode: "ref" as const }) });
    const ident: Identifier = { kind: "Identifier", name, pos: f.value.pos };
    lines.push(`if let Some(${bound}) = ${code} {`, indent(insert(f.name, ident)), "}");
    ctx.popScope();
  }
  applyComments(lines, e.endComments);
  lines.push(object);
  return "{\n" + indent(lines.join("\n")) + "\n}";
}

/** Rust support code: the wrapper that prints an optional value as JavaScript does. */
export function optionalRuntime(rust: string): string | undefined {
  const parts = [/\brust_ts_shown\b/.test(rust) ? SHOWN : "", /\brust_ts_shown_null\b/.test(rust) ? SHOWN_NULL : ""].filter(Boolean);
  return parts.length ? parts.join("\n\n") : undefined;
}

const SHOWN_NULL = `/** A text that is null in JavaScript when it is missing. */
pub fn rust_ts_shown_null(value: &Option<String>) -> &str {
    value.as_ref().map_or("null", |text| text.as_str())
}`;

const SHOWN = `/** An optional value printed as JavaScript prints it: the value, or \`undefined\`. */
pub struct RustTsShown<'a, T>(&'a Option<T>);

/** console.log(x) and \`\${x}\` for an optional x. */
pub fn rust_ts_shown<T>(value: &Option<T>) -> RustTsShown<'_, T> {
    RustTsShown(value)
}

impl<T: std::fmt::Display> std::fmt::Display for RustTsShown<'_, T> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self.0 {
            Some(value) => value.fmt(f),
            None => f.write_str("undefined"),
        }
    }
}

impl<T: std::fmt::Debug> std::fmt::Debug for RustTsShown<'_, T> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self.0 {
            Some(value) => value.fmt(f),
            None => f.write_str("undefined"),
        }
    }
}`;
