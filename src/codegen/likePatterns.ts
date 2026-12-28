// P8-8b: `like(pattern, arm)`, patterns over lists, tuples, interfaces and classes (likeArms.ts).
//
//   match(xs, [like([], () => 0), like([_, rest], ([first, ...others]) => first + others.length)])
//     →  match xs[..] { [] => 0, [first, ref others @ ..] => first + others.len() as i32 }
//
// The value is read in place: Copy parts are copied and the other parts are borrowed (`ref`).
// It is copied first when an arm modifies the variable while it reads a borrowed part of it.
import type { Block, Expr, MatchExpr, Pattern, Shape } from "../ast.js";
import { fail, forEachExpr, rustName, type Ctx, type VarInfo } from "./context.js";
import { ATOM, emitExpr, emitLiteral, emitOwned, inferType, rustStringLiteral, usesName, wrap } from "./expr.js";
import { fieldType, requireBound } from "./generics.js";
import { integer, integerBounds } from "./matchPatterns.js";
import { containsTrait, isCopy, isFloat, isInt, isKnown, isString, renderType, ty, type Ty } from "./types.js";
import { varOf } from "./unions.js";

type ShapePattern = Pattern & { kind: "ShapePattern" };

export const isLikeMatch = (e: MatchExpr): boolean => e.arms.some(a => a.pattern.kind === "ShapePattern");

const fixedSize = (t: Ty): number | undefined => (t.size && /^\d+$/.test(t.size.name) ? Number(t.size.name) : undefined);
const isList = (t: Ty): boolean => t.name === "Vec";
const plainList = (t: Ty): Ty => ({ ...t, size: undefined });

/** The type that the arms match. `match([a, b], ...)` tests two values, without an array on the heap. */
export function matchSubjectType(e: MatchExpr, ctx: Ctx): Ty {
  const t = inferType(e.subject, ctx);
  if (isLikeMatch(e) && e.subject.kind === "ArrayExpr" && isList(t) && !e.subject.items.some(i => i.value.kind === "SpreadExpr"))
    return { ...t, size: ty(String(e.subject.items.length)) };
  return t;
}

// ---------- names ----------

/** The variables of an arm. Parts that are not Copy are references. */
export function shapeBindings(p: ShapePattern, subject: Ty, ctx: Ctx): { name: string; info: VarInfo }[] {
  const found: { name: string; info: VarInfo }[] = [];
  const add = (name: string | undefined, t: Ty, sliceView = false) => {
    if (name) found.push({ name, info: { rustName: rustName(name), ty: t, mutable: false, ...((sliceView || !isCopy(t)) && { mode: "ref" as const }), ...(sliceView && { sliceView }) } });
  };
  const visit = (s: Shape, t: Ty): void => {
    // A whole T[] is matched as a slice: `ref all` in `match xs[..]`.
    add(s.binding, t, s === p.shape && isList(t) && fixedSize(t) === undefined);
    if (s.test === "list") {
      s.items.forEach((item, i) => visit(item, partType(t, i)));
      add(s.rest?.binding, plainList(t), true);
    } else if (s.test === "fields") for (const f of s.fields) visit(f.shape, fieldType(t, f.key, ctx));
  };
  visit(p.shape, subject);
  return found;
}

const partType = (t: Ty, i: number): Ty => (t.name === "Tuple" ? t.args[i] : t.args[0]) ?? ty("?");

// ---------- checks ----------

/** A pattern reduced to its constructor, for the coverage of the arms. */
type Row = { any: true } | { any?: false; key: string; parts: Row[]; open?: boolean };
/** One case of a type: every value has exactly one case. */
type Case = { key: string; parts: Ty[]; last?: boolean };
const ANY: Row = { any: true };

function reduce(s: Shape, t: Ty, ctx: Ctx, inside = false): Row {
  if (!isKnown(t)) fail("the type of this value is unknown", s.pos, "give a type to the matched variable");
  switch (s.test) {
    case "any": return ANY;
    case "literal": {
      const lit = s.literal;
      const kind = isString(t) ? "string" : t.name === "bool" ? "boolean" : isInt(t) || isFloat(t) ? "number" : undefined;
      if (kind !== lit.litKind) fail(`the pattern ${lit.raw} does not match type ${renderType(t)}`, s.pos,
        t.name === "Option" ? "test an optional value first: if (x !== undefined) { ... }" : undefined);
      if (isInt(t)) {
        const [min, max] = integerBounds(t), n = integer(lit);
        if (n < min || n > max) fail("pattern outside the range of " + t.name, s.pos);
        return { key: String(n), parts: [] };
      }
      return { key: String(lit.value === 0 ? 0 : lit.value), parts: [] };
    }
    case "list": {
      const size = t.name === "Tuple" ? t.args.length : fixedSize(t);
      if (t.name !== "Tuple" && !isList(t)) fail(`a list pattern does not match type ${renderType(t)}`, s.pos, "e.g. like({ x: 0 }, ({ y }) => ...)");
      if (t.name === "Tuple" && s.rest) fail("rest is not supported in the pattern of a tuple", s.pos, "write _ for each element");
      // Rust reads a Vec through a slice, which a pattern cannot do by itself.
      if (inside && isList(t) && size === undefined) fail("a T[] cannot be matched inside another pattern", s.pos, "name it with _, then match it in the arm (a FixedArray is accepted here)");
      if (s.named) {
        if (size === undefined) fail("a list has any number of elements: say how many in the pattern", s.pos, "like([_, rest], ([first, ...others]) => ...)");
        while (s.items.length < size) s.items.push({ test: "any", pos: s.pos });
      }
      if (size !== undefined && (s.rest ? s.items.length > size : s.items.length !== size))
        fail(`this value has ${size} element(s), the pattern ${s.items.length}`, s.pos, "write _ for the elements that can be anything");
      const parts = s.items.map((item, i) => reduce(item, partType(t, i), ctx, true));
      return t.name === "Tuple" ? { key: "all", parts } : { key: String(parts.length), parts, open: !!s.rest };
    }
    case "fields": {
      const info = ctx.types.get(t.name);
      if (info?.unionInfo) fail(`${t.name} is a union: a pattern cannot read its members`, s.pos, "use switch on its tag");
      if (!info || info.isTrait || t.trait || !info.fields.size) return fail(`an object pattern does not match type ${renderType(t)}`, s.pos, "it reads the fields of an interface or of a class");
      const parts: Row[] = [...info.fields.keys()].map(() => ANY);
      const names = [...info.fields.keys()];
      for (const f of s.fields) {
        const at = names.indexOf(f.key);
        if (at < 0) fail(`${t.name} has no field ${f.key}`, f.shape.pos, "fields: " + names.join(", "));
        if (info.fields.get(f.key)!.boxedLink && f.shape.binding) fail("a recursive link cannot be named in a pattern", f.shape.pos, "name the whole value, then read the link");
        parts[at] = reduce(f.shape, fieldType(t, f.key, ctx), ctx, true);
      }
      return { key: "all", parts };
    }
  }
}

/** The cases to try for a value of type `t`: enough of them to tell the patterns of `column` apart. */
function casesOf(t: Ty, column: Row[], ctx: Ctx): Case[] {
  const rows = column.filter(r => !r.any) as Exclude<Row, { any: true }>[];
  if (!rows.length) return [{ key: "other", parts: [] }];
  if (t.name === "Tuple") return [{ key: "all", parts: t.args }];
  if (isList(t)) {
    const of = (n: number, last = false): Case => ({ key: String(n), parts: Array.from({ length: n }, () => t.args[0]!), last });
    const size = fixedSize(t);
    if (size !== undefined) return [of(size)];
    // The longest case stands for all the longer lists.
    const longest = Math.max(...rows.map(r => r.parts.length)) + 1;
    return Array.from({ length: longest + 1 }, (_, n) => of(n, n === longest));
  }
  if (t.name === "bool") return [{ key: "true", parts: [] }, { key: "false", parts: [] }];
  const info = ctx.types.get(t.name);
  if (info?.fields.size) return [{ key: "all", parts: [...info.fields.keys()].map(k => fieldType(t, k, ctx)) }];
  return [...new Set(rows.map(r => r.key))].map(key => ({ key, parts: [] as Ty[] })).concat({ key: "other", parts: [] });
}

/** The parts of a row for one case, or undefined when the row does not match it. */
function specialize(row: Row, c: Case): Row[] | undefined {
  if (row.any) return c.parts.map(() => ANY);
  if (row.open) return row.parts.length <= c.parts.length ? c.parts.map((_, i) => row.parts[i] ?? ANY) : undefined;
  return row.key === c.key && !c.last ? row.parts : undefined;
}

/** Whether some value matches `row` and none of `before`. */
function useful(before: Row[][], row: Row[], types: Ty[], ctx: Ctx): boolean {
  if (!row.length) return !before.length;
  return casesOf(types[0]!, [row[0]!, ...before.map(r => r[0]!)], ctx).some(c => {
    const own = specialize(row[0]!, c);
    if (!own) return false;
    const rest = before.flatMap(r => {
      const parts = specialize(r[0]!, c);
      return parts ? [[...parts, ...r.slice(1)]] : [];
    });
    return useful(rest, [...own, ...row.slice(1)], [...c.parts, ...types.slice(1)], ctx);
  });
}

export function checkLikeArms(e: MatchExpr, t: Ty, ctx: Ctx): void {
  const before: Row[][] = [];
  for (const { pattern, pos } of e.arms) {
    if (pattern.kind !== "ShapePattern") return fail("range and oneOf cannot be mixed with like", pos, "test the value with like, or match the part in the arm");
    const row = [reduce(pattern.shape, t, ctx)];
    if (!useful(before, row, [t], ctx)) fail("unreachable match arm", pos, "the arms before it already match these values");
    before.push(row);
  }
  if (useful(before, [ANY], [t], ctx)) fail("non-exhaustive match: some values have no arm", e.pos, "add otherwise(() => ...) as the last arm");
}

// ---------- Rust ----------

/** The Rust pattern of an arm, and the tests of its strings: a String is compared in a guard. */
export function shapeCode(p: ShapePattern, subject: Ty, body: Expr | Block, ctx: Ctx): { code: string; tests: string[] } {
  const tests: string[] = [];
  const texts: string[] = shapeBindings(p, subject, ctx).map(b => b.info.rustName);
  const name = (binding: string | undefined, t: Ty, borrowed = !isCopy(t)): string | undefined =>
    binding && usesName(body, binding) ? (borrowed ? "ref " : "") + rustName(binding) : undefined;
  const print = (s: Shape, t: Ty): string => {
    const own = name(s.binding, t);
    if (s.test === "any") return own ?? "_";
    if (s.test === "literal" && isString(t)) {
      const text = own ? rustName(s.binding!) : ctx.freshName("matched_text", texts);
      texts.push(text);
      tests.push(`${text} == ${rustStringLiteral(String(s.literal.value))}`);
      return "ref " + text;
    }
    const code = s.test === "literal" ? emitLiteral(s.literal, t)
      : s.test === "list" ? list(s, t)
      : fields(s, t);
    return own ? `${own} @ ${code}` : code;
  };
  const list = (s: Shape & { test: "list" }, t: Ty): string => {
    const items = s.items.map((item, i) => print(item, partType(t, i)));
    if (t.name === "Tuple") return `(${items.join(", ")}${items.length === 1 ? "," : ""})`;
    if (s.rest) {
      const rest = name(s.rest.binding, t, true);
      items.push(rest ? rest + " @ .." : "..");
    }
    return `[${items.join(", ")}]`;
  };
  const fields = (s: Shape & { test: "fields" }, t: Ty): string => {
    const total = ctx.types.get(t.name)!.fields.size;
    const parts = s.fields.flatMap(f => {
      const code = print(f.shape, fieldType(t, f.key, ctx));
      const field = rustName(f.key);
      return code === "_" ? [] : [code === field || code === "ref " + field ? code : `${field}: ${code}`];
    });
    const path = renderType(t, ctx.uses).replace(/<.*$/s, "");
    if (parts.length < total) parts.push("..");
    return `${path} { ${parts.join(", ")} }`;
  };
  return { code: print(p.shape, subject), tests };
}

/** The matched value, read in place. */
export function likeSubject(e: MatchExpr, t: Ty, ctx: Ctx): string {
  const s = e.subject;
  if (s.kind === "ArrayExpr" && t.size) return emitOwned(s, ctx, t);
  if (borrowsWhileWritten(e, t, ctx)) {
    if (containsTrait(t)) fail("this arm modifies the value that it matches", s.pos, "copy the parts to keep before the match");
    requireBound(t, "Clone", ctx);
    return `${wrap(s, ctx, ATOM)}.clone()${isList(t) && fixedSize(t) === undefined ? "[..]" : ""}`;
  }
  if (isList(t) && fixedSize(t) === undefined) return wrap(s, ctx, ATOM) + "[..]";
  const mode = s.kind === "ThisExpr" ? "ref" : varOf(s, ctx)?.mode;
  return (mode === "ref" || mode === "mut" ? "*" : "") + emitExpr(s, ctx, t);
}

function borrowsWhileWritten(e: MatchExpr, t: Ty, ctx: Ctx): boolean {
  let root = e.subject;
  while (root.kind === "MemberExpr" || root.kind === "IndexExpr") root = root.object;
  if (root.kind !== "Identifier" && root.kind !== "ThisExpr") return false;
  const name = root.kind === "Identifier" ? root.name : undefined;
  return e.arms.some(arm => {
    if (arm.pattern.kind !== "ShapePattern") return false;
    if (!shapeBindings(arm.pattern, t, ctx).some(b => b.info.mode && usesName(arm.body, b.name))) return false;
    let written = false;
    forEachExpr(arm.body.kind === "Block" ? arm.body : [{ kind: "ExprStmt", expr: arm.body, pos: 0 }], x => {
      if (ctx.writes.has(x) && (name === undefined ? x.kind === "ThisExpr" : x.kind === "Identifier" && x.name === name)) written = true;
    });
    return written;
  });
}
