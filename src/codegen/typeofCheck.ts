// `typeof`, known at compile time: rust-ts knows the type of every value, so the text of
// `typeof x` follows from it. Only an optional value (`T | undefined`) needs a test at run time.
//   typeof count === "number"      → true (count: number), and the `if` keeps only its branch
//   typeof name === "string"       → name.is_some()      (name: string | undefined)
//   typeof name === "undefined"    → name.is_none()
//   typeof name                    → if name.is_some() { "string" } else { "undefined" }
//   typeof n === "number" && n > 0 → n > 0
// A branch that can never run is dropped, as TypeScript sees it: its code may not even type
// check (`x.toUpperCase()` where x is a number). The rewrite gives an ordinary expression
// (a boolean literal, `x !== undefined`...) that the rest of the compiler emits as usual,
// so `if (typeof x === "string") { x... }` narrows x as `if (x !== undefined)` does.

import type { Expr, IfStmt, Literal, Stmt } from "../ast.js";
import { EXCEL_FILE, fail, type Ctx } from "./context.js";
import { inferType } from "./expr.js";
import { isBigInt, isKnown, isNumeric, renderType, type Ty } from "./types.js";
import { isUnionTypeof } from "./primitiveUnions.js";
import { arrayTest, arrayTestOperand } from "./arrayTest.js";

const EQUALITY = ["===", "!==", "==", "!="];

/** The text of `typeof value` for a value of type `t`; "optional" when it depends on the presence of the value. */
function typeofText(t: Ty, ctx: Ctx): string | undefined {
  if (!isKnown(t)) return undefined;
  if (t.name === "Option") return "optional";
  if (isNumeric(t)) return "number";
  if (isBigInt(t)) return "bigint";
  if (t.name === "String" || t.name === "str" || t.name === "char") return "string";
  if (t.name === "bool") return "boolean";
  if (t.name === "()") return "undefined";
  if (t.name === "Fn") return "function";
  const info = ctx.types.get(t.name);
  if (info?.parameter) return undefined; // a type parameter: any type
  if (info?.enumInfo) return info.enumInfo.kind;
  // Structs, classes, unions, arrays, Map, Set, Record, Date, RegExp, Error, timers (objects in Node.js).
  return "object";
}

/** `typeof x` → x. */
const typeofOperand = (e: Expr): Expr | undefined => (e.kind === "UnaryExpr" && e.op === "typeof" ? e.operand : undefined);

/** The text of `typeof x`: constant, or "optional" with the type of the value when present. */
function typeofOf(operand: Expr, ctx: Ctx): { text: string; present?: string } {
  if (operand.kind === "CallExpr" || operand.kind === "NewExpr" || operand.kind === "AssignExpr")
    fail("typeof reads a variable or a field", operand.pos, "store the value in a constant first: const value = f(); typeof value");
  const t = inferType(operand, ctx);
  const text = typeofText(t, ctx);
  const present = text === "optional" ? typeofText(t.args[0] ?? { name: "_", args: [] }, ctx) : undefined;
  if (!text || (text === "optional" && (!present || present === "optional")))
    fail(`typeof needs a value whose type is known at compile time${isKnown(t) ? `, not \`${renderType(t)}\`` : ""}`, operand.pos,
      "rust-ts gives the result of typeof from the static type of the value");
  return { text, ...(present && { present }) };
}

const literal = (value: string | boolean, pos: number): Literal =>
  typeof value === "string" ? { kind: "Literal", litKind: "string", value, raw: JSON.stringify(value), pos }
    : { kind: "Literal", litKind: "boolean", value, raw: String(value), pos };

const presence = (subject: Expr, present: boolean, pos: number): Expr =>
  ({ kind: "BinaryExpr", op: present ? "!==" : "===", left: subject, right: { kind: "Identifier", name: "undefined", pos }, pos });

const constantOf = (e: Expr): boolean | undefined => (e.kind === "Literal" && e.litKind === "boolean" ? Boolean(e.value) : undefined);

/** A typeof somewhere in a condition: in a comparison, under `!`, `&&` or `||`. */
function hasTypeof(e: Expr): boolean {
  if (typeofOperand(e) || arrayTestOperand(e)) return true;
  if (e.kind === "UnaryExpr" && e.op === "!") return hasTypeof(e.operand);
  if (e.kind === "BinaryExpr" && (EQUALITY.includes(e.op) || e.op === "&&" || e.op === "||")) return hasTypeof(e.left) || hasTypeof(e.right);
  if (e.kind === "ConditionalExpr") return hasTypeof(e.test);
  return false;
}

/**
 * The expression without its typeof: a literal, a presence test, or what remains of a condition.
 * Undefined when the expression holds no typeof (at its top: comparisons, `!`, `&&`, `||`, `?:`).
 */
export function typeofRewrite(e: Expr, ctx: Ctx): Expr | undefined {
  if (!hasTypeof(e)) return undefined;
  // The type of the value of a cell is known at run time: its tests become calls (excelValues.ts).
  if (ctx.getters.has(EXCEL_FILE)) {
    inferType(e, ctx);
    if (!hasTypeof(e)) return undefined;
  }
  if (arrayTestOperand(e)) {
    const known = arrayTest(e, ctx);
    return known === undefined ? undefined : known === "optional" ? presence(arrayTestOperand(e)!, true, e.pos) : literal(known, e.pos);
  }
  // typeof of a union of primitives: a test at run time, like a tag (primitiveUnions.ts).
  if (isUnionTypeof(e, ctx)) return undefined;
  const operand = typeofOperand(e);
  if (operand) {
    // `typeof x` as a value.
    const { text, present } = typeofOf(operand, ctx);
    if (text !== "optional") return literal(text, e.pos);
    return { kind: "ConditionalExpr", test: presence(operand, true, e.pos), then: literal(present!, e.pos), else: literal("undefined", e.pos), pos: e.pos };
  }
  if (e.kind === "ConditionalExpr") {
    const test = typeofRewrite(e.test, ctx)!;
    const known = constantOf(test);
    if (known !== undefined) return known ? e.then : e.else;
    return { ...e, test };
  }
  if (e.kind === "UnaryExpr") {
    const inner = typeofRewrite(e.operand, ctx) ?? e.operand;
    const known = constantOf(inner);
    if (known !== undefined) return literal(!known, e.pos);
    // !(x !== undefined) → x === undefined: the form that narrows.
    if (inner.kind === "BinaryExpr" && (inner.op === "===" || inner.op === "!==") && inner.right.kind === "Identifier" && inner.right.name === "undefined")
      return presence(inner.left, inner.op === "===", e.pos);
    return { ...e, operand: inner };
  }
  if (e.kind !== "BinaryExpr") return undefined;
  if (e.op === "&&" || e.op === "||") {
    const left = typeofRewrite(e.left, ctx) ?? e.left;
    const known = constantOf(left);
    // `true && b` → b, `false && b` → false; `true || b` → true, `false || b` → b.
    if (known !== undefined) return known === (e.op === "&&") ? typeofRewrite(e.right, ctx) ?? e.right : literal(known, e.pos);
    const right = typeofRewrite(e.right, ctx) ?? e.right;
    const knownRight = constantOf(right);
    // `a && true` → a, `a || false` → a. `a && false` keeps a, which may have effects.
    if (knownRight === (e.op === "&&")) return left;
    return { ...e, left, right };
  }
  // typeof x === "string", "string" === typeof x, typeof a === typeof b.
  const equal = e.op === "===" || e.op === "==";
  const side = (x: Expr): { text: string; present?: string; operand?: Expr } => {
    const operand = typeofOperand(x);
    if (operand) return { operand, ...typeofOf(operand, ctx) };
    if (x.kind === "Literal" && x.litKind === "string") return { text: String(x.value) };
    return fail("typeof is compared with a string literal", x.pos, 'e.g. typeof value === "string"');
  };
  const left = side(e.left), right = side(e.right);
  if (left.text === "optional" && right.text === "optional") fail("typeof of two optional values cannot be compared", e.pos);
  const [optional, other] = left.text === "optional" ? [left, right] : [right, left];
  if (optional.text !== "optional") return literal((left.text === right.text) === equal, e.pos);
  // The text of an optional value is `present` when it is there, "undefined" otherwise.
  const subject = optional.operand!;
  if (other.text === "undefined") return presence(subject, !equal, e.pos);
  if (other.text === optional.present) return presence(subject, equal, e.pos);
  return literal(!equal, e.pos);
}

/** Leaves the statements that follow: return, throw, break or continue on every path. */
function leaves(s: Stmt): boolean {
  if (s.kind === "ReturnStmt" || s.kind === "ThrowStmt" || s.kind === "LoopControl") return true;
  if (s.kind === "Block") return !!s.body.length && leaves(s.body.at(-1)!);
  if (s.kind === "IfStmt") return !!s.else && leaves(s.then) && leaves(s.else);
  return false;
}

/** The branch of an `if` that always runs (or null: none runs), when typeof decides its test. */
export function typeofBranch(s: IfStmt, ctx: Ctx): { test: Expr } | { branch: Stmt | null } | undefined {
  const test = typeofRewrite(s.test, ctx);
  if (!test) return undefined;
  const known = constantOf(test);
  if (known === undefined) return { test };
  return { branch: (known ? s.then : s.else) ?? null };
}

/**
 * Ownership analysis: the `if` at `list[i]` decided by typeof is replaced by the branch that runs
 * (its statements, when they declare nothing), and the statements after a branch that always
 * leaves are dropped: Rust would see them as unreachable.
 */
export function foldTypeofIf(list: Stmt[], i: number, ctx: Ctx, dropped: (test: Expr) => void): void {
  for (;;) {
    const s = list[i];
    if (s?.kind !== "IfStmt") return;
    const decided = typeofBranch(s, ctx);
    if (!decided || !("branch" in decided)) return;
    dropped(s.test);
    const branch = decided.branch;
    const inline = branch?.kind === "Block" && !branch.body.some(st => st.kind === "LetDecl" || st.kind === "FnDecl");
    const replacement = !branch ? [] : inline && branch.kind === "Block" ? branch.body : [branch];
    if (branch && leaves(branch)) list.splice(i, list.length - i, ...replacement);
    else list.splice(i, 1, ...replacement);
  }
}

// A variable read only by a typeof decided at compile time is not read by the Rust code:
// it is named `_name`, as rustc expects of an unused variable.
const typeofReads = new WeakSet<object>();
const otherReads = new WeakSet<object>();

/** The operands of the typeof in a condition (those a constant result leaves out). */
export function typeofOperands(e: Expr): Expr[] {
  if (!hasTypeof(e)) return [];
  const operand = typeofOperand(e) ?? arrayTestOperand(e);
  if (operand) return [operand];
  if (e.kind === "UnaryExpr") return typeofOperands(e.operand);
  if (e.kind === "BinaryExpr") return [...typeofOperands(e.left), ...typeofOperands(e.right)];
  if (e.kind === "ConditionalExpr") return typeofOperands(e.test);
  return [];
}

/** The variable at the root of `x`, `x.a.b`, `x[i]`. */
export function rootName(e: Expr): string | undefined {
  while (e.kind === "MemberExpr" || e.kind === "IndexExpr") e = e.object;
  return e.kind === "Identifier" ? e.name : undefined;
}

/** Ownership analysis: `decl` is read by a typeof, or by other code. */
export function markRead(decl: object, byTypeof: boolean): void {
  (byTypeof ? typeofReads : otherReads).add(decl);
}

/** `_name` for a variable that only a typeof reads. */
export function typeofOnlyName(decl: object, rust: string): string | undefined {
  return typeofReads.has(decl) && !otherReads.has(decl) ? "_" + rust.replace(/^r#/, "") : undefined;
}

// A field that a typeof decided at compile time reads may be read by nothing else.
const typeofFields = new WeakMap<Ctx, Set<string>>();

/** Ownership analysis: `typeof point.x` reads the field `x` of `Point`. */
export function markTypeofField(e: Expr, ctx: Ctx): void {
  if (e.kind !== "MemberExpr") return;
  const owner = e.object.kind === "ThisExpr" ? ctx.currentClass?.name : inferType(e.object, ctx).name;
  if (!owner || !ctx.types.get(owner)?.fields.has(e.property)) return;
  if (!typeofFields.has(ctx)) typeofFields.set(ctx, new Set());
  typeofFields.get(ctx)!.add(`${owner}.${e.property}`);
}

/** The field is read by a typeof: `#[allow(dead_code)]`, as nothing else may read it. */
export const typeofField = (owner: string, field: string, ctx: Ctx): boolean => !!typeofFields.get(ctx)?.has(`${owner}.${field}`);
