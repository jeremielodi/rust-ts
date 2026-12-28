// Optional values in conditions, with the truthiness of JavaScript.
// `if (user)`, `if (!name)`, `while (next)`, `user && user.active`, `name ? a : b`: an
// Option<T> is true when it holds a value that JavaScript sees as true: an object or an
// array, a string that is not empty, a number other than 0 and NaN, `true`.
// The tested variable holds its value where TypeScript narrows it:
//   if (name) { ... }        → if let Some(name) = name.as_deref().filter(|&name| !name.is_empty()) { ... }
//   if (!user) { return; }   → let Some(user) = user else { return; };
//   n && n > 2               → n.is_some_and(|n| n != 0 && n > 2)
// A value that is not optional keeps the rule of rust-ts: a condition is a boolean.

import type { BinaryExpr, Expr, IfStmt, Stmt } from "../ast.js";
import { fail, forEachExpr, rustName, type Ctx, type VarInfo } from "./context.js";
import { ATOM, UNARY, emitExpr, inferType, wrap } from "./expr.js";
import { binding, narrowed, noneTest, writes } from "./optional.js";
import { isCopy, isFloat, isInt, isKnown, isString, renderType, type Ty } from "./types.js";

/** The value type of an optional operand. */
function optionInner(e: Expr, ctx: Ctx): Ty | undefined {
  const t = inferType(e, ctx);
  return t.name === "Option" && t.args[0] && isKnown(t.args[0]) ? t.args[0] : undefined;
}

const isLogical = (e: Expr): e is BinaryExpr => e.kind === "BinaryExpr" && (e.op === "&&" || e.op === "||");
const isNot = (e: Expr): e is Expr & { kind: "UnaryExpr" } => e.kind === "UnaryExpr" && e.op === "!";

/** The condition tests an optional value, directly or through `!`, `&&` and `||`. */
export function isTruthyCondition(e: Expr, ctx: Ctx): boolean {
  if (isNot(e)) return isTruthyCondition(e.operand, ctx);
  if (isLogical(e)) return isTruthyCondition(e.left, ctx) || isTruthyCondition(e.right, ctx);
  return !!optionInner(e, ctx);
}

/** `a && b && c` → [a, b, c]. */
function flatten(e: Expr, op: "&&" | "||"): Expr[] {
  return e.kind === "BinaryExpr" && e.op === op ? [...flatten(e.left, op), e.right] : [e];
}

/** JavaScript's truthiness of a present value `v`; undefined when every value is true (objects, arrays). */
export function valueTest(t: Ty, v: string, negated: boolean): string | undefined {
  if (isString(t)) return negated ? `${v}.is_empty()` : `!${v}.is_empty()`;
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
  if (!test) return `${code}.${negated ? "is_none" : "is_some"}()`;
  return `${isString(inner) ? code + ".as_deref()" : code}.${negated ? "is_none_or" : "is_some_and"}(|${p}| ${test})`;
}

export function emitTagGuard(e: Expr, ctx: Ctx): string {
  // The comparison of the tag is already consumed. Check the remaining operand
  // as a condition in the scope where its payload fields are available.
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
  return isTruthyCondition(e, ctx) ? condition(e, ctx, false) : emitExpr(e, ctx);
}

/** `!x` where x is optional, or a negation over such tests. */
export function emitNegatedCondition(e: Expr, ctx: Ctx): string | undefined {
  return isNot(e) && isTruthyCondition(e.operand, ctx) ? condition(e.operand, ctx, true) : undefined;
}

function condition(e: Expr, ctx: Ctx, negated: boolean): string {
  const inner = optionInner(e, ctx);
  if (inner) return optionTest(e, inner, ctx, negated);
  if (isNot(e)) return condition(e.operand, ctx, !negated);
  if (isLogical(e)) return negated ? `!(${logical(e, ctx)})` : logical(e, ctx);
  const t = inferType(e, ctx);
  if (isKnown(t) && t.name !== "bool")
    fail(`the condition must be a boolean, not \`${renderType(t)}\``, e.pos, "compare explicitly, e.g. `if (x != 0)`");
  return negated ? `!${wrap(e, ctx, UNARY)}` : emitExpr(e, ctx);
}

/** An operand of `&&` / `||`: `a || b` is parenthesized under `&&`. */
function operand(e: Expr, op: string, ctx: Ctx): string {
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
function closureValue(name: string, inner: Ty): { source: string; info: (v: VarInfo) => VarInfo } {
  if (isCopy(inner)) return { source: name, info: v => ({ rustName: v.rustName, ty: inner, mutable: false }) };
  return {
    source: `${name}.${isString(inner) ? "as_deref" : "as_ref"}()`,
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
  const op = e.op as "&&" | "||";
  const [first, ...rest] = flatten(e, op);
  const p0 = presence(first!, op);
  const n = p0 ? narrowed({ subject: p0.subject }, ctx) : undefined;
  if (n && p0 && rest.length && reads(n.name, rest)) {
    const p = n.v.rustName;
    const value = closureValue(p, n.inner);
    const test = p0.truthy ? valueTest(n.inner, p, op === "||") : undefined;
    ctx.pushScope();
    ctx.declare(n.name, value.info(n.v));
    const body = [...(test ? [test] : []), ...rest.map(x => operand(x, op, ctx))].join(` ${op} `);
    ctx.popScope();
    return `${value.source}.${op === "&&" ? "is_some_and" : "is_none_or"}(|${p}| ${body})`;
  }
  return undefined;
}

/** A variable narrowed by a truthy test, with the tests that follow it in the `&&` chain. */
interface Narrowing {
  name: string;
  v: VarInfo;
  inner: Ty;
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
  if (!n || (p0.truthy && n.inner.name === "bool") || writes(n.name, body, ctx)) return undefined;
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
function presentHead(n: Narrowing, ctx: Ctx): { head: string; declare: () => void } {
  const b = binding(n, false);
  const name = n.v.rustName;
  const plain = !(n.truthy && valueTest(n.inner, name, false)) && !n.rest.length;
  // A copy, a `&str`, or a reference to the value: `&x` alone, `x.as_ref()` before `.filter`.
  const source = plain || isCopy(n.inner) || isString(n.inner) ? b.source : `${name}.as_ref()`;
  const code = plain ? "" : filter(n, b.info, ctx, () => n.rest.map(x => operand(x, "&&", ctx)), true);
  return { head: `let Some(${name}) = ${source}${code}`, declare: () => ctx.declare(n.name, b.info) };
}

/** `if (x) { ... }` (and `if (x && cond)`) where the branch reads `x`: `if let Some(x) = ...`. */
export function truthyBranch(s: IfStmt, ctx: Ctx): { head: string; declare: () => void } | undefined {
  const n = narrowing(s.test, [s.then], ctx);
  return n && presentHead(n, ctx);
}

/** `x ? a : b` where `a` reads `x`: `if let Some(x) = ... { a } else { b }`. */
export function truthyTernary(test: Expr, then: Expr, ctx: Ctx): { head: string; declare: () => void } | undefined {
  const n = narrowing(test, [{ kind: "ExprStmt", expr: then, pos: then.pos }], ctx);
  return n && presentHead(n, ctx);
}

/** The type of `then` in `x ? then : other`, where `x` holds its value. */
export function narrowedType(test: Expr, then: Expr, ctx: Ctx, typeOf: () => Ty): Ty {
  const n = narrowing(test, [{ kind: "ExprStmt", expr: then, pos: then.pos }], ctx);
  if (!n) return typeOf();
  ctx.pushScope();
  ctx.declare(n.name, binding(n, false).info);
  try {
    return typeOf();
  } finally {
    ctx.popScope();
  }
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
  const name = n.v.rustName;
  const byRef = n.v.mode === "ref" || n.v.mode === "mut";
  const copy = isCopy(n.inner);
  const narrowingOf: Narrowing = { ...n, rest: [], truthy: true };
  // The closure sees the value by reference (a copy for Copy types).
  const info: VarInfo = { rustName: name, ty: n.inner, mutable: false, ...(!copy && { mode: "ref" as const }) };
  const code = filter(narrowingOf, info, ctx, c => rest.map(x => keep(x, c)), copy || byRef);
  const source = code && byRef && !copy ? `${name}.as_ref()` : b.source;
  return { head: `let Some(${name}) = ${source}${code} else {`, declare: () => ctx.declare(n.name, b.info) };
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
