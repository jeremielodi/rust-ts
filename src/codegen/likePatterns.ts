// P8-8b: `like(pattern, arm)`, patterns over lists, tuples, interfaces and classes (likeArms.ts).
//
//   match(xs, [like([], () => 0), like([_, rest], ([first, ...others]) => first + others.length)])
//     →  match xs[..] { [] => 0, [first, ref others @ ..] => first + others.len() as i32 }
//
// The value is read in place: Copy parts are copied and the other parts are borrowed (`ref`).
// It is copied first when an arm modifies the variable while it reads a borrowed part of it.
import type { Expr, Literal, MatchArm, MatchExpr, Pattern, Shape } from "../ast.js";
import { fail, forEachExpr, rustName, type Ctx, type VariantInfo, type VarInfo } from "./context.js";
import { ATOM, emitExpr, emitLiteral, emitOwned, inferType, rustStringLiteral, usesName, wrap } from "./expr.js";
import { fieldType, requireBound } from "./generics.js";
import { integer, integerBounds } from "./matchPatterns.js";
import { containsTrait, isCopy, isFloat, isInt, isKnown, isString, renderType, ty, type Ty } from "./types.js";
import { plainPattern, varOf } from "./unions.js";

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

// ---------- types of the parts ----------

const plain = new Set(["any", "none"]);
/** The type that a pattern tests: the value inside an optional one. */
const testedType = (s: Shape, t: Ty): Ty => (t.name === "Option" && !plain.has(s.test) ? t.args[0]! : t);
const partType = (t: Ty, i: number): Ty => (t.name === "Tuple" ? t.args[i] : t.args[0]) ?? ty("?");

interface Fields {
  types: Map<string, Ty>;
  /** The fields that the pattern tests or names, without the tag. */
  parts: { key: string; shape: Shape }[];
  /** The members of a union that the tag selects. */
  variants?: VariantInfo[];
}

const variantFields = (v: VariantInfo, ctx: Ctx): Map<string, Ty> =>
  new Map([...(v.struct ? ctx.types.get(v.struct)!.fields : v.fields)].map(([k, f]) => [k, f.ty]));

function fieldsOf(s: Shape & { test: "fields" }, t: Ty, ctx: Ctx): Fields {
  const info = ctx.types.get(t.name);
  const union = info?.unionInfo;
  if (union) {
    const tags = [...union.variants.keys()].map(k => JSON.stringify(k)).join(", ");
    const tag = s.fields.find(f => f.key === union.tag);
    const options = tag?.shape.test === "choice" ? tag.shape.options : tag ? [tag.shape] : [];
    if (!tag || !options.every(o => o.test === "literal")) return fail(`${t.name} is a union: the pattern gives its tag`, s.pos, `like({ ${union.tag}: ... }), one of ${tags}`);
    if (tag.shape.binding) fail(`the tag ${union.tag} cannot be named in a pattern`, tag.shape.pos, "the pattern already gives it");
    const variants = options.map(o => {
      const value = (o as Shape & { test: "literal" }).literal;
      return union.variants.get(String(value.value)) ?? fail(`${value.raw} is not a tag of ${t.name}`, o.pos, "tags: " + tags);
    });
    const parts = s.fields.filter(f => f !== tag);
    if (variants.length > 1 && parts.length) fail("the members of a union have different fields", parts[0]!.shape.pos, "write one like for each tag");
    return { types: variants.length > 1 ? new Map() : variantFields(variants[0]!, ctx), parts, variants };
  }
  if (!info || info.isTrait || t.trait || !info.fields.size)
    return fail(`an object pattern does not match type ${renderType(t)}`, s.pos, "it reads the fields of an interface or of a class");
  return { types: new Map([...info.fields.keys()].map(k => [k, fieldType(t, k, ctx)])), parts: s.fields };
}

// ---------- names ----------

/** The variables of an arm. Parts that are not Copy are references. */
export function shapeBindings(p: ShapePattern, subject: Ty, ctx: Ctx): { name: string; info: VarInfo }[] {
  const found: { name: string; info: VarInfo }[] = [];
  const add = (name: string | undefined, t: Ty, sliceView = false) => {
    if (name) found.push({ name, info: { rustName: rustName(name), ty: t, mutable: false, ...((sliceView || !isCopy(t)) && { mode: "ref" as const }), ...(sliceView && { sliceView }) } });
  };
  const visit = (s: Shape, whole: Ty): void => {
    // A whole T[] is matched as a slice: `ref all` in `match xs[..]`.
    add(s.binding, whole, s === p.shape && isList(whole) && fixedSize(whole) === undefined);
    const t = testedType(s, whole);
    if (s.test === "list") {
      s.items.forEach((item, i) => visit(item, partType(t, i)));
      add(s.rest?.binding, plainList(t), true);
    } else if (s.test === "fields") {
      const { types, parts } = fieldsOf(s, t, ctx);
      for (const f of parts) visit(f.shape, types.get(f.key) ?? ty("?"));
    }
  };
  visit(p.shape, subject);
  return found;
}

// ---------- checks ----------

type Span = [bigint, bigint];
/** A pattern reduced to the cases that it accepts, for the coverage of the arms. */
type Row = { any: true } | { any?: false; keys: string[]; spans?: Span[]; parts: Row[]; open?: boolean };
/** One case of a type: every value has exactly one case. */
type Case = { key: string; parts: Ty[]; last?: boolean; at?: bigint };
const ANY: Row = { any: true };
const one = (key: string, parts: Row[] = []): Row => ({ keys: [key], parts });

/** The spans of a range that Rust prints (`5 | 6..=9` after `0..=5`), and the tests of some shapes replaced by others. */
const printedSpans = new WeakMap<Shape, Span[]>();
type Replaced = Map<Shape, Row>;

function reduce(s: Shape, whole: Ty, ctx: Ctx, replaced: Replaced, inside = false): Row {
  if (!isKnown(whole)) fail("the type of this value is unknown", s.pos, "give a type to the matched variable");
  if (s.test === "any") return ANY;
  if (s.test === "none") return whole.name === "Option" ? one("None") : fail(`undefined does not match type ${renderType(whole)}`, s.pos, "only an optional value can be missing");
  const row = replaced.get(s) ?? reduceTested(s, testedType(s, whole), ctx, replaced, inside);
  return whole.name === "Option" ? one("Some", [row]) : row;
}

function reduceTested(s: Shape, t: Ty, ctx: Ctx, replaced: Replaced, inside: boolean): Row {
  const number = (lit: Literal): bigint => {
    const [min, max] = integerBounds(t), n = integer(lit);
    if (n < min || n > max) fail("pattern outside the range of " + t.name, lit.pos);
    return n;
  };
  switch (s.test) {
    case "any": case "none": return ANY;
    case "literal": {
      const lit = s.literal;
      const kind = isString(t) ? "string" : t.name === "bool" ? "boolean" : isInt(t) || isFloat(t) ? "number" : undefined;
      if (kind !== lit.litKind) fail(`the pattern ${lit.raw} does not match type ${renderType(t)}`, s.pos);
      if (isInt(t)) return { keys: [], spans: [[number(lit), number(lit)]], parts: [] };
      return one(String(lit.value === 0 ? 0 : lit.value));
    }
    case "member": {
      if (!ctx.types.get(s.owner)?.enumInfo) fail(`a pattern is made of literals and enum members: ${s.owner}.${s.member} is a computed value`, s.pos, "compare it in a test: like(_, when(x => x === ..., x => ...))");
      const info = ctx.types.get(t.name)?.enumInfo;
      if (!info || s.owner !== t.name) return fail(`${s.owner}.${s.member} does not match type ${renderType(t)}`, s.pos, "a pattern takes literals and the members of an enum");
      if (!info.members.has(s.member)) fail(`enum ${t.name} has no member ${s.member}`, s.pos, "members: " + [...info.members.keys()].join(", "));
      return one(s.member);
    }
    case "range": {
      if (!isInt(t)) return fail(`range does not match type ${renderType(t)}`, s.pos, "it takes the bounds of an integer");
      const first = number(s.first), last = number(s.last);
      if (first > last) fail("range starts after its end", s.pos);
      return { keys: [], spans: [[first, last]], parts: [] };
    }
    case "choice": {
      const rows = s.options.map(o => reduceTested(o, t, ctx, replaced, inside)) as Exclude<Row, { any: true }>[];
      const spans = rows.flatMap(r => r.spans ?? []), keys = rows.flatMap(r => r.keys);
      rows.forEach((r, i) => {
        if (rows.slice(0, i).some(o => (r.spans ? o.spans![0]![0] === r.spans[0]![0] : o.keys[0] === r.keys[0]))) fail("this alternative is given twice", s.options[i]!.pos);
      });
      return { keys, ...(spans.length && { spans }), parts: [] };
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
      const parts = s.items.map((item, i) => reduce(item, partType(t, i), ctx, replaced, true));
      return t.name === "Tuple" ? one("all", parts) : { keys: [String(parts.length)], parts, open: !!s.rest };
    }
    case "fields": {
      const { types, parts, variants } = fieldsOf(s, t, ctx);
      const names = [...types.keys()];
      const rows: Row[] = names.map(() => ANY);
      const links = ctx.types.get(variants?.[0]?.struct ?? t.name)!.fields;
      for (const f of parts) {
        const at = names.indexOf(f.key);
        if (at < 0) fail(`${t.name} has no field ${f.key}`, f.shape.pos, "fields: " + names.join(", "));
        if (links.get(f.key)?.boxedLink && (f.shape.binding || !plain.has(f.shape.test))) fail("a recursive link can only be tested with undefined in a pattern", f.shape.pos, "name the whole value, then read the link");
        rows[at] = reduce(f.shape, types.get(f.key)!, ctx, replaced, true);
      }
      // One alternative of the tag, when checkLikeArms tests them one by one.
      const tag = variants && s.fields.find(f => !parts.includes(f));
      const only = tag && replaced.get(tag.shape);
      const chosen = only && !only.any ? variants!.filter(v => v.tagValue === only.keys[0]) : variants;
      return { keys: chosen ? chosen.map(v => v.variant) : ["all"], parts: rows };
    }
  }
}

/** The cases to try for a value of type `t`: enough of them to tell the patterns of `column` apart. */
function casesOf(t: Ty, column: Row[], ctx: Ctx): Case[] {
  const rows = column.filter(r => !r.any) as Exclude<Row, { any: true }>[];
  if (!rows.length) return [{ key: "other", parts: [] }];
  if (t.name === "Option") return [{ key: "Some", parts: [t.args[0]!] }, { key: "None", parts: [] }];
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
  if (isInt(t)) {
    // The values between two bounds of the patterns behave alike: one of them is enough.
    const [min, max] = integerBounds(t);
    const starts = new Set([min]);
    for (const [lo, hi] of rows.flatMap(r => r.spans ?? [])) { starts.add(lo); if (hi < max) starts.add(hi + 1n); }
    const cases: Case[] = [...starts].map(at => ({ key: "", parts: [], at }));
    // Rust does not count the values of usize and isize.
    return t.name.endsWith("size") ? [...cases, { key: "other", parts: [] }] : cases;
  }
  const info = ctx.types.get(t.name);
  if (info?.enumInfo) return [...info.enumInfo.members.keys()].map(key => ({ key, parts: [] }));
  if (info?.unionInfo) return [...info.unionInfo.variants.values()].map(v => ({ key: v.variant, parts: [...variantFields(v, ctx).values()] }));
  if (info?.fields.size) return [{ key: "all", parts: [...info.fields.keys()].map(k => fieldType(t, k, ctx)) }];
  return [...new Set(rows.flatMap(r => r.keys))].map(key => ({ key, parts: [] as Ty[] })).concat({ key: "other", parts: [] });
}

/** The parts of a row for one case, or undefined when the row does not match it. */
function specialize(row: Row, c: Case): Row[] | undefined {
  const parts = (r: Row[]) => c.parts.map((_, i) => r[i] ?? ANY);
  if (row.any) return parts([]);
  if (row.spans) return c.at !== undefined && row.spans.some(([lo, hi]) => lo <= c.at! && c.at! <= hi) ? [] : undefined;
  if (row.open) return row.parts.length <= c.parts.length ? parts(row.parts) : undefined;
  return row.keys.includes(c.key) && !c.last ? parts(row.parts) : undefined;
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

/** The ranges and alternatives of a pattern, each with its place in the value. */
function leaves(s: Shape, path = ""): { shape: Shape; path: string }[] {
  if (s.test === "list") return s.items.flatMap((item, i) => leaves(item, `${path}/${i}`));
  if (s.test === "fields") return s.fields.flatMap(f => leaves(f.shape, `${path}/${f.key}`));
  return s.test === "range" || s.test === "choice" ? [{ shape: s, path }] : [];
}

export function checkLikeArms(e: MatchExpr, t: Ty, ctx: Ctx): void {
  const before: Row[][] = [];
  const ranges: { path: string; span: Span }[] = [];
  for (const { pattern, pos, guard } of e.arms) {
    if (pattern.kind !== "ShapePattern") return fail("range and oneOf cannot be mixed with like", pos, "put them inside like: like(range(1, 9), x => ...)");
    const test = (replaced: Replaced) => useful(before, [reduce(pattern.shape, t, ctx, replaced)], [t], ctx);
    const row = [reduce(pattern.shape, t, ctx, new Map())];
    if (!test(new Map())) fail("unreachable match arm", pos, "the arms before it already match these values");
    for (const { shape, path } of leaves(pattern.shape)) {
      if (shape.test === "choice") for (const option of shape.options) {
        const alone = reduceTestedOption(option);
        if (alone && !test(new Map([[shape, alone]]))) fail("unreachable alternative", option.pos, "the arms before it already match this value");
      }
      if (shape.test !== "range") continue;
      // Rust warns about two ranges that share one bound: that value is printed on its own, or left out.
      const span: Span = [integer(shape.first), integer(shape.last)];
      const near = ranges.filter(r => r.path === path).map(r => r.span);
      ranges.push({ path, span });
      if (span[0] === span[1]) continue;
      const low = near.some(r => r[0] < r[1] && r[1] === span[0]), high = near.some(r => r[0] < r[1] && r[0] === span[1]);
      const pieces: Span[] = [];
      const single = (n: bigint) => { if (test(new Map([[shape, { keys: [], spans: [[n, n]], parts: [] }]]))) pieces.push([n, n]); };
      if (low) single(span[0]);
      const middle: Span = [span[0] + (low ? 1n : 0n), span[1] - (high ? 1n : 0n)];
      if (middle[0] <= middle[1]) pieces.push(middle);
      if (high) single(span[1]);
      printedSpans.set(shape, pieces);
    }
    // An arm with a test does not cover its values.
    if (!guard) before.push(row);
  }
  if (useful(before, [ANY], [t], ctx)) fail("non-exhaustive match: some values have no arm", e.pos, "add otherwise(() => ...) as the last arm");
}

/** One alternative of oneOf, as a row. The tags of a union have no row: fieldsOf reads them. */
function reduceTestedOption(option: Shape): Row | undefined {
  if (option.test === "member") return one(option.member);
  if (option.test !== "literal") return undefined;
  const lit = option.literal;
  if (lit.litKind === "number" && /^-?[\d_]+$|^-?0[xob]/i.test(lit.raw)) return { keys: [String(lit.value)], spans: [[integer(lit), integer(lit)]], parts: [] };
  return one(String(lit.value));
}

// ---------- Rust ----------

/** The Rust pattern of an arm, and the tests of its strings: a String is compared in a guard. */
export function shapeCode(arm: MatchArm & { pattern: ShapePattern }, subject: Ty, ctx: Ctx): { code: string; tests: string[] } {
  const p = arm.pattern;
  const tests: string[] = [];
  const texts: string[] = shapeBindings(p, subject, ctx).map(b => b.info.rustName);
  const reads = (binding: string) => usesName(arm.body, binding) || (!!arm.guard && usesName(arm.guard, binding));
  const name = (binding: string | undefined, t: Ty, borrowed = !isCopy(t)): string | undefined =>
    binding && reads(binding) ? (borrowed ? "ref " : "") + rustName(binding) : undefined;
  const print = (s: Shape, whole: Ty): string => {
    const own = name(s.binding, whole);
    if (s.test === "any") return own ?? "_";
    const t = testedType(s, whole);
    const optional = whole.name === "Option" && s.test !== "none";
    if (isString(t) && (s.test === "literal" || s.test === "choice")) {
      const text = own && !optional ? rustName(s.binding!) : ctx.freshName("matched_text", texts);
      texts.push(text);
      const values = (s.test === "literal" ? [s] : s.options).map(o => rustStringLiteral(String((o as Shape & { test: "literal" }).literal.value)));
      tests.push(values.length === 1 ? `${text} == ${values[0]}` : `matches!(&${text}[..], ${values.join(" | ")})`);
      if (!optional) return "ref " + text;
      return own ? `${own} @ Some(ref ${text})` : `Some(ref ${text})`;
    }
    const code = tested(s, t);
    const full = optional ? `Some(${code})` : code;
    return own ? `${own} @ ${!optional && code.includes(" | ") ? `(${code})` : full}` : full;
  };
  const tested = (s: Shape, t: Ty): string => {
    switch (s.test) {
      case "any": return "_";
      case "none": return "None";
      case "literal": return emitLiteral(s.literal, t);
      case "member": return `${path(t)}::${ctx.types.get(t.name)!.enumInfo!.members.get(s.member)!.variant}`;
      case "choice": return s.options.map(o => tested(o, t)).join(" | ");
      case "range": return (printedSpans.get(s) ?? [[integer(s.first), integer(s.last)] as Span]).map(([lo, hi]) => (lo === hi ? String(lo) : `${lo}..=${hi}`)).join(" | ");
      case "list": return list(s, t);
      case "fields": return fields(s, t);
    }
  };
  const path = (t: Ty): string => renderType(t, ctx.uses).replace(/<.*$/s, "");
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
    const { types, parts, variants } = fieldsOf(s, t, ctx);
    const printed = parts.flatMap(f => {
      const code = print(f.shape, types.get(f.key)!);
      const field = rustName(f.key);
      return code === "_" ? [] : [code === field || code === "ref " + field ? code : `${field}: ${code}`];
    });
    if (variants && !printed.length) return variants.map(v => plainPattern(path(t), v)).join(" | ");
    if (printed.length < types.size) printed.push("..");
    const [v] = variants ?? [];
    const body = `{ ${printed.join(", ")} }`;
    if (!v) return `${path(t)} ${body}`;
    return v.struct ? `${path(t)}::${v.variant}(${path(ty(v.struct))} ${body})` : `${path(t)}::${v.variant} ${body}`;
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
