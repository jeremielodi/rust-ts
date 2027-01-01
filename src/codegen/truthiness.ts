// Optional values in conditions, with the truthiness of JavaScript.
// `if (user)`, `if (!name)`, `while (next)`, `user && user.active`, `name ? a : b`: an
// Option<T> is true when it holds a value that JavaScript sees as true: an object or an
// array, a string that is not empty, a number other than 0 and NaN, `true`.
// The tested variable holds its value where TypeScript narrows it:
//   if (name) { ... }        → if let Some(name) = name.as_deref().filter(|&name| !name.is_empty()) { ... }
//   if (!user) { return; }   → let Some(user) = user else { return; };
//   n && n > 2               → n.is_some_and(|n| n != 0 && n > 2)
// The values that are not optional are in plainTruth.ts.

import type { BinaryExpr, Expr, IfStmt, Stmt } from "../ast.js";
import { EXCEL_FILE, fail, forEachExpr, rustName, type Ctx, type VarInfo } from "./context.js";
import { ATOM, UNARY, emitExpr, emitRecordRef, inferType, wrap } from "./expr.js";
import { binding, movesCallback, narrowed, noneTest, presentValue, writes, type OptionNarrowing } from "./optional.js";
import { openFields } from "./narrowing.js";
import { isBigInt, isCopy, isFloat, isInt, isKnown, isString, renderType, type Ty } from "./types.js";
import { asCondition, emitValueTest, isTestedValue, requireBoolean } from "./plainTruth.js";
import { changesValue, writableBinding } from "./optionalWrites.js";

/** The value type of an optional operand. */
function optionInner(e: Expr, ctx: Ctx): Ty | undefined {
  const t = inferType(e, ctx);
  return t.name === "Option" && t.args[0] && isKnown(t.args[0]) ? t.args[0] : undefined;
}

const isLogical = (e: Expr): e is BinaryExpr => e.kind === "BinaryExpr" && (e.op === "&&" || e.op === "||");
const isNot = (e: Expr): e is Expr & { kind: "UnaryExpr" } => e.kind === "UnaryExpr" && e.op === "!";

/** The condition tests a value that is not a boolean, directly or through `!`, `&&` and `||`. */
export function isTruthyCondition(e: Expr, ctx: Ctx): boolean {
  if (isNot(e)) return isTruthyCondition(e.operand, ctx);
  // typeof value === "number" && value > 4: the first test gives the type of the second one.
  if (isLogical(e) && ctx.getters.has(EXCEL_FILE)) inferType(e, ctx);
  if (isLogical(e)) return isTruthyCondition(e.left, ctx) || isTruthyCondition(e.right, ctx);
  return !!optionInner(e, ctx) || isTestedValue(inferType(e, ctx), ctx);
}

/** `a && b && c` → [a, b, c]. */
function flatten(e: Expr, op: "&&" | "||"): Expr[] {
  return e.kind === "BinaryExpr" && e.op === op ? [...flatten(e.left, op), e.right] : [e];
}

/** JavaScript's truthiness of a present value `v`; undefined when every value is true (objects, arrays). */
export function valueTest(t: Ty, v: string, negated: boolean): string | undefined {
  if (isString(t)) return negated ? `${v}.is_empty()` : `!${v}.is_empty()`;
  if (isBigInt(t)) return `${v}.sign() ${negated ? "==" : "!="} num_bigint::Sign::NoSign`;
  if (isInt(t)) return `${v} ${negated ? "==" : "!="} 0`;
  if (isFloat(t)) return negated ? `${v} == 0.0 || ${v}.is_nan()` : `${v} != 0.0 && !${v}.is_nan()`;
  if (t.name === "bool") return negated ? `!${v}` : v;
  return undefined;
}

/** The closure parameter that receives the value of `e`. */
function parameter(e: Expr, ctx: Ctx): string {
  if (e.kind === "Identifier") return ctx.lookup(e.name)?.rustName ?? rustName(e.name);
  if (e.kind === "MemberExpr") return rustName(e.property);
  return "value";
}

/** `user` → `user.is_some()`, `name` → `name.as_deref().is_some_and(|name| !name.is_empty())`. */
function optionTest(e: Expr, inner: Ty, ctx: Ctx, negated: boolean): string {
  // A recursive link (`next?: Node`, an Option<Box<Node>>) is tested in place, without reading a copy.
  const link = e.kind === "MemberExpr" && ctx.types.get(inferType(e.object, ctx).name)?.fields.get(e.property)?.boxedLink;
  const code = link && e.kind === "MemberExpr" ? `${wrap(e.object, ctx, ATOM)}.${rustName(e.property)}` : wrap(e, ctx, ATOM);
  if (inner.name === "bool") return `${code} ${negated ? "!=" : "=="} Some(true)`;
  const p = parameter(e, ctx);
  const test = valueTest(inner, p, negated);
  if (!test) return `${emitRecordRef(e, ctx) ?? code}.${negated ? "is_none" : "is_some"}()`;
  return `${isString(inner) ? code + ".as_deref()" : code}.${negated ? "is_none_or" : "is_some_and"}(|${p}| ${test})`;
}

export function emitTagGuard(e: Expr, ctx: Ctx): string {
  // The comparison of the tag is already consumed. Check the remaining operand
  // as a condition in the scope where its payload fields are available.
  requireBoolean(e, "&&", ctx);
  const t = inferType(e, ctx);
  if (isKnown(t) && t.name !== "bool" && !isTruthyCondition(e, ctx))
    fail("the condition after a tag comparison must be a boolean", e.pos);
  return emitCondition(e, ctx);
}

/**
 * The code of a condition: an optional value tested as JavaScript does, `!`, `&&` and `||`
 * over such tests, or a boolean.
 */
export function emitCondition(e: Expr, ctx: Ctx): string {
  return asCondition(e, () => isTruthyCondition(e, ctx) ? condition(e, ctx, false) : emitExpr(e, ctx));
}

/** `!x` where x is optional, or a negation over such tests. */
export function emitNegatedCondition(e: Expr, ctx: Ctx): string | undefined {
  return isNot(e) && isTruthyCondition(e.operand, ctx) ? asCondition(e.operand, () => condition(e.operand, ctx, true)) : undefined;
}

function condition(e: Expr, ctx: Ctx, negated: boolean): string {
  const inner = optionInner(e, ctx);
  if (inner) return optionTest(e, inner, ctx, negated);
  if (isNot(e)) return asCondition(e.operand, () => condition(e.operand, ctx, !negated));
  if (isLogical(e)) return negated ? `!(${logical(e, ctx)})` : logical(e, ctx);
  const t = inferType(e, ctx);
  if (isTestedValue(t, ctx)) return emitValueTest(e, t, negated, ctx);
  if (isKnown(t) && t.name !== "bool")
    fail(`the condition must be a boolean, not \`${renderType(t)}\``, e.pos, "compare explicitly, e.g. `if (x != 0)`");
  return negated ? `!${wrap(e, ctx, UNARY)}` : emitExpr(e, ctx);
}

/** An operand of `&&` / `||`: `a || b` is parenthesized under `&&`. */
function operand(e: Expr, op: string, ctx: Ctx): string {
  if (!isLogical(e)) requireBoolean(e, op, ctx);
  if (!isTruthyCondition(e, ctx)) {
    const t = inferType(e, ctx);
    if (isKnown(t) && t.name !== "bool") fail(`\`${op}\` applies to booleans`, e.pos, "compare explicitly, e.g. `x != 0`");
    // The precedences of expr.ts: `||` is 4, `&&` is 5.
    return wrap(e, ctx, op === "&&" ? 5 : 4);
  }
  const code = condition(e, ctx, false);
  return op === "&&" && e.kind === "BinaryExpr" && e.op === "||" ? `(${code})` : code;
}

/** The expressions read a variable. */
function reads(name: string, exprs: Expr[]): boolean {
  let found = false;
  forEachExpr(exprs.map((expr): Stmt => ({ kind: "ExprStmt", expr, pos: expr.pos })), e => { if (e.kind === "Identifier" && e.name === name) found = true; });
  return found;
}

/** The value of a narrowed variable seen by a closure: a copy, a `&str` or a reference. */
function closureValue(variable: VarInfo, inner: Ty): { source: string; info: (v: VarInfo) => VarInfo } {
  const source = presentValue(variable, inner);
  if (isCopy(inner)) return { source, info: v => ({ rustName: v.rustName, ty: inner, mutable: false }) };
  return {
    source,
    info: v => ({ rustName: v.rustName, ty: inner, mutable: false, mode: "ref" }),
  };
}

/**
 * The first test of a chain, on an optional variable: `x` or `x !== undefined` before `&&`,
 * `!x` or `x === undefined` before `||`. `truthy`: the test of JavaScript, not only presence.
 */
function presence(first: Expr, op: "&&" | "||"): { subject: Expr; truthy: boolean } | undefined {
  const none = noneTest(first);
  if (none && none.present === (op === "&&") && none.subject.kind === "Identifier") return { subject: none.subject, truthy: false };
  if (op === "&&" && first.kind === "Identifier") return { subject: first, truthy: true };
  if (op === "||" && isNot(first) && first.operand.kind === "Identifier") return { subject: first.operand, truthy: true };
  return undefined;
}

/**
 * `n && n > 2` → `n.is_some_and(|n| n != 0 && n > 2)`: the operands after the optional
 * variable see its value; `!u || u.admin` → `u.as_ref().is_none_or(|u| u.admin)`.
 */
function logical(e: BinaryExpr, ctx: Ctx): string {
  return narrowedChain(e, ctx) ?? (() => {
    const op = e.op as "&&" | "||";
    return flatten(e, op).map(x => operand(x, op, ctx)).join(` ${op} `);
  })();
}

/**
 * `x !== undefined && x > 1` → `x.is_some_and(|x| x > 1)`, `x === undefined || x < 0` →
 * `x.is_none_or(|x| x < 0)`: the tests after the first one see the value, as TypeScript narrows it.
 */
export function narrowedChain(e: Expr, ctx: Ctx): string | undefined {
  if (!isLogical(e)) return undefined;
  // `u.age !== undefined && u.age > 17`: the field is a variable in the chain (narrowing.ts).
  ctx.pushScope();
  const close = openFields(e, [], ctx);
  try {
    return openChain(e, ctx);
  } finally {
    close();
    ctx.popScope();
  }
}

function openChain(e: BinaryExpr, ctx: Ctx): string | undefined {
  const op = e.op as "&&" | "||";
  const [first, ...rest] = flatten(e, op);
  const p0 = presence(first!, op);
  const n = p0 ? narrowed({ subject: p0.subject }, ctx) : undefined;
  if (n && p0 && rest.length && reads(n.name, rest)) {
    const p = n.v.rustName;
    const value = closureValue(n.v, n.inner);
    const test = p0.truthy ? valueTest(n.inner, p, op === "||") : undefined;
    ctx.pushScope();
    ctx.declare(n.name, value.info(n.v));
    const body = [...(test ? [test] : []), ...operands(rest, op, ctx)].join(` ${op} `);
    ctx.popScope();
    return `${value.source}.${op === "&&" ? "is_some_and" : "is_none_or"}(|${p}| ${body})`;
  }
  return undefined;
}

/** The operands after a narrowed one: `a !== undefined && b !== undefined && a < b` narrows `b` too. */
function operands(rest: Expr[], op: "&&" | "||", ctx: Ctx): string[] {
  const [first, ...more] = rest;
  if (!first) return [];
  if (more.length) {
    const chain = narrowedChain(rest.reduce((left, right): Expr => ({ kind: "BinaryExpr", op, left, right, pos: left.pos })), ctx);
    if (chain) return [chain];
  }
  return [operand(first, op, ctx), ...operands(more, op, ctx)];
}

/** A variable narrowed by a truthy test, with the tests that follow it in the `&&` chain. */
interface Narrowing extends OptionNarrowing {
  rest: Expr[];
  /** Tested as JavaScript does (`if (x)`), not only for presence (`if (x !== undefined && ...)`). */
  truthy: boolean;
}

/**
 * `if (x)` / `x && cond` where the branch reads `x`: the branch sees the value. An optional
 * boolean is not narrowed (its value is `true` there).
 */
function narrowing(test: Expr, body: Stmt[], ctx: Ctx): Narrowing | undefined {
  const [first, ...rest] = flatten(test, "&&");
  const p0 = first && presence(first, "&&");
  if (!p0) return undefined;
  const n = narrowed({ subject: p0.subject }, ctx);
  if (!n || (p0.truthy && n.inner.name === "bool")) return undefined;
  n.inPlace = changesValue(n.name, n.v, n.inner, body, ctx);
  if (!n.inPlace && writes(n.name, body, ctx)) return undefined;
  let read = false;
  forEachExpr(body, e => { if (e.kind === "Identifier" && e.name === n.name) read = true; });
  return read ? { ...n, rest, truthy: p0.truthy } : undefined;
}

/** The closure of `.filter`: the value test of JavaScript, then the other tests. */
function filter(n: Narrowing, info: VarInfo, ctx: Ctx, extra: (ctx: Ctx) => string[], byValue: boolean): string {
  const p = n.v.rustName;
  const test = n.truthy ? valueTest(n.inner, p, false) : undefined;
  ctx.pushScope();
  ctx.declare(n.name, info);
  const parts = [...(test ? [test] : []), ...extra(ctx)];
  ctx.popScope();
  if (!parts.length) return "";
  return `.filter(|${byValue ? "&" : ""}${p}| ${parts.join(" && ")})`;
}

/** `if (name) { ... }` → `if let Some(name) = name.as_deref().filter(|&name| !name.is_empty())`. */
function presentHead(n: Narrowing, ctx: Ctx, owned = false): { head: string; declare: () => void } {
  const b = binding(n, owned);
  const name = n.v.rustName;
  const plain = !(n.truthy && valueTest(n.inner, name, false)) && !n.rest.length;
  // A copy, a `&str`, or a reference to the value: `&x` alone, `x.as_ref()` before `.filter`.
  // The copy of a field is filtered by reference.
  const cloned = !!n.v.place?.clone;
  const source = n.inPlace ? writableBinding(n.v, n.inner, !plain).source : plain || cloned || isCopy(n.inner) || isString(n.inner) ? b.source : presentValue(n.v, n.inner);
  const seen: VarInfo = cloned || n.inPlace ? { ...b.info, mode: "ref" } : b.info;
  const code = plain ? "" : filter(n, seen, ctx, () => operands(n.rest, "&&", ctx), !cloned && !n.inPlace);
  return { head: `let Some(${name}) = ${source}${code}`, declare: () => ctx.declare(n.name, b.info) };
}

/** `if (x) { ... }` (and `if (x && cond)`) where the branch reads `x`: `if let Some(x) = ...`. */
export function truthyBranch(s: IfStmt, ctx: Ctx): { head: string; declare: () => void } | undefined {
  const all = presentValues(s.test, [s.then], ctx);
  if (all) return all;
  const n = narrowing(s.test, [s.then], ctx);
  return n && presentHead(n, ctx, !n.rest.length && movesCallback(n, s.then, ctx));
}

/** `x ? a : b` where `a` reads `x`: `if let Some(x) = ... { a } else { b }`. */
export function truthyTernary(test: Expr, then: Expr, ctx: Ctx): { head: string; declare: () => void } | undefined {
  const all = presentValues(test, [{ kind: "ExprStmt", expr: then, pos: then.pos }], ctx);
  if (all) return all;
  const n = narrowing(test, [{ kind: "ExprStmt", expr: then, pos: then.pos }], ctx);
  return n && presentHead(n, ctx);
}

/** The type of `then` in `x ? then : other`, where `x` holds its value. */
export function narrowedType(test: Expr, then: Expr, ctx: Ctx, typeOf: () => Ty): Ty {
  const body: Stmt[] = [{ kind: "ExprStmt", expr: then, pos: then.pos }];
  const all = presentValues(test, body, ctx);
  const n = all ? undefined : narrowing(test, body, ctx);
  if (!all && !n) return typeOf();
  ctx.pushScope();
  if (all) all.declare();
  else if (n) ctx.declare(n.name, binding(n, false).info);
  try {
    return typeOf();
  } finally {
    ctx.popScope();
  }
}

type Narrowed = { head: string; declare: () => void };

/** The variables that every operand of a chain tests, when the code reads two of them or more. */
function several(test: Expr, op: "&&" | "||", body: Stmt[], ctx: Ctx): (OptionNarrowing & { truthy: boolean })[] | undefined {
  const parts = flatten(test, op);
  if (parts.length < 2) return undefined;
  const found: (OptionNarrowing & { truthy: boolean })[] = [];
  let used = 0;
  for (const part of parts) {
    const p = presence(part, op);
    const n = p && narrowed({ subject: p.subject }, ctx);
    if (!p || !n || (p.truthy && n.inner.name === "bool") || found.some(f => f.name === n.name)) return undefined;
    n.inPlace = op === "&&" && changesValue(n.name, n.v, n.inner, body, ctx);
    if ((!n.inPlace && writes(n.name, body, ctx)) || (n.v.decl && op === "||" && ctx.mutated.has(n.v.decl))) return undefined;
    let read = false;
    forEachExpr(body, e => { if (e.kind === "Identifier" && e.name === n.name) read = true; });
    if (read) used++;
    found.push({ ...n, truthy: p.truthy });
  }
  return used > 1 ? found : undefined;
}

const tuple = (parts: string[]): string => `(${parts.join(", ")})`;

/** `if (a !== undefined && b) { ... }` → `if let (Some(a), Some(b)) = (a, b.filter(...)) { ... }`. */
function presentValues(test: Expr, body: Stmt[], ctx: Ctx): Narrowed | undefined {
  const found = several(test, "&&", body, ctx);
  if (!found) return undefined;
  const heads = found.map(n => ({ n, ...presentHead({ ...n, rest: [] }, ctx) }));
  const prefix = (n: OptionNarrowing) => `let Some(${n.v.rustName}) = `;
  const names = found.map(n => reads(n.name, expressions(body)) ? `Some(${n.v.rustName})` : "Some(_)");
  return { head: `let ${tuple(names)} = ${tuple(heads.map(h => h.head.slice(prefix(h.n).length)))}`, declare: () => heads.forEach(h => h.declare()) };
}

/** `if (a === undefined || !b) { return; }` → `let (Some(a), Some(b)) = (a, b.filter(...)) else { return; };`. */
export function absentValues(s: IfStmt, ctx: Ctx, leaves: (body: Stmt[]) => boolean): Narrowed | undefined {
  if (s.else || !leaves(s.then.kind === "Block" ? s.then.body : [s.then])) return undefined;
  const after = ctx.following.get(s) ?? [];
  const found = several(s.test, "||", after, ctx);
  if (!found) return undefined;
  const names = found.map(n => reads(n.name, expressions(after)) ? `Some(${n.v.rustName})` : "Some(_)");
  const values = found.map(n => keptValue({ ...n, rest: [] }, [], ctx));
  return { head: `let ${tuple(names)} = ${tuple(values)} else {`, declare: () => found.forEach(n => ctx.declare(n.name, binding(n, true).info)) };
}

function expressions(body: Stmt[]): Expr[] {
  const found: Expr[] = [];
  forEachExpr(body, e => { found.push(e); });
  return found;
}

/** The value that a guard keeps: `x`, or `x.filter(|x| ...)` with the tests that it passes. */
function keptValue(n: Narrowing, rest: Expr[], ctx: Ctx): string {
  const b = binding(n, true);
  const place = n.v.place;
  const byRef = place ? !place.clone : n.v.mode === "ref" || n.v.mode === "mut";
  const copy = isCopy(n.inner);
  // The closure sees the value by reference (a copy for Copy types).
  const info: VarInfo = { rustName: n.v.rustName, ty: n.inner, mutable: false, ...(!copy && { mode: "ref" as const }) };
  const code = filter(n, info, ctx, c => rest.map(x => keep(x, c)), copy || byRef);
  return (code && byRef && !copy && !place ? `${n.v.rustName}.as_ref()` : b.source) + code;
}

/**
 * `if (!x) { return; }` with no else, where the next statements read `x`:
 * `let Some(x) = x else { return; };` (with `.filter` for the strings and numbers of
 * JavaScript that are false), and `x` holds the value after it. `if (!x || cond)` keeps
 * the value that passes the other tests too.
 */
export function truthyGuard(s: IfStmt, ctx: Ctx, leaves: (body: Stmt[]) => boolean): { head: string; declare: () => void } | undefined {
  if (s.else) return undefined;
  const [first, ...rest] = flatten(s.test, "||");
  if (!first || !isNot(first) || first.operand.kind !== "Identifier") return undefined;
  const subject = first.operand;
  const n = narrowed({ subject }, ctx);
  if (!n || n.inner.name === "bool") return undefined;
  const after = ctx.following.get(s) ?? [];
  let read = false;
  forEachExpr(after, e => { if (e.kind === "Identifier" && e.name === n.name) read = true; });
  if (!read || !leaves(s.then.kind === "Block" ? s.then.body : [s.then])) return undefined;
  if (n.v.decl && ctx.mutated.has(n.v.decl)) fail(`\`${n.name}\` is modified: it cannot be narrowed after this test`, subject.pos,
    `declare it with const, or read it with ${n.name} ?? defaultValue`);
  const b = binding(n, true);
  return { head: `let Some(${n.v.rustName}) = ${keptValue({ ...n, rest: [], truthy: true }, rest, ctx)} else {`, declare: () => ctx.declare(n.name, b.info) };
}

/** A test of `if (!x || test) { return; }` turned into the condition the value keeps. */
function keep(e: Expr, ctx: Ctx): string {
  const code = condition(e, ctx, true);
  return isLogical(e) ? `(${code})` : code;
}

/** `const name = f(); if (!name) { return; }`: the `.filter` that drops the empty string, 0 and NaN. */
export function letElseFilter(test: Expr, inner: Ty, name: string): string {
  if (!isNot(test)) return "";
  const v = valueTest(inner, name, false);
  return v ? `.filter(|${isCopy(inner) ? "&" : ""}${name}| ${v})` : "";
}

/** Code that a method call can follow: `if ...`, `a ?? b`, ... are parenthesized. */
export function receiver(code: string): string {
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < code.length; i++) {
    const c = code[i]!;
    if (quoted) { if (c === "\\") i++; else if (c === '"') quoted = false; continue; }
    if (c === '"') quoted = true;
    else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (c === " " && depth === 0) return `(${code})`;
  }
  return code;
}
