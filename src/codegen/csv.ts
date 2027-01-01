// CSV texts, with the API of papaparse:
//
//   import Papa from "papaparse";
//   Papa.unparse(lines, { delimiter: ";" })   →  crate::rust_ts_csv_unparse(&lines, &crate::RustTsCsvWriter { delimiter: ";", ..Default::default() })
//   Papa.parse<Line>(text, { header: true })  →  crate::rust_ts_csv_parse::<Line>(&text, &crate::RustTsCsvReader { header: true, ..Default::default() })
//
// papaparse gives texts where the type says a number, unless dynamicTyping converts them: here the fields
// must agree with the options, and a value of another type is an error. The runtime is in csvRuntime.ts.
import type { ArrowExpr, CallExpr, Expr, ImportDecl, MemberExpr, ObjectExpr, Program } from "../ast.js";
import { fail, type Ctx, type FieldInfo, type FnSig, type TypeInfo } from "./context.js";
import { catches, propagate } from "./errors.js";
import { UNARY, callbackType, checkFieldValue, emitClosure, inferType, jsonLiteral, jsonReference, requireJsonType, rustStringLiteral, wrap } from "./expr.js";
import { forEachNode } from "./lending.js";
import { hasOptionalField } from "./optionalOutput.js";
import { BOOL, CSV_ERROR, CSV_META, CSV_RESULT, DATE, I32, RECORD, STRING, isKnown, isString, renderType, resolveType, ty, type Ty } from "./types.js";
import { csvText } from "./csvRuntime.js";
import { doubleRuntime } from "./doubleText.js";

const SUPPORTED = "supported: parse, unparse, BYTE_ORDER_MARK, and the types ParseResult, ParseError and ParseMeta";
const CALLS = ["parse", "unparse"];
const TYPES: Record<string, string> = { ParseResult: "csv:result", ParseError: "csv:error", ParseMeta: "csv:meta" };
/** The options that are functions are arguments of their own: the analyses follow them as callbacks. */
const CALLBACKS = ["transformHeader", "transform"];

/** `import Papa from "papaparse"`, before the analyses. */
export function lowerCsv(program: Program, imp: ImportDecl): void {
  const [b] = imp.bindings;
  if (imp.bindings.length !== 1 || b!.name !== "default") fail("only the default export of papaparse is supported", imp.pos, 'import Papa from "papaparse";');
  const local = b!.local;
  const isLocal = (e: Expr): boolean => e.kind === "Identifier" && e.name === local;
  forEachNode(program.body, n => {
    const node = n as unknown as Record<string, unknown> & { kind: string; pos: number };
    if (node.kind === "TypeRef" && String(node.name).startsWith(local + ".")) {
      const name = String(node.name).slice(local.length + 1);
      node.name = Object.hasOwn(TYPES, name) ? TYPES[name] : fail(`Papa.${name} is not supported yet`, node.pos, SUPPORTED);
    }
    if (node.kind === "MemberExpr" && isLocal(node.object as Expr)) {
      const { property, pos } = node as unknown as MemberExpr;
      for (const key of Object.keys(node)) delete node[key];
      if (property === "BYTE_ORDER_MARK") Object.assign(node, { kind: "Literal", litKind: "string", value: "\ufeff", raw: '"\\ufeff"', pos });
      else if (CALLS.includes(property)) Object.assign(node, { kind: "Identifier", name: "csv:" + property, pos });
      else fail(`Papa.${property} is not supported yet`, pos, SUPPORTED);
    }
    if (isLocal(node as unknown as Expr)) fail("call the functions of Papa directly", node.pos, SUPPORTED);
  });
  forEachNode(program.body, n => {
    const e = n as unknown as CallExpr;
    if (!isCsvRead(e)) return;
    const options = e.args[1];
    if (options?.kind !== "ObjectExpr") return;
    const given = CALLBACKS.map(name => options.fields.find(f => f.name === name));
    if (!given.some(Boolean)) return;
    e.callee = { kind: "Identifier", name: "csv:parse:" + CALLBACKS.filter((_, i) => given[i]).join(":"), pos: e.callee.pos };
    e.args = [e.args[0]!, { ...options, fields: options.fields.filter(f => !CALLBACKS.includes(f.name)) }, ...given.flatMap(f => f ? [f.value] : [])];
  });
}

/** `Papa.parse(...)`: it throws when a row does not have the type of the program. */
export const isCsvRead = (e: Expr): boolean => e.kind === "CallExpr" && e.callee.kind === "Identifier" && /^csv:parse\b/.test(e.callee.name);
const isCsvWrite = (e: CallExpr): boolean => e.callee.kind === "Identifier" && e.callee.name === "csv:unparse";

/** The program, or a module that it imports, reads a CSV text: the types of the result are declared. */
export function declareCsv(program: Program, ctx: Ctx): void {
  const mark = "$csv";
  if (!ctx.getters.has(mark)) {
    let named = false;
    forEachNode(program.body, n => {
      const name = (n as { name?: unknown }).name;
      if (typeof name === "string" && /^csv:(?!unparse)/.test(name)) named = true;
      return named ? false : undefined;
    });
    if (!named) return;
    // The modules of a program share this map, and a module comes after those it imports.
    ctx.getters.set(mark, new Set());
  }
  const field = (t: Ty): FieldInfo => ({ ty: t, optional: t.name === "Option" });
  const declare = (t: Ty, fields: Record<string, Ty>, more: Partial<TypeInfo> = {}): void => void ctx.types.set(t.name, {
    name: t.name, isClass: false, isTrait: false, traits: new Set(), privateMembers: new Set(), ctor: undefined, methods: new Map(),
    fields: new Map(Object.entries(fields).map(([name, type]) => [name, field(type)])), ...more });
  declare(CSV_ERROR, { type: STRING, code: STRING, message: STRING, row: ty("Option", I32) });
  declare(CSV_META, { delimiter: STRING, linebreak: STRING, truncated: BOOL, fields: ty("Option", ty("Vec", STRING)) });
  declare(CSV_RESULT, { data: ty("Vec", ty("T")), errors: ty("Vec", CSV_ERROR), meta: CSV_META }, { typeParams: [{ name: "T" } as NonNullable<TypeInfo["typeParams"]>[number]] });
}

function optionsOf(e: CallExpr, ctx: Ctx): ObjectExpr["fields"] {
  const options = e.args[1];
  if (!options) return [];
  if (options.kind !== "ObjectExpr") return fail("the options of papaparse are written in the call", options.pos, '{ header: true, delimiter: ";" }');
  return options.fields;
}

const literal = (e: Expr): unknown => e.kind === "Literal" ? e.value : undefined;

/** The type of the rows: Papa.parse<Line>(...). */
function rowType(e: CallExpr, ctx: Ctx): Ty {
  const written = e.typeArgs?.[0];
  if (!written) return fail("write the type of the rows", e.pos, 'Papa.parse<Line>(text, { header: true }), or Papa.parse<string[]>(text)');
  return resolveType(written, ctx.types);
}

export function csvSig(e: CallExpr, ctx: Ctx): FnSig | undefined {
  const text = { name: "text", ty: STRING, mode: "ref" as const };
  if (isCsvRead(e)) return { params: [text, { name: "options", ty: ty("_"), mode: "ref" }, ...e.args.slice(2).map(() => ({ name: "change", ty: ty("Fn", STRING, STRING), mode: "ref" as const }))],
    ret: { ...CSV_RESULT, args: [rowType(e, ctx)] } };
  return isCsvWrite(e) ? { params: e.args.map(a => ({ name: "rows", ty: inferType(a, ctx), mode: "ref" as const })), ret: STRING } : undefined;
}

/** A text given to an option, borrowed. */
function textOption(value: Expr, name: string, ctx: Ctx): string {
  checkFieldValue(value, STRING, `the option ${name}`, ctx);
  return value.kind === "Literal" ? rustStringLiteral(String(value.value)) : "&" + wrap(value, ctx, UNARY);
}

function flag(value: Expr, name: string, ctx: Ctx): string {
  checkFieldValue(value, BOOL, `the option ${name}`, ctx);
  return wrap(value, ctx, 0);
}

/** One ASCII character: the quote, and the character before a quote in a value. */
function character(value: Expr, name: string): string {
  const c = literal(value);
  if (typeof c !== "string" || !/^[!-~]$/.test(c)) return fail(`the option ${name} is one ASCII character, written in the call`, value.pos, `${name}: "'"`);
  return c === "'" || c === "\\" ? `'\\${c}'` : `'${c}'`;
}

/** The options that both functions have. `undefined`: it is not one of them. */
function sharedOption(name: string, value: Expr, options: ObjectExpr["fields"], ctx: Ctx): string | undefined {
  switch (name) {
    case "delimiter": return "delimiter: " + textOption(value, name, ctx);
    case "newline":
      if (!["\n", "\r", "\r\n"].includes(String(literal(value)))) fail("the option newline is written in the call", value.pos, 'newline: "\\n", "\\r\\n" or "\\r"');
      return "newline: " + textOption(value, name, ctx);
    // The character before a quote is the quote itself, unless escapeChar gives another one.
    case "quoteChar": return `quote: ${character(value, name)}` + (options.some(f => f.name === "escapeChar") ? "" : `, escape: ${character(value, name)}`);
    case "escapeChar": return `escape: ${character(value, name)}`;
    case "skipEmptyLines": {
      const mode = [false, true, "greedy"].indexOf(literal(value) as boolean);
      return `skip_empty: ${mode < 0 ? fail("the option skipEmptyLines is written in the call", value.pos, 'skipEmptyLines: true, or "greedy" for the lines of spaces') : mode}`;
    }
    default: return undefined;
  }
}

const options = (type: string, fields: string[]): string => fields.length ? `&crate::${type} { ${fields.join(", ")}, ..Default::default() }` : `&crate::${type}::default()`;

// ---------- reading ----------

const textual = (t: Ty): boolean => isString(t) || (t.name === "Option" && isString(t.args[0]!));

function emitRead(e: CallExpr, ctx: Ctx): string {
  if (!e.args[0]) fail("Papa.parse takes a text", e.pos);
  const given = optionsOf(e, ctx), row = rowType(e, ctx), code: string[] = [];
  let header = false, typed: "none" | "all" | Set<string> = "none";
  for (const f of given) {
    const shared = sharedOption(f.name, f.value, given, ctx);
    if (shared) code.push(shared);
    else if (f.name === "header") {
      if (typeof literal(f.value) !== "boolean") fail("the option header is written in the call: it decides the type of the rows", f.value.pos, "header: true");
      header = literal(f.value) === true;
      if (header) code.push("header: true");
    } else if (f.name === "dynamicTyping") {
      if (f.value.kind === "ObjectExpr" && f.value.fields.every(x => typeof literal(x.value) === "boolean")) typed = new Set(f.value.fields.filter(x => literal(x.value) === true).map(x => x.name));
      else if (typeof literal(f.value) === "boolean") typed = literal(f.value) ? "all" : "none";
      else fail("the option dynamicTyping is written in the call", f.value.pos, "dynamicTyping: true, or the columns to convert: { price: true }");
    } else if (f.name === "preview") {
      checkFieldValue(f.value, I32, "the option preview", ctx);
      code.push(`preview: ${wrap(f.value, ctx, 100)}${literal(f.value) === undefined ? ".max(0) as usize" : ""}`);
    } else if (f.name === "comments") code.push("comments: " + (literal(f.value) === true ? '"#"' : literal(f.value) === false ? '""' : textOption(f.value, f.name, ctx)));
    else fail(`the option ${f.name} of Papa.parse is not supported`, f.pos,
      "supported: header, delimiter, newline, quoteChar, escapeChar, dynamicTyping, skipEmptyLines, comments, preview, transform and transformHeader");
  }
  checkRow(row, header, typed, e, ctx);
  if (typed === "all") code.push("typing: crate::RustTsCsvTyping::All");
  else if (typed !== "none" && typed.size) code.push(`typing: crate::RustTsCsvTyping::Columns(&[${[...typed].map(rustStringLiteral).join(", ")}])`);
  const callee = e.callee as { name: string };
  callee.name.split(":").slice(2).forEach((name, i) => {
    const fn = e.args[2 + i]!;
    if (fn.kind !== "ArrowExpr" || fn.async) return fail(`the option ${name} is an arrow function written in the call`, fn.pos, name === "transform" ? "transform: value => value.trim()" : "transformHeader: name => name.trim()");
    code.push(name === "transform" ? `transform: Some(&${emitClosure(asText(fn, 1, name, ctx), ctx, ty("Fn", STRING, STRING))})`
      : `transform_header: Some(&${emitClosure(asText(fn, 2, name, ctx), ctx, ty("Fn", STRING, I32, STRING))})`);
  });
  const text = textOption(e.args[0]!, "text", ctx);
  const call = `crate::rust_ts_csv_parse::<${renderType(row, ctx.uses)}>(${text}, ${options("RustTsCsvReader", code)})`;
  return catches(e, ctx) ? propagate(call, e, ctx) : call + ".unwrap_or_else(|error| error.uncaught())";
}

/** The function of an option gives a text. */
function asText(fn: ArrowExpr, most: number, name: string, ctx: Ctx): ArrowExpr {
  if (fn.params.length > most) fail(`the function of ${name} takes ${most === 1 ? "the value" : "the name and the index of a column"}`, fn.pos);
  const given = callbackType(fn, [STRING, I32].slice(0, most), ctx);
  if (isKnown(given) && !isString(given)) fail(`the function of ${name} gives a text, not \`${renderType(given)}\``, fn.pos);
  return fn;
}

/** The texts of papaparse are the values of the type: a number needs dynamicTyping, and a text refuses it. */
function checkRow(row: Ty, header: boolean, typed: "none" | "all" | Set<string>, e: CallExpr, ctx: Ctx): void {
  const pos = e.typeArgs![0]!.pos;
  requireJsonType(row, ctx, pos, "Papa.parse");
  const list = row.name === "Vec", record = row.name === RECORD;
  if (!header && !list) fail("a row without the option header is an array", pos, "header: true for the names of the columns, or Papa.parse<string[]>(text)");
  if (header && list) fail("a row with the option header is an object", pos, "Papa.parse<Line>(text, { header: true }), or Record<string, string>");
  if (typeof typed === "object" && !header) fail("name the columns to convert with the option header", e.pos, "dynamicTyping: true converts all of them");
  const check = (t: Ty, converted: boolean, name: string, help: string): void => {
    const value = t.name === "Option" ? t.args[0]! : t;
    if (!isString(value) && !["i8", "i16", "i32", "i64", "u8", "u16", "u32", "u64", "f32", "f64", "bool"].includes(value.name)) fail(`${name} is a text, a number or a boolean in a CSV text`, pos);
    if (textual(t) && converted) fail(`dynamicTyping would turn ${name} into a number when it looks like one`, pos, help);
    if (!textual(t) && !converted) fail(`${name} is a text without the option dynamicTyping`, pos, help);
  };
  if (list || record) {
    const item = row.args[0]!;
    if (record && typeof typed === "object") fail("the columns of a Record have one type", pos, "dynamicTyping: true, or an interface");
    return check(item, typed === "all", "a value", textual(item) ? "remove dynamicTyping" : "dynamicTyping: true");
  }
  const fields = [...ctx.types.get(row.name)!.fields];
  const numbers = fields.filter(([, f]) => !textual(f.ty)).map(([name]) => name);
  const help = numbers.length ? `dynamicTyping: { ${numbers.map(n => n + ": true").join(", ")} }` : "remove dynamicTyping";
  for (const [name, f] of fields) check(f.ty, typed === "all" || typeof typed === "object" && typed.has(name), `the column ${name}`, help);
}

// ---------- writing ----------

function emitWrite(e: CallExpr, ctx: Ctx): string {
  let rows = e.args[0];
  if (!rows || e.args.length > 2) return fail("Papa.unparse takes rows and options", e.pos, 'Papa.unparse(lines, { delimiter: ";" })');
  const given = optionsOf(e, ctx), code: string[] = [];
  let named = false, quotes = false;
  const names = (value: Expr, name: string): string => {
    checkFieldValue(value, ty("Vec", STRING), name, ctx);
    if (value.kind === "ArrayExpr" && !value.items.length) fail(`${name} is empty`, value.pos);
    named = true;
    return `Some(&${wrap(value, ctx, UNARY, ty("Vec", STRING))})`;
  };
  if (rows.kind === "ObjectExpr") {
    const fields = rows.fields.find(f => f.name === "fields"), data = rows.fields.find(f => f.name === "data");
    if (!data || rows.fields.length !== (fields ? 2 : 1)) return fail("Papa.unparse takes an array of rows, or { fields, data }", rows.pos);
    if (fields) code.push("fields: " + names(fields.value, "fields"));
    rows = data.value;
  }
  for (const f of given) {
    const shared = sharedOption(f.name, f.value, given, ctx);
    if (shared) code.push(shared);
    else if (f.name === "header") code.push("header: " + flag(f.value, f.name, ctx));
    else if (f.name === "escapeFormulae") code.push("escape_formulae: " + flag(f.value, f.name, ctx));
    else if (f.name === "columns") code.push("columns: " + names(f.value, "the option columns"));
    else if (f.name === "quotes") {
      const all = literal(f.value);
      if (all === false) continue;
      quotes = true;
      if (all === true) code.push("quotes: crate::RustTsCsvQuotes::All");
      else {
        checkFieldValue(f.value, ty("Vec", BOOL), "the option quotes", ctx);
        code.push(`quotes: crate::RustTsCsvQuotes::Columns(&${wrap(f.value, ctx, UNARY, ty("Vec", BOOL))})`);
      }
    } else fail(`the option ${f.name} of Papa.unparse is not supported`, f.pos,
      "supported: header, delimiter, newline, quoteChar, escapeChar, quotes, columns, skipEmptyLines and escapeFormulae");
  }
  ctx.features.add("orderedJson");
  let data: string;
  if (rows.kind === "ArrayExpr") {
    if (!rows.items.length) fail("there is no row to write", rows.pos);
    for (const item of rows.items) checkWritten(item.value, inferType(item.value, ctx), named, quotes, ctx);
    data = `&[${rows.items.map(item => `serde_json::json!(${item.value.kind === "ObjectExpr" || item.value.kind === "ArrayExpr" ? jsonLiteral(item.value, ctx) : jsonReference(item.value, ctx, "Papa.unparse")})`).join(", ")}]`;
  } else {
    const t = inferType(rows, ctx);
    if (isKnown(t) && t.name !== "Vec") fail("Papa.unparse writes an array of rows", rows.pos, "Papa.unparse([row])");
    const made = rows.kind === "CallExpr" && rows.callee.kind === "MemberExpr" && rows.callee.property === "map" && rows.args[0]?.kind === "ArrowExpr" ? rows.args[0].body : undefined;
    if (made?.kind === "ObjectExpr") checkNames(made, ctx, named, () => mappedFields(rows as CallExpr, made, ctx));
    checkWritten(rows, t.args[0] ?? t, named, quotes, ctx);
    data = jsonReference(rows, ctx, "Papa.unparse");
  }
  return `crate::rust_ts_csv_unparse(${data}, ${options("RustTsCsvWriter", code)})`;
}

const COLUMNS = 'name the columns: Papa.unparse(rows, { columns: ["name", "note"] })';
const ABSENT = "papaparse takes the columns from the first row, where an optional field can be absent";

function checkNames(row: ObjectExpr, ctx: Ctx, named: boolean, optional: () => boolean): void {
  if (!named && optional()) fail(ABSENT, row.pos, COLUMNS);
}

/** `rows.map(r => ({ name: r.name, note: r.note }))`: does a field have an optional value? */
function mappedFields(call: CallExpr, made: ObjectExpr, ctx: Ctx): boolean {
  const arrow = call.args[0] as ArrowExpr, list = inferType((call.callee as MemberExpr).object, ctx);
  if (list.name !== "Vec") return false;
  ctx.pushScope();
  try {
    arrow.params.forEach((p, i) => p.name && ctx.declare(p.name, { rustName: p.name, ty: i ? I32 : list.args[0]!, mutable: false }));
    return hasOptionalField(made, ctx);
  } finally {
    ctx.popScope();
  }
}

/** A row of the program: an object whose columns are known, or an array. */
function checkWritten(row: Expr, t: Ty, named: boolean, quotes: boolean, ctx: Ctx): void {
  if (row.kind === "ObjectExpr") checkNames(row, ctx, named, () => hasOptionalField(row, ctx));
  if (!isKnown(t) || t.name === "serde_json::Value") return;
  const info = ctx.types.get(t.name), list = t.name === "Vec" || t.name === "Tuple";
  if (!list && t.name !== RECORD && (!info || info.isClass || !info.fields.size)) fail("a row of Papa.unparse is an object or an array", row.pos, "rows.map(r => ({ name: r.name }))");
  if (info && !named && [...info.fields.values()].some(f => f.optional)) fail(ABSENT, row.pos, COLUMNS);
  const values = list || t.name === RECORD ? t.args : [...info!.fields.values()].map(f => f.ty);
  for (const v of values) {
    const value = v.name === "Option" ? v.args[0]! : v;
    if (value.name === DATE.name) {
      if (quotes) fail("papaparse writes no quotes around a date", row.pos, "give its text: date.toISOString()");
    } else if (value.args.some(a => a.name === DATE.name)) fail("papaparse would write the dates of this list in English", row.pos, "give their texts: date.toISOString()");
  }
}

export function emitCsv(e: CallExpr, ctx: Ctx): string | undefined {
  const read = isCsvRead(e);
  if (!read && !isCsvWrite(e)) return undefined;
  ctx.features.add("json");
  return read ? emitRead(e, ctx) : emitWrite(e, ctx);
}

/** rust_ts/csv.rs */
export function csvRuntime(rust: string): string | undefined {
  const reads = /\brust_ts_csv_parse\b/.test(rust), writes = /\brust_ts_csv_unparse\b/.test(rust), types = reads || /\bRustTsCsv(?:Result|Error|Meta)\b/.test(rust);
  if (!types && !writes) return undefined;
  return csvText({ reads, writes, types }, doubleRuntime("rust_ts_double_text(x)")!.replace(/\bpub (fn|struct)/g, "$1"));
}
