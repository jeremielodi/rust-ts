// Handlebars templates, with the API of the npm package:
//
//   import Handlebars from "handlebars";
//   const page = Handlebars.compile(source);   →  crate::RustTsTemplate::compile(&source, true)
//   page({ title, lines })                     →  page.render(&serde_json::json!({ ... }))
//   Handlebars.registerHelper("money", (value: double, unit: string) => ...)
//                                              →  a Rust function, and the values of the template given to it
//
// The engine is in templateRuntime.ts. A template that has an error throws when it is used, as in Node.js.
import type { CallExpr, Expr, FnDecl, ImportDecl, MemberExpr, Program, Stmt } from "../ast.js";
import { fail, rustName, type Ctx, type FnSig } from "./context.js";
import { catches, propagate } from "./errors.js";
import { UNARY, checkFieldValue, emitExpr, inferType, jsonReference, requireJsonType, rustStringLiteral, wrap } from "./expr.js";
import { forEachNode } from "./lending.js";
import { DATE, SAFE_TEXT, STRING, TEMPLATE, UNIT, isNumeric, isInt, isString, renderType, type Ty } from "./types.js";
import { templateRuntime } from "./templateRuntime.js";
import { doubleRuntime } from "./doubleText.js";
import { toFunction } from "./topLevelArrows.js";

const SUPPORTED = "supported: compile, registerHelper, registerPartial, escapeExpression and new Handlebars.SafeString(text)";
const CALLS: Record<string, string> = { compile: "hb:compile", registerPartial: "hb:partial", escapeExpression: "hb:escape" };

/** `import Handlebars from "handlebars"`, before the analyses. */
export function lowerHandlebars(program: Program, imp: ImportDecl): void {
  const [b] = imp.bindings;
  if (imp.bindings.length !== 1 || b!.name !== "default") fail("only the default export of handlebars is supported", imp.pos, 'import Handlebars from "handlebars";');
  const local = b!.local, taken = new Set<string>();
  JSON.stringify(program, (key, value: unknown) => {
    if (key === "name" && typeof value === "string") taken.add(value);
    return value;
  });
  const isLocal = (e: Expr): boolean => e.kind === "Identifier" && e.name === local;
  const body: Stmt[] = [];
  for (const s of program.body.flatMap(t => separate(t, isLocal))) {
    const functions: FnDecl[] = [];
    type Node = Record<string, unknown> & { kind: string; pos: number };
    // Handlebars.registerHelper({ money: ..., date: ... }): one call for each.
    forEachNode(s, n => {
      const node = n as unknown as Node;
      if (Array.isArray(node.body)) node.body = (node.body as Stmt[]).flatMap(t => separate(t, isLocal));
    });
    // All of them first: the function of a helper leaves its call.
    const nodes: Node[] = [];
    forEachNode(s, n => void nodes.push(n as unknown as Node));
    for (const node of nodes) {
      if (node.kind === "TypeRef") {
        if (node.name === `${local}.SafeString`) node.name = "hb:safe";
        if (node.name === `${local}.TemplateDelegate`) node.name = "HandlebarsTemplateDelegate";
        if (node.name === `${local}.HelperOptions`) fail("a block helper (options.fn) is not supported yet", node.pos, "a helper takes values and gives a value: {{#if (helper value)}}");
      }
      if (node.kind === "NewExpr" && node.className === `${local}.SafeString`) {
        const { args, pos } = node;
        delete node.className;
        Object.assign(node, { kind: "CallExpr", callee: { kind: "Identifier", name: "hb:safe", pos }, args });
      }
      if (node.kind !== "CallExpr") continue;
      const e = node as unknown as CallExpr, c = e.callee;
      if (c.kind !== "MemberExpr" || !isLocal(c.object)) continue;
      if (c.property === "registerHelper") functions.push(...helper(e, c, taken));
      else {
        if (!Object.hasOwn(CALLS, c.property)) fail(`Handlebars.${c.property} is not supported yet`, c.pos, SUPPORTED);
        e.callee = { kind: "Identifier", name: CALLS[c.property]!, pos: c.pos };
      }
    }
    for (const t of [...functions, s]) forEachNode(t, n => {
      const e = n as unknown as MemberExpr;
      if (e.kind === "MemberExpr" && isLocal(e.object)) fail(`Handlebars.${e.property} is not supported yet`, e.pos, SUPPORTED);
      if (isLocal(e as Expr)) fail("call the functions of Handlebars directly", e.pos, SUPPORTED);
    });
    body.push(...functions, s);
  }
  program.body = body;
}

/** `Handlebars.registerHelper({ a, b })` at the top level of a program or of a block. */
function separate(s: Stmt, isLocal: (e: Expr) => boolean): Stmt[] {
  if (s.kind !== "ExprStmt" || s.expr.kind !== "CallExpr") return [s];
  const e = s.expr, c = e.callee, [names] = e.args;
  if (c.kind !== "MemberExpr" || !isLocal(c.object) || c.property !== "registerHelper" || e.args.length !== 1 || names?.kind !== "ObjectExpr") return [s];
  return names.fields.map((f, i): Stmt => ({ ...s, comments: [...(i ? [] : s.comments ?? []), ...f.comments ?? []], after: f.after,
    expr: { ...e, callee: { ...c }, args: [{ kind: "Literal", litKind: "string", value: f.name, raw: JSON.stringify(f.name), pos: f.pos }, f.value], pos: f.pos } }));
}

/** The function of a helper leaves the call: `function moneyHelper(value: double) { ... }`. */
function helper(e: CallExpr, c: MemberExpr, taken: Set<string>): FnDecl[] {
  const [name, fn] = e.args, hint = 'Handlebars.registerHelper("money", (value: double) => value.toFixed(2));';
  if (e.args.length !== 2 || name?.kind !== "Literal" || name.litKind !== "string") return fail("registerHelper takes a name written in the call and a function", e.pos, hint);
  if (["if", "unless", "each", "with", "lookup"].includes(String(name.value))) fail(`the helper ${String(name.value)} of Handlebars cannot be replaced`, name.pos);
  if (fn?.kind === "Identifier") {
    e.callee = { kind: "Identifier", name: `hb:helper:${fn.name}`, pos: c.pos };
    e.args = [name];
    return [];
  }
  if (fn?.kind !== "ArrowExpr") return fail("registerHelper takes a name written in the call and a function", e.pos, hint);
  if (fn.async) fail("Handlebars does not wait for an async helper", fn.pos);
  let own = String(name.value).replace(/[^A-Za-z0-9]+(.)?/g, (_, next?: string) => next?.toUpperCase() ?? "") + "Helper";
  if (!/^[A-Za-z]/.test(own)) own = "helper" + own;
  while (taken.has(own)) own += "_";
  taken.add(own);
  e.callee = { kind: "Identifier", name: `hb:helper:${own}`, pos: c.pos };
  e.args = [name];
  return [toFunction({ kind: "LetDecl", name: own, type: undefined, init: fn, mutable: false, pos: fn.pos })];
}

const operation = (e: Expr): string | undefined => e.kind === "CallExpr" && e.callee.kind === "Identifier" && e.callee.name.startsWith("hb:") ? e.callee.name.slice(3) : undefined;

/** `page(data)`: the call of a compiled template. */
export function isTemplateCall(e: Expr, ctx: Ctx): boolean {
  if (e.kind !== "CallExpr") return false;
  const c = e.callee;
  if (c.kind === "Identifier") return !c.name.includes(":") && ctx.lookup(c.name)?.ty.name === TEMPLATE.name;
  if (c.kind === "MemberExpr") {
    const t = c.object.kind === "Identifier" && !ctx.lookup(c.object.name) ? undefined : c.object.kind === "ThisExpr" ? ctx.currentClass : ctx.types.get(inferType(c.object, ctx).name);
    return t?.fields.get(c.property)?.ty.name === TEMPLATE.name;
  }
  return (c.kind === "CallExpr" || c.kind === "IndexExpr" || c.kind === "CastExpr") && inferType(c, ctx).name === TEMPLATE.name;
}

export function handlebarsSig(e: CallExpr, ctx: Ctx): FnSig | undefined {
  if (isTemplateCall(e, ctx)) return { params: e.args.map(a => ({ name: "data", ty: inferType(a, ctx), mode: "ref" as const })), ret: STRING };
  const name = operation(e);
  if (!name) return undefined;
  const text = { name: "text", ty: STRING, mode: "ref" as const };
  if (name === "compile") return { params: [text], ret: TEMPLATE };
  if (name === "escape") return { params: [text], ret: STRING };
  if (name === "safe") return { params: [{ ...text, mode: "owned" }], ret: SAFE_TEXT };
  if (name === "partial") return { params: [text, ...e.args[1] ? [{ name: "template", ty: inferType(e.args[1], ctx), mode: "ref" as const }] : []], ret: UNIT };
  return { params: [text], ret: UNIT };
}

/** JavaScript prints a Date of a template as a long text, and JSON as another one. */
function refuseDates(t: Ty, ctx: Ctx, pos: number, seen = new Set<string>()): void {
  if (t.name === DATE.name) fail("a template would print this date as JavaScript does in English", pos, "give its text: date.toISOString(), or a text made with toLocaleDateString");
  t.args.forEach(a => refuseDates(a, ctx, pos, seen));
  if (seen.has(t.name)) return;
  seen.add(t.name);
  for (const f of ctx.types.get(t.name)?.fields.values() ?? []) refuseDates(f.ty, ctx, pos, seen);
}

function checkData(e: Expr, ctx: Ctx): void {
  if (e.kind === "ObjectExpr") for (const f of e.fields) checkData(f.value, ctx);
  else if (e.kind === "ArrayExpr") for (const i of e.items) checkData(i.value, ctx);
  else refuseDates(inferType(e, ctx), ctx, e.pos);
}

export function emitHandlebars(e: CallExpr, ctx: Ctx): string | undefined {
  if (isTemplateCall(e, ctx)) {
    if (e.args.length !== 1) fail("a template takes one value", e.pos, "page({ title, lines })");
    checkData(e.args[0]!, ctx);
    ctx.features.add("json");
    ctx.features.add("orderedJson");
    const code = `${wrap(e.callee, ctx, 100)}.render(${jsonReference(e.args[0]!, ctx, "a template")})`;
    return catches(e, ctx) ? propagate(code, e, ctx) : code + ".unwrap_or_else(|error| error.uncaught())";
  }
  const name = operation(e);
  if (!name) return undefined;
  ctx.features.add("json");
  ctx.features.add("orderedJson");
  const [first, second] = e.args;
  const text = (a: Expr | undefined, what: string): string => {
    if (!a) return fail(`${what} takes a text`, e.pos);
    checkFieldValue(a, STRING, what, ctx);
    return a.kind === "Literal" ? rustStringLiteral(String(a.value)) : "&" + wrap(a, ctx, UNARY);
  };
  const compile = (source: Expr | undefined, escapes: boolean): string => `crate::RustTsTemplate::compile(${text(source, "Handlebars.compile")}, ${escapes})`;
  switch (name) {
    case "compile": {
      let escapes = true;
      if (second) {
        if (second.kind !== "ObjectExpr" || e.args.length > 2) return fail("the options of Handlebars.compile are written in the call", second.pos, "{ noEscape: true }");
        for (const f of second.fields) {
          if (f.name !== "noEscape" || f.value.kind !== "Literal" || f.value.litKind !== "boolean") fail(`the option ${f.name} of Handlebars.compile is not supported`, f.pos, "supported: noEscape: true");
          else escapes = f.value.value !== true;
        }
      }
      return compile(first, escapes);
    }
    case "escape": return `crate::rust_ts_escape_expression(${text(first, "Handlebars.escapeExpression")})`;
    case "safe":
      if (!first) return fail("new Handlebars.SafeString takes a text", e.pos);
      checkFieldValue(first, STRING, "new Handlebars.SafeString", ctx);
      return `crate::RustTsSafeString(${emitExpr({ kind: "CallExpr", callee: { kind: "Identifier", name: "String", pos: e.pos }, args: [first], pos: e.pos }, ctx)})`;
    case "partial":
      if (e.args.length !== 2) return fail("registerPartial takes a name and a template", e.pos, 'Handlebars.registerPartial("line", "<li>{{name}}</li>");');
      return `crate::rust_ts_register_partial(${text(first, "registerPartial")}, ${inferType(second!, ctx).name === TEMPLATE.name ? `${wrap(second!, ctx, 100)}.clone()` : compile(second, true)})`;
    default: return emitHelper(name.slice("helper:".length), first!, e, ctx);
  }
}

const EXPECTED = (t: Ty): string => t.name === "Option" ? EXPECTED(t.args[0]!) : isString(t) ? "a text" : isInt(t) ? "an integer" : isNumeric(t) ? "a number" : t.name === "bool" ? "a boolean" : t.name === "Vec" ? "an array" : "an object";

/** `|args| Ok(crate::RustTsHelperValue::Json(money_helper(args.get(0, "a number")?).into()))` */
function emitHelper(fn: string, name: Expr, e: CallExpr, ctx: Ctx): string {
  const sig = ctx.fns.get(fn);
  if (!sig || sig.async || sig.typeParams?.length) return fail(`\`${fn}\` cannot be a helper of Handlebars`, e.pos, "a function of the top level of the program, that is not async and not generic");
  const args = sig.params.map((p, i) => {
    if (p.rest) fail("a helper takes a fixed number of values", e.pos);
    if (!isString(p.ty)) requireJsonType(p.ty, ctx, e.pos, "a helper");
    if (p.mode === "mut") fail(`the helper \`${fn}\` changes its argument \`${p.name}\``, e.pos);
    const type = renderType(p.ty, ctx.uses);
    return `${p.mode === "ref" && !p.defaultValue ? "&" : ""}args.get::<${p.defaultValue ? `Option<${type}>` : type}>(${i}, ${JSON.stringify(EXPECTED(p.ty))})?`;
  });
  const imported = ctx.importedFns.get(fn);
  const call = `${imported ? imported.rust : rustName(fn)}(${args.join(", ")})`;
  const value = sig.ret.name === SAFE_TEXT.name ? `Safe(${call}.0)` : sig.ret.name === "()" ? fail(`the helper \`${fn}\` gives no value`, e.pos, "return the text to write") : `Json(serde_json::json!(${call}))`;
  return `crate::rust_ts_register_helper(${rustStringLiteral(String((name as { value: unknown }).value))}, |${args.length ? "args" : "_"}| Ok(crate::RustTsHelperValue::${value}))`;
}

/** rust_ts/template.rs: the engine, with the numbers of JavaScript. */
export function handlebarsRuntime(rust: string): string | undefined {
  if (!/\bRustTsTemplate\b|\bRustTsSafeString\b|\brust_ts_(?:escape_expression|register_helper|register_partial)\b/.test(rust)) return undefined;
  const numbers = doubleRuntime("rust_ts_double(x)")!.replace(/\bpub (fn|struct)/g, "$1");
  return templateRuntime + "\n" + numbers;
}
