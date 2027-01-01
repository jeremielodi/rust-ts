// The value of a cell of exceljs (excel.ts). Its type is known when the program runs: a text, a number, a
// boolean, a date, a formula... The tests of JavaScript are kept, and what they prove gives the type:
//   typeof v === "string"           → v.is_type("string")
//   if (typeof v === "number") v    → v.as_number(): a double
//   v instanceof Date               → v.is_date()
//   v as string                     → v.as_text(): an error when the cell holds something else
//   v === null, v ?? "", v?.toString(), String(v), Number(v), `${v}`, if (v)
// Each form becomes a call in its place in the tree, before the other analyses read it.

import type { Expr, IfStmt, Stmt } from "../ast.js";
import { isNonNull } from "../nonNull.js";
import { fail, type Ctx } from "./context.js";
import { inferType } from "./expr.js";
import { BOOL, CELL_VALUE, DATE, F64, STRING, isNumeric, isString, renderType, resolveType, type Ty } from "./types.js";

/** `null`, in a module that imports exceljs (parser.ts). */
export const EXCEL_NULL = "xl:null";

/** What a test proves of a value: its type. */
interface Fact { place: string; type: "string" | "number" | "boolean" | "date"; pos: number }
type Facts = { yes: Fact[]; no: Fact[] };
const NOTHING: Facts = { yes: [], no: [] };

const isNull = (e: Expr): boolean => e.kind === "Identifier" && e.name === EXCEL_NULL;
const isMissing = (e: Expr): boolean => isNull(e) || e.kind === "Identifier" && (e.name === "None" || e.name === "undefined");

// An expression that is not the value of a cell stays so once its type is known: it is not tested again.
const others = new WeakSet<object>();
// A parameter whose type is not found yet: the test is read again later.
let undecided = false;
function isCellValue(e: Expr, ctx: Ctx): boolean {
  if (others.has(e) || e.kind === "Literal" || e.kind === "ArrowExpr" || e.kind === "ObjectExpr" || e.kind === "ArrayExpr" || e.kind === "TemplateExpr" || isMissing(e)) return false;
  const t = inferType(e, ctx);
  if (t.name === CELL_VALUE.name) return true;
  if (t.name !== "_") others.add(e); else undecided = true;
  return false;
}

function replace(e: object, by: object): void {
  const node = e as Record<string, unknown>;
  for (const key of Object.keys(node)) delete node[key];
  Object.assign(node, by);
}

const call = (object: Expr, name: string, args: Expr[] = [], pos = object.pos): Expr =>
  ({ kind: "CallExpr", callee: { kind: "MemberExpr", object, property: "val:" + name, pos }, args, pos });
const not = (e: Expr): Expr => ({ kind: "UnaryExpr", op: "!", operand: e, pos: e.pos } as Expr);

/** `v` or `row.getCell(1).value`: the same text twice is the same value. */
function placeOf(e: Expr): string | undefined {
  if (e.kind === "Identifier") return e.name;
  // cell.value is already a call.
  if (e.kind === "CallExpr" && e.callee.kind === "MemberExpr" && (e.callee.property === "get:value" || e.callee.property === "get:note") && !e.args.length) return member(e.callee.object, e.callee.property.slice(4));
  return e.kind === "MemberExpr" ? member(e.object, e.property) : undefined;
}
function member(object: Expr, name: string): string | undefined {
  const of = object.kind === "ThisExpr" ? "this" : object.kind === "Identifier" || object.kind === "MemberExpr" ? placeOf(object) : undefined;
  return of && `${of}.${name}`;
}

/** The value that `v === null` or `v === undefined` tests: [v, the operator]. */
function missingTest(e: Expr): [Expr, string, boolean] | undefined {
  if (e.kind !== "BinaryExpr" || e.op !== "===" && e.op !== "!==") return undefined;
  return isMissing(e.right) ? [e.left, e.op, isNull(e.right)] : isMissing(e.left) ? [e.right, e.op, isNull(e.left)] : undefined;
}

/** `v === null || v === undefined` is `v == null`. */
function bothMissing(e: Expr & { kind: "BinaryExpr" }, ctx: Ctx): boolean {
  const a = missingTest(e.left), b = missingTest(e.right);
  if (!a || !b || a[1] !== b[1] || a[2] === b[2] || a[1] !== (e.op === "||" ? "===" : "!==")) return false;
  const place = placeOf(a[0]);
  if (!place || place !== placeOf(b[0]) || !isCellValue(a[0], ctx)) return false;
  replace(e, { ...e.left, op: a[1].slice(0, 2), right: { kind: "Identifier", name: "None", pos: e.pos }, left: a[0] });
  return true;
}

const TYPES: Record<string, Fact["type"]> = { string: "string", number: "number", boolean: "boolean" };

const done = new WeakSet<object>();

/** The condition of a node, read once the types of its values are known. */
function conditionOf(node: object, e: Expr, ctx: Ctx): Facts {
  const before = undecided;
  undecided = false;
  done.add(node);
  const facts = condition(e, ctx);
  if (undecided) done.delete(node);
  undecided = before;
  return facts;
}

/** A condition: its tests become calls, and it gives what it proves. */
function condition(e: Expr, ctx: Ctx): Facts {
  if (e.kind === "UnaryExpr" && e.op === "!") {
    const { yes, no } = condition(e.operand, ctx);
    return { yes: no, no: yes };
  }
  if (e.kind === "BinaryExpr" && (e.op === "&&" || e.op === "||") && !bothMissing(e, ctx)) {
    const left = condition(e.left, ctx), and = e.op === "&&";
    narrow(e.right, and ? left.yes : left.no);
    const right = condition(e.right, ctx);
    return and ? { yes: [...left.yes, ...right.yes], no: [] } : { yes: [], no: [...left.no, ...right.no] };
  }
  const fact = written(e) ?? test(e, ctx);
  if (fact) return fact;
  if (isCellValue(e, ctx)) replace(e, call({ ...e }, "true"));
  return NOTHING;
}

/** What a test that is a call already proves: another analysis has read it before. */
function written(e: Expr): Facts | undefined {
  if (e.kind !== "CallExpr" || e.callee.kind !== "MemberExpr" || !["val:typeof", "val:date"].includes(e.callee.property)) return undefined;
  const place = placeOf(e.callee.object), name = e.args[0];
  const type = e.callee.property === "val:date" ? "date" : name?.kind === "Literal" ? TYPES[String(name.value)] : undefined;
  return place && type ? { yes: [{ place, type, pos: e.pos }], no: [] } : NOTHING;
}

/** A comparison of the type or of the value of a cell. */
function test(e: Expr, ctx: Ctx): Facts | undefined {
  if (e.kind !== "BinaryExpr") return undefined;
  if (e.op === "instanceof") {
    if (e.right.kind !== "Identifier" || e.right.name !== "Date" || !isCellValue(e.left, ctx)) return undefined;
    replace(e, call(e.left, "date", [], e.pos));
    return written(e);
  }
  if (!["===", "!==", "==", "!="].includes(e.op)) return undefined;
  const equal = e.op[0] === "=", pos = e.pos;
  for (const [side, other] of [[e.left, e.right], [e.right, e.left]] as const) {
    if (side.kind === "UnaryExpr" && side.op === "typeof" && isCellValue(side.operand, ctx)) {
      if (other.kind !== "Literal" || typeof other.value !== "string") return fail("typeof is compared with a string literal", other.pos, 'e.g. typeof value === "string"');
      const found = call(side.operand, "typeof", [other], pos), { yes } = written(found)!;
      replace(e, equal ? found : not(found));
      return equal ? { yes, no: [] } : { yes: [], no: yes };
    }
    if (isMissing(other) && isCellValue(side, ctx)) {
      // The result of a formula and the note of a cell are undefined, the value of a cell is null.
      const result = inferType(side, ctx).absent;
      if (e.op.length === 3 && result && isNull(other)) fail("a formula without result and a cell without note give undefined, not null", pos, `write ${e.op} undefined`);
      if (e.op.length === 3 && !result && !isNull(other)) fail("exceljs gives null for an empty cell, not undefined", pos, `write ${e.op} null, or ${e.op.slice(0, 2)} undefined, which accepts both`);
      replace(e, equal ? call(side, "empty", [], pos) : not(call(side, "empty", [], pos)));
      return NOTHING;
    }
    if (isCellValue(side, ctx)) {
      const t = inferType(other, ctx);
      if (e.op.length === 2) fail("compare the value of a cell with === or !==", pos);
      if (!isNumeric(t) && !isString(t) && t.name !== BOOL.name) fail("the value of a cell is compared with a text, a number or a boolean", other.pos, "cell.text === other.text");
      const found = call(side, "equals", [other], pos);
      replace(e, equal ? found : not(found));
      return NOTHING;
    }
  }
  return undefined;
}

// ---------- what a test proves ----------

const TARGETS: Record<Fact["type"], string> = { string: "string", number: "double", boolean: "boolean", date: "Date" };

/** The reads of the value, in the code where its type is proved. Undefined: this code changes the value. */
function narrow(code: unknown, facts: Fact[]): void {
  for (const fact of facts) narrowOne(code, fact);
}

/** Gives true when the value is changed: what follows is not proved any more. */
function narrowOne(node: unknown, fact: Fact): boolean {
  if (Array.isArray(node)) return node.some(n => narrowOne(n, fact));
  if (!node || typeof node !== "object") return false;
  const n = node as Record<string, unknown> & { kind?: string };
  const root = fact.place.split(".")[0];
  if ((n.kind === "LoopStmt" || n.kind === "ForOfStmt" || n.kind === "ArrowExpr" || n.kind === "FnDecl") && changes(n, fact)) return n.kind !== "ArrowExpr" && n.kind !== "FnDecl";
  // Another variable with the same name.
  if (n.kind === "ArrowExpr" && (n.params as { name: string }[]).some(p => p.name === root)) return false;
  if (n.kind === "LetDecl" && n.name === root) return true;
  if (n.kind === "ForOfStmt" && n.name === root) return narrowOne(n.iterable, fact);
  if (n.kind === "UnaryExpr" && n.op === "typeof") return false;
  // Already read by another test, or as another type: v.as_text()
  const callee = n.kind === "CallExpr" ? n.callee as Expr : undefined;
  if (callee?.kind === "MemberExpr" && callee.property.startsWith("val:") && placeOf(callee.object) === fact.place) return narrowOne(n.args, fact);
  if (n.kind === "AssignExpr") {
    narrowOne(n.value, fact);
    const target = n.target as Expr;
    if (placeOf(target) === fact.place || placeOf(target) === root) return true;
    return narrowOne((target as { object?: unknown }).object, fact);
  }
  if (n.kind === "IfStmt") {
    narrowOne(n.test, fact);
    const then = narrowOne(n.then, fact), otherwise = narrowOne(n.else, fact);
    return then || otherwise;
  }
  if (n.kind === "CastExpr" && placeOf(n.value as Expr) === fact.place) return false;
  if (n.kind && placeOf(n as unknown as Expr) === fact.place) {
    const value = { ...n } as unknown as Expr;
    replace(n, { kind: "CastExpr", value, target: { kind: "TypeRef", name: TARGETS[fact.type], args: [], pos: value.pos }, pos: value.pos });
    return false;
  }
  return Object.values(n).some(child => narrowOne(child, fact));
}

function changes(node: unknown, fact: Fact): boolean {
  if (Array.isArray(node)) return node.some(n => changes(n, fact));
  if (!node || typeof node !== "object") return false;
  const n = node as Record<string, unknown> & { kind?: string };
  if (n.kind === "AssignExpr" && [fact.place, fact.place.split(".")[0]].includes(placeOf(n.target as Expr))) return true;
  return Object.values(n).some(child => changes(child, fact));
}

function leaves(s: Stmt | undefined): boolean {
  if (!s) return false;
  if (s.kind === "Block") return leaves(s.body.at(-1));
  if (s.kind === "IfStmt") return leaves(s.then) && leaves(s.else);
  return s.kind === "ReturnStmt" || s.kind === "ThrowStmt" || s.kind === "LoopControl";
}

/** `if (typeof v === "string") { ... }`, and the code after `if (typeof v !== "string") return;`. */
export function narrowCellIf(s: IfStmt, rest: Stmt[], ctx: Ctx): void {
  if (done.has(s)) return;
  const { yes, no } = conditionOf(s, s.test, ctx);
  narrow(s.then, yes);
  if (s.else) narrow(s.else, no);
  if (leaves(s.then)) narrow(rest, no);
  else if (leaves(s.else)) narrow(rest, yes);
}

/** `while (v)`, `for (...; v; ...)` */
export function narrowCellLoop(s: { test?: Expr }, ctx: Ctx): void {
  if (s.test && !done.has(s)) conditionOf(s, s.test, ctx);
}

// ---------- the other forms ----------

const primitive = (t: Ty): boolean => isNumeric(t) || isString(t) || t.name === BOOL.name || t.name === DATE.name || t.name === CELL_VALUE.name;

/** An expression on the value of a cell becomes a call. True: read the expression again. */
export function lowerCellValue(e: Expr, ctx: Ctx): boolean {
  if (done.has(e)) return false;
  switch (e.kind) {
    case "BinaryExpr": {
      if (e.op === "&&" || e.op === "||") {
        if (bothMissing(e, ctx)) return true;
        if (e.op === "||" && isCellValue(e.left, ctx)) return either(e, "orelse", ctx);
        const left = conditionOf(e, e.left, ctx);
        narrow(e.right, e.op === "&&" ? left.yes : left.no);
        return false;
      }
      if (e.op === "??" && isCellValue(e.left, ctx)) return either(e, "or", ctx);
      if (e.op === "+") {
        // "total: " + cell.value
        for (const [side, other] of [[e.left, e.right], [e.right, e.left]] as const)
          if (isCellValue(side, ctx) && isString(inferType(other, ctx))) { replace(side, call({ ...side }, "string")); return true; }
        return false;
      }
      if (test(e, ctx)) return true;
      for (const side of [e.left, e.right])
        if (["<", ">", "<=", ">=", "-", "*", "/", "%", "**"].includes(e.op) && isCellValue(side, ctx)) fail(`the type of a cell is known when the program runs: \`${e.op}\` needs a number`, side.pos, 'if (typeof value === "number") ..., Number(value) or value as double');
      return false;
    }
    case "UnaryExpr":
      if (e.op === "!" && isCellValue(e.operand, ctx)) { replace(e.operand, call({ ...e.operand }, "true")); return true; }
      if (e.op === "+" && isCellValue(e.operand, ctx)) { replace(e, call(e.operand, "number", [], e.pos)); return true; }
      if (e.op === "typeof" && isCellValue(e.operand, ctx)) fail("typeof of a cell is compared with a string literal", e.pos, 'e.g. typeof value === "string"');
      return false;
    case "ConditionalExpr": {
      const { yes, no } = conditionOf(e, e.test, ctx);
      narrow(e.then, yes);
      narrow(e.else, no);
      return false;
    }
    case "TemplateExpr": {
      done.add(e);
      for (const span of e.spans) if (isCellValue(span.expr, ctx)) { span.expr = call(span.expr, "string"); done.delete(e); }
      return false;
    }
    case "OptionalExpr":
      // v?.toString(): nothing for an empty cell.
      if (!isCellValue(e.value, ctx)) return false;
      e.value = call(e.value, "present");
      return true;
    case "CastExpr": return cast(e, ctx);
    case "CallExpr": {
      const c = e.callee, arg = e.args[0];
      if (c.kind === "MemberExpr" && c.property === "toString" && !e.args.length && isCellValue(c.object, ctx)) { c.property = "val:string"; return true; }
      if (c.kind !== "Identifier" || e.args.length !== 1 || !arg || !["String", "Number", "Boolean"].includes(c.name) || !ctx.unbound(c.name) || !isCellValue(arg, ctx)) return false;
      replace(e, call(arg, c.name === "String" ? "string" : c.name === "Number" ? "number" : "true", [], e.pos));
      return true;
    }
  }
  return false;
}

function either(e: Expr & { kind: "BinaryExpr" }, name: string, ctx: Ctx): boolean {
  if (isMissing(e.right)) { replace(e, { ...e.left }); return true; }
  const t = inferType(e.right, ctx);
  if (!primitive(t)) fail(`the value of a cell is a text, a number, a boolean or a date, not \`${renderType(t)}\``, e.right.pos);
  replace(e, call(e.left, name, [e.right], e.pos));
  return true;
}

function cast(e: Expr & { kind: "CastExpr" }, ctx: Ctx): boolean {
  if (isNonNull(e)) {
    if (!isCellValue(e.value, ctx)) return false;
    replace(e, { ...e.value });
    return true;
  }
  const from = inferType(e.value, ctx), list = from.name === "Vec" && from.args[0]?.name === CELL_VALUE.name;
  if (from.name !== CELL_VALUE.name && !list) return false;
  const to = resolveType(e.target, ctx.types);
  // (cell.value as ExcelJS.CellFormulaValue).formula, row.values as ExcelJS.CellValue[]
  if (to.name === CELL_VALUE.name || list && to.name === "Vec" && to.args[0]?.name === CELL_VALUE.name) { replace(e, { ...e.value }); return true; }
  const name = isString(to) ? "asText" : to.name === F64.name ? "asNumber" : to.name === "i32" ? "asInt" : to.name === "i64" ? "asLong" : to.name === BOOL.name ? "asBool" : to.name === DATE.name ? "asDate" : undefined;
  if (list || !name) return fail(`the value of a cell cannot be read as \`${renderType(to)}\``, e.pos, "as string, as double, as int, as long, as boolean or as Date");
  replace(e, call(e.value, name, [], e.pos));
  return true;
}

/** `null` outside the value of a cell. */
export function refuseNull(e: Expr): void {
  if (isNull(e)) fail("`null` is not allowed in rust-ts", e.pos, "use undefined for a missing value; null is only the value of an empty cell of exceljs");
}

/** The result of each call, and whether it can throw. */
export const VALUE_CALLS: Record<string, { ret: Ty; method: string; fails?: boolean }> = {
  typeof: { ret: BOOL, method: "is_type" }, date: { ret: BOOL, method: "is_date" }, empty: { ret: BOOL, method: "is_empty" }, true: { ret: BOOL, method: "is_true" },
  equals: { ret: BOOL, method: "equals" }, string: { ret: STRING, method: "string" }, number: { ret: F64, method: "number" },
  present: { ret: { name: "Option", args: [CELL_VALUE] } as Ty, method: "present" }, or: { ret: CELL_VALUE, method: "or" }, orelse: { ret: CELL_VALUE, method: "or_else" },
  asText: { ret: STRING, method: "as_text", fails: true }, asNumber: { ret: F64, method: "as_number", fails: true }, asBool: { ret: BOOL, method: "as_bool", fails: true },
  asInt: { ret: { name: "i32", args: [] } as Ty, method: "as_int", fails: true }, asLong: { ret: { name: "i64", args: [] } as Ty, method: "as_long", fails: true },
  asDate: { ret: DATE, method: "as_date", fails: true },
};
