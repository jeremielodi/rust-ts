// Optional values written the TypeScript way: `T | undefined` is an Option<T>.
// A value of type T where an Option<T> is expected becomes Some(value), `undefined`
// becomes None, `x === undefined` tests is_none(), and a test narrows `x` to its value
// as TypeScript does: `if (x !== undefined) { ... }` → `if let Some(x) = x { ... }`,
// `if (x === undefined) { return; }` → `let Some(x) = x else { return; };`.
import type { BinaryExpr, Expr, IfStmt, Stmt } from "../ast.js";
import { fail, forEachExpr, type Ctx, type VarInfo } from "./context.js";
import { isCopy, isKnown, isString, type Ty } from "./types.js";
import { changesValue, writableBinding } from "./optionalWrites.js";

/** `undefined` (None after the parser), outside a call argument; `undefined` in an argument. */
export function isNone(e: Expr, ctx: Ctx): boolean {
  return e.kind === "Identifier" && (e.name === "None" || e.name === "undefined") && !ctx.lookup(e.name);
}

/** `x === undefined` / `x !== undefined` (also `== None`): the tested value and the test. */
export function noneTest(e: Expr): { subject: Expr; present: boolean } | undefined {
  if (e.kind !== "BinaryExpr" || !["===", "!==", "==", "!="].includes(e.op)) return undefined;
  const none = (x: Expr) => x.kind === "Identifier" && (x.name === "None" || x.name === "undefined");
  const subject = none(e.right) ? e.left : none(e.left) ? e.right : undefined;
  if (!subject || none(subject)) return undefined;
  return { subject, present: e.op === "!==" || e.op === "!=" };
}

/** `x === undefined` → `x.is_none()`. */
export function emitNoneTest(e: BinaryExpr, ctx: Ctx, emit: (e: Expr) => string, typeOf: (e: Expr) => Ty): string | undefined {
  const test = noneTest(e);
  if (!test || ctx.lookup("None")) return undefined;
  const t = typeOf(test.subject);
  if (isKnown(t) && t.name !== "Option")
    fail("this value is never undefined", test.subject.pos, "only an optional value (T | undefined, x?: T) can be compared with undefined");
  return `${emit(test.subject)}.${test.present ? "is_some" : "is_none"}()`;
}

/** `x === "csv"` with `x: string | undefined` → `x.as_deref() == Some("csv")`; `n === 3` → `n == Some(3)`. */
export function emitOptionalCompare(e: BinaryExpr, emit: (e: Expr) => string, typeOf: (e: Expr) => Ty, literal: (e: Expr) => string): string | undefined {
  if (!["===", "!==", "==", "!="].includes(e.op)) return undefined;
  const op = e.op.startsWith("!") ? "!=" : "==";
  for (const [x, other] of [[e.left, e.right], [e.right, e.left]] as const) {
    if (other.kind !== "Literal" || other.litKind === "boolean") continue;
    const t = typeOf(x);
    if (t.name !== "Option" || !t.args[0] || !isKnown(t.args[0])) continue;
    if (isString(t.args[0]) && other.litKind === "string") return `${emit(x)}.as_deref() ${op} Some(${literal(other)})`;
    if (other.litKind === "number" && !isString(t.args[0])) return `${emit(x)} ${op} Some(${literal(other)})`;
  }
  return undefined;
}

/** Where an Option<T> is expected: `undefined` → None, a value of type T → Some(value). */
export function emitOptional(e: Expr, expected: Ty | undefined, ctx: Ctx, actual: Ty, emitInner: (inner: Ty) => string): string | undefined {
  if (!expected || expected.name !== "Option" || !expected.args[0] || !isKnown(expected.args[0])) return undefined;
  if (isNone(e, ctx)) return "None";
  // `return { id, name };`: the literal takes the type of the value.
  const literal = e.kind === "ObjectExpr" || e.kind === "ObjectSpreadExpr";
  if ((!isKnown(actual) && !literal) || actual.name === "Option" || e.kind === "ConditionalExpr" || e.kind === "MatchExpr") return undefined;
  return `Some(${emitInner(expected.args[0])})`;
}

/** The local variable that a test narrows, with its value type. */
export interface OptionNarrowing {
  name: string;
  v: VarInfo;
  inner: Ty;
  /** The branch changes the value in place (optionalWrites.ts). */
  inPlace?: boolean;
}

export function narrowed(test: { subject: Expr } | undefined, ctx: Ctx): OptionNarrowing | undefined {
  const subject = test?.subject;
  if (subject?.kind !== "Identifier") return undefined;
  const v = ctx.lookup(subject.name);
  if (!v || v.ty.name !== "Option" || !v.ty.args[0] || !isKnown(v.ty.args[0])) return undefined;
  return { name: subject.name, v, inner: v.ty.args[0] };
}

/** True when a statement list writes the variable (no narrowing then: TypeScript widens it back). */
export function writes(name: string, stmts: Stmt[], ctx: Ctx): boolean {
  let found = false;
  forEachExpr(stmts, e => { if (e.kind === "Identifier" && e.name === name && ctx.writes.has(e)) found = true; });
  return found;
}

/**
 * The binding of the value: a copy for Copy types, a `&str` for a string, a reference
 * otherwise. `declare` gives the narrowed variable its value type in the branch.
 */
export function binding(n: OptionNarrowing, owned: boolean): { source: string; info: VarInfo } {
  if (n.inPlace) return writableBinding(n.v, n.inner);
  const name = n.v.rustName;
  const place = n.v.place;
  if (place) {
    if (isCopy(n.inner)) return { source: place.code, info: { rustName: name, ty: n.inner, mutable: false } };
    if (place.clone) return { source: place.code + ".clone()", info: { rustName: name, ty: n.inner, mutable: false } };
    return { source: presentValue(n.v, n.inner), info: { rustName: name, ty: n.inner, mutable: false, mode: "ref" } };
  }
  const byRef = n.v.mode === "ref" || n.v.mode === "mut";
  const view = n.v.sliceView && { sliceView: true };
  if (isCopy(n.inner)) return { source: name, info: { rustName: name, ty: n.inner, mutable: false } };
  if (owned) return { source: name, info: { rustName: name, ty: n.inner, mutable: false, ...(byRef && { mode: "ref" as const }) } };
  const source = isString(n.inner) ? `${name}.as_deref()` : byRef ? name : `&${name}`;
  return { source, info: { rustName: name, ty: n.inner, mutable: false, mode: "ref", ...view } };
}

/** The value read in place: a copy, `x.as_deref()` for a string or a recursive link, `x.as_ref()`. */
export function presentValue(v: VarInfo, inner: Ty): string {
  const code = v.place?.code ?? v.rustName;
  return isCopy(inner) ? code : `${code}.${isString(inner) || v.place?.boxed ? "as_deref" : "as_ref"}()`;
}

/** Move the box into the branch only when storage consumes the parameter at its last use. */
export function movesCallback(n: OptionNarrowing, body: Stmt, ctx: Ctx): boolean {
  if (n.inner.name !== "Fn" || !n.inner.stored || n.v.place || !n.v.decl) return false;
  let move = false;
  forEachExpr([body], e => {
    if (e.kind === "Identifier" && ctx.storedCallbackUses.get(e) === n.v.decl && !ctx.reused.has(e)) move = true;
  });
  return move;
}

/** `if (x !== undefined) { ... }`: the pattern of `if let` and the variable of the branch. */
export function presentBranch(s: IfStmt, ctx: Ctx): { head: string; declare: () => void } | undefined {
  const test = noneTest(s.test);
  if (!test?.present) return undefined;
  const n = narrowed(test, ctx);
  if (!n) return undefined;
  n.inPlace = changesValue(n.name, n.v, n.inner, [s.then], ctx);
  if (!n.inPlace && writes(n.name, [s.then], ctx)) return undefined;
  const b = binding(n, movesCallback(n, s.then, ctx));
  return { head: `let Some(${b.info.rustName}) = ${b.source}`, declare: () => ctx.declare(n.name, b.info) };
}

/** `a || b || c` → [a, b, c]. */
function orChain(e: Expr): Expr[] {
  return e.kind === "BinaryExpr" && e.op === "||" ? [...orChain(e.left), e.right] : [e];
}

/**
 * `if (x === undefined) { return; }` with no else: `let Some(x) = x else { ... };`, and `x`
 * holds the value in the statements after it. The block must leave. With more tests,
 * `if (x === undefined || !x.startsWith("Bearer ")) { return; }` keeps the value that
 * passes them: `let Some(x) = x.filter(|x| x.starts_with("Bearer ")) else { ... };`.
 */
export function absentGuard(s: IfStmt, ctx: Ctx, leaves: (body: Stmt[]) => boolean, emit: (e: Expr) => string): { head: string; declare: () => void } | undefined {
  const [first, ...rest] = orChain(s.test);
  const test = noneTest(first!);
  if (!test || test.present || s.else) return undefined;
  const n = narrowed(test, ctx);
  if (!n) return undefined;
  const body = s.then.kind === "Block" ? s.then.body : [s.then];
  if (!leaves(body)) return undefined;
  if (n.v.decl && ctx.mutated.has(n.v.decl)) fail(`\`${n.name}\` is modified: it cannot be narrowed after this test`, test.subject.pos,
    `declare it with const, or read it with ${n.name} ?? defaultValue`);
  const b = binding(n, true);
  let source = b.source;
  if (rest.length) {
    const pos = s.test.pos;
    const failed = rest.reduce((left, right): Expr => ({ kind: "BinaryExpr", op: "||", left, right, pos }));
    const keep: Expr = failed.kind === "UnaryExpr" && failed.op === "!" ? failed.operand : { kind: "UnaryExpr", op: "!", operand: failed, pos };
    // The closure sees the value by reference (a copy for Copy types).
    const copy = isCopy(n.inner);
    const byValue = copy || (n.v.place && !n.v.place.clone);
    ctx.pushScope();
    ctx.declare(n.name, { rustName: n.v.rustName, ty: n.inner, mutable: false, ...(!copy && { mode: "ref" as const }) });
    const condition = emit(keep);
    ctx.popScope();
    // `status === undefined || res.headersSent`: the condition may not read the value.
    const read = new RegExp(`\\b${n.v.rustName.replace(/^r#/, "")}\\b`).test(condition);
    source = `${b.source}.filter(|${read ? (byValue ? "&" : "") + n.v.rustName : "_"}| ${condition})`;
  }
  return { head: `let Some(${b.info.rustName}) = ${source} else {`, declare: () => ctx.declare(n.name, b.info) };
}
