// P7-6: guards and nested patterns in match(...).
//
//   match(r, { Ok: { Some: [when(n => n > 10, n => "big"), n => "small"], None: () => "empty" }, Err: (e) => "error" })
//
// The parser gives flat arms (matchArms.ts): `Ok(Some(n)) if n > 10`, `Ok(Some(n))`, `Ok(None)`, `Err(e)`.
// This module checks them, level by level: each nested pattern fits the type of the value inside,
// no arm comes after one that already matches it, and the arms without a guard cover every case.

import type { Expr, Literal, MatchArm, MatchExpr, Pattern } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { BOOL, UNKNOWN, isCopy, isFloat, isInt, isKnown, isNumeric, isString, renderType, type Ty } from "./types.js";

type Variant = "Some" | "None" | "Ok" | "Err";

/** Whether a match has guards or nested patterns: it is checked here, not by the flat checks of expr.ts. */
export function isStructuredMatch(e: MatchExpr): boolean {
  return e.arms.some(a => a.guard !== undefined || (a.pattern.kind === "VariantPattern" && a.pattern.inner !== undefined));
}

/** The innermost pattern: the one that binds the value (`n` in `Ok(Some(n))`). */
export function patternLeaf(p: Pattern): Pattern {
  return p.kind === "VariantPattern" && p.inner ? patternLeaf(p.inner) : p;
}

/** The type of the value inside a variant of `t`. */
export function variantInner(variant: Variant, t: Ty): Ty {
  return t.args[variant === "Err" ? 1 : 0] ?? UNKNOWN;
}

const familyOf = (v: Variant): "Option" | "Result" => (v === "Some" || v === "None" ? "Option" : "Result");

function label(p: Pattern): string {
  if (p.kind === "ListPattern") return p.test;
  if (p.kind === "ShapePattern") return "like";
  if (p.kind === "WildcardPattern") return "_";
  if (p.kind === "LiteralPattern") return p.literal.raw;
  if (p.variant === "None") return "None";
  return p.variant + "(" + (p.inner ? label(p.inner) : "_") + ")";
}

/** Whether every value `b` matches is matched by `a`. */
function covers(a: Pattern | undefined, b: Pattern | undefined): boolean {
  if (!a || a.kind === "WildcardPattern") return true;
  if (!b || b.kind === "WildcardPattern") return false;
  if (a.kind === "LiteralPattern") return b.kind === "LiteralPattern" && a.literal.value === b.literal.value;
  if (a.kind === "ListPattern" || a.kind === "ShapePattern") return false;
  return b.kind === "VariantPattern" && a.variant === b.variant && covers(a.inner, b.inner);
}

export function integer(lit: Literal): bigint {
  const raw = lit.raw.replaceAll("_", "");
  if (lit.litKind !== "number" || !/^-?(?:\d+|0x[\da-f]+|0o[0-7]+|0b[01]+)$/i.test(raw))
    fail("range and integer alternatives require integer literals", lit.pos);
  return raw.startsWith("-") ? -BigInt(raw.slice(1)) : BigInt(raw);
}

/** The smallest and the largest value of an integer type. */
export function integerBounds(t: Ty): [bigint, bigint] {
  const bits = t.name.endsWith("size") ? 64n : BigInt(t.name.slice(1));
  const signed = t.name.startsWith("i");
  const limit = 1n << (signed ? bits - 1n : bits);
  return [signed ? -limit : 0n, limit - 1n];
}

/** Track the uncovered intervals without enumerating the values of a wide integer. */
export function checkListArms(e: MatchExpr, t: Ty): Map<Pattern, string[]> {
  const clipped = new Map<Pattern, string[]>();
  const numeric = isInt(t);
  if (!numeric && !isString(t) && t.name !== "bool")
    fail("a match list requires an integer, string or boolean", e.subject.pos);
  const pointer = t.name.endsWith("size");
  const [min, max] = numeric ? integerBounds(t) : [0n, 0n];
  let gaps: [bigint, bigint][] = [[min, max]];
  const seen = new Set<string | boolean>();
  const complete = () => numeric ? !pointer && !gaps.length : t.name === "bool" && seen.size === 2;
  for (const { pattern: p, pos } of e.arms) {
    if (p.kind !== "ListPattern") fail("expected a match list pattern", pos);
    if (complete()) fail("unreachable match arm", pos);
    if (p.test === "otherwise") return clipped;
    if (!numeric) {
      if (p.test === "range") fail("range requires an integer subject", pos);
      for (const lit of p.values) {
        const v = lit.value;
        if (typeof v === "number" || typeof v !== (isString(t) ? "string" : "boolean"))
          fail("alternative does not match " + renderType(t), lit.pos);
        if (seen.has(v)) fail("unreachable alternative " + lit.raw, lit.pos);
        seen.add(v);
      }
      continue;
    }
    const values = p.values.map(integer);
    const intervals = p.test === "range" ? [values] : values.map(v => [v, v]);
    for (const pair of intervals) {
      const lo = pair[0]!, hi = pair[1]!;
      if (lo > hi) fail("range starts after its end", pos);
      if (lo < min || hi > max) fail("pattern outside the range of " + t.name, pos);
      const remaining: string[] = [];
      const rest: [bigint, bigint][] = [];
      for (const [a, b] of gaps) {
        if (hi < a || lo > b) { rest.push([a, b]); continue; }
        const start = lo > a ? lo : a, end = hi < b ? hi : b;
        remaining.push(start === end ? String(start) : `${start}..=${end}`);
        if (lo > a) rest.push([a, lo - 1n]);
        if (hi < b) rest.push([hi + 1n, b]);
      }
      if (!remaining.length) fail("unreachable integer pattern", pos);
      // Only emit the still-reachable portions so shared endpoints do not
      // trigger rustc's overlapping_range_endpoints lint.
      if (p.test === "range") clipped.set(p, remaining);
      gaps = rest;
    }
  }
  if (!complete()) fail("non-exhaustive match: add otherwise(arm)", e.pos);
  return clipped;
}

/** The type checks of one level: its patterns against the type of the value they match. */
function checkLevel(patterns: { pattern: Pattern; pos: number }[], t: Ty, inside: string | undefined, subjectPos: number): void {
  const variants = patterns.flatMap(({ pattern }) => (pattern.kind === "VariantPattern" ? [pattern.variant] : []));
  const fromArms = variants[0] && familyOf(variants[0]);
  const fromSubject = t.name === "Option" || t.name === "Result" ? t.name : undefined;
  const family = fromArms && fromSubject ? fromSubject : fromArms;
  const where = inside ? ` inside \`${inside}\`` : "";
  if (family) {
    const bad = patterns.find(({ pattern }) => pattern.kind === "LiteralPattern" || (pattern.kind === "VariantPattern" && familyOf(pattern.variant) !== family));
    if (bad) fail(`arm \`${label(bad.pattern)}\` is impossible in a match on a \`${family}\`${where}`, bad.pos);
    if (isKnown(t) && t.name !== family) {
      fail(`this match expects a \`${family}\`${where}, but the value has type \`${renderType(t)}\``, inside ? patterns[0]!.pos : subjectPos);
    }
    // The next level: the patterns inside each variant.
    for (const v of new Set(variants)) {
      const inner = patterns.flatMap(({ pattern, pos }) =>
        pattern.kind === "VariantPattern" && pattern.variant === v && pattern.inner ? [{ pattern: pattern.inner, pos }] : []);
      if (inner.length) checkLevel(inner, variantInner(v, t), inside ? inside.replace("_", v + "(_)") : v + "(_)", subjectPos);
    }
    return;
  }
  if (isKnown(t) && (t.name === "Option" || t.name === "Result")) {
    const hint = t.name === "Option" ? "Some: (x) => ..., None: () => ..." : "Ok: (v) => ..., Err: (e) => ...";
    fail(`an \`${t.name}\`${where} is matched with its cases`, patterns[0]!.pos, hint);
  }
  const literals = patterns.flatMap(({ pattern }) => (pattern.kind === "LiteralPattern" ? [pattern.literal] : []));
  if (isFloat(t) && literals.length) fail("cannot match on a floating-point number", inside ? patterns[0]!.pos : subjectPos, "compare with if / else");
  for (const lit of literals) checkLiteral(lit, t, inside);
}

function checkLiteral(lit: Literal, t: Ty, inside: string | undefined): void {
  const litTy = lit.litKind === "string" ? "String" : lit.litKind === "boolean" ? "bool" : "number";
  const kind = isString(t) ? "String" : t.name === "bool" ? "bool" : isNumeric(t) ? "number" : undefined;
  if (kind && kind !== litTy) fail(`arm \`${lit.raw}\` does not match type \`${renderType(t)}\``, lit.pos);
  if (lit.litKind === "number" && /[.eE]/.test(lit.raw)) fail("an arm cannot be a floating-point number", lit.pos);
}

/** A case that no pattern matches, as Rust writes it (`Ok(None)`), or undefined when all are covered. */
function missing(patterns: Pattern[], t: Ty): string | undefined {
  if (!patterns.length) return "_";
  if (patterns.some(p => p.kind === "WildcardPattern")) return undefined;
  const variants = patterns.flatMap(p => (p.kind === "VariantPattern" ? [p] : []));
  const first = variants[0];
  if (first) {
    const family = t.name === "Option" || t.name === "Result" ? t.name : familyOf(first.variant);
    const required: Variant[] = family === "Option" ? ["Some", "None"] : ["Ok", "Err"];
    for (const v of required) {
      const here = variants.filter(p => p.variant === v);
      if (!here.length) return v === "None" ? "None" : v + "(_)";
      if (v === "None" || here.some(p => !p.inner)) continue;
      const inner = missing(here.map(p => p.inner!), variantInner(v, t));
      if (inner) return v + "(" + inner + ")";
    }
    return undefined;
  }
  const bools = new Set(patterns.flatMap(p => (p.kind === "LiteralPattern" && p.literal.litKind === "boolean" ? [p.literal.value] : [])));
  return bools.has(true) && bools.has(false) ? undefined : "_";
}

/** Checks a match with guards or nested patterns (see isStructuredMatch). */
export function checkStructuredArms(e: MatchExpr, subjectTy: Ty): void {
  // An arm after one that matches all its values, with no guard, would never be reached.
  e.arms.forEach((arm, i) => {
    if (e.arms.slice(0, i).some(prev => !prev.guard && covers(prev.pattern, arm.pattern)))
      fail("the `_` arm must be the last one", arm.pos, "arms placed after `_` would never be reached");
  });
  checkLevel(e.arms.map(a => ({ pattern: a.pattern, pos: a.pos })), subjectTy, undefined, e.subject.pos);
  // Only the arms without a guard count: Rust does not look into the tests.
  const m = missing(e.arms.filter(a => !a.guard).map(a => a.pattern), subjectTy);
  if (!m) return;
  // The arms with a guard may match it: Rust does not count them, so neither does this message.
  const guarded = missing(e.arms.map(a => a.pattern), subjectTy) !== m ? " (the arms with when(...) do not count: end the list with an arm without it)" : "";
  const top = /^(\w+)\(_\)$/.exec(m)?.[1] ?? (m === "None" ? m : undefined);
  if (top) fail(`non-exhaustive match: case \`${top}\` is missing${guarded}`, e.pos, `add \`${top}: ${top === "None" ? "()" : "(x)"} => ...\` or \`_: () => ...\``);
  if (m === "_") fail("non-exhaustive match: add a `_` arm for the other values" + guarded, e.pos, "_: () => ...  (in match(value, { ... }))");
  fail(`non-exhaustive match: case \`${m}\` is missing${guarded}`, e.pos, "add the missing arm, or `_: () => ...` at that level");
}

/**
 * `test`: the guard of an arm, in the scope of its binding. Rust lends the binding to the guard:
 * a value that is not Copy is read there as borrowed, and cloned where the test gives it away.
 */
export function guardCode(arm: MatchArm, ctx: Ctx, infer: (e: Expr) => Ty, emit: (e: Expr) => string): string {
  if (!arm.guard) return "";
  const t = infer(arm.guard);
  if (isKnown(t) && t.name !== BOOL.name) fail(`the test of \`when\` gives a \`${renderType(t)}\`, not a boolean`, arm.guard.pos, "when(n => n > 0, n => ...)");
  const leaf = patternLeaf(arm.pattern);
  const v = leaf.kind !== "LiteralPattern" && leaf.kind !== "ShapePattern" && leaf.binding ? ctx.lookup(leaf.binding) : undefined;
  if (!v || isCopy(v.ty) || v.mode) return emit(arm.guard);
  v.mode = "ref";
  try {
    return emit(arm.guard);
  } finally {
    v.mode = undefined;
  }
}
