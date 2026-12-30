import { layoutAttribute } from "../layout.js";
// Discriminated unions: `type Shape = { kind: "circle"; r: double } | Rect;` → Rust `enum` with data.
// Inline members become struct variants (`Circle { r: f64 }`), named interfaces tuple variants (`Rect(Rect)`).
// `switch (s.kind)` and `if (s.kind === "circle")` narrow `s` to one variant: `match` / `if let` with bindings.

import type { Comment, Expr, MemberExpr, Stmt, UnionDecl } from "../ast.js";
import { applyComments } from "./comments.js";
import {
  fail, forEachExpr, rustName, variantName,
  type Ctx, type FieldInfo, type Narrowing, type TypeInfo, type UnionInfo, type VarInfo, type VariantInfo,
} from "./context.js";
import { emitExpr, inferType } from "./expr.js";
import { asStored, containsTrait, isCopy, renderType, resolveType, ty } from "./types.js";
import { leaves, copiedVariant, primitiveUnionDisplay, primitiveUnionInfo, typeofAccess } from "./primitiveUnions.js";

// ---------- declarations ----------

/** Resolves the members of a union. Named members must already have their fields (and tags) resolved. */
export function unionInfo(decl: UnionDecl, ctx: Ctx): UnionInfo {
  // type Id = string | int; (primitiveUnions.ts)
  const primitive = primitiveUnionInfo(decl, ctx);
  if (primitive) return primitive;
  const example = 'type Shape = { kind: "circle"; r: double } | { kind: "rect"; w: double };';
  // Tag candidates of each member: fields with a string literal type.
  const members = decl.members.map(m => {
    if (m.ref) {
      const info = ctx.types.get(m.ref);
      if (!info) fail(`unknown type \`${m.ref}\``, m.pos);
      if (info.isClass || info.isTrait || info.enumInfo || info.unionInfo)
        fail(`a union member must be an interface of fields or an object type, not \`${m.ref}\``, m.pos);
      return { m, tags: info.tags ?? new Map<string, string>() };
    }
    const tags = new Map<string, string>();
    for (const f of m.fields ?? []) if (f.type?.kind === "LiteralType") tags.set(f.name, f.type.value);
    return { m, tags };
  });
  const first = members[0]!;
  const tag = [...first.tags.keys()].find(name => members.every(x => x.tags.has(name)));
  if (!tag) fail(`the members of \`${decl.name}\` need a common tag field with a string literal type`, decl.pos, example);

  const variants = new Map<string, VariantInfo>();
  const rustVariants = new Map<string, string>();
  for (const { m, tags } of members) {
    const value = tags.get(tag)!;
    if (variants.has(value)) fail(`two members of \`${decl.name}\` have the same tag: ${tag}: ${JSON.stringify(value)}`, m.pos);
    const variant = variantName(value);
    const clash = rustVariants.get(variant);
    if (clash !== undefined) fail(`tags ${JSON.stringify(clash)} and ${JSON.stringify(value)} produce the same Rust variant: ${variant}`, m.pos, "rename one tag");
    rustVariants.set(variant, value);
    const fields = new Map<string, FieldInfo>();
    for (const f of m.fields ?? []) {
      if (f.name === tag) continue;
      if (!f.type) fail(`field \`${f.name}\` has no type`, f.pos, `${f.name}: int;`);
      if (f.type.kind === "LiteralType") fail("a union member can only have one string literal field: its tag", f.pos, `use string, or an enum`);
      const fty = asStored(resolveType(f.type, ctx.types));
      fields.set(f.name, { ty: f.optional ? ty("Option", fty) : fty, optional: f.optional });
    }
    variants.set(value, { variant, tagValue: value, fields, struct: m.ref });
  }
  return { tag, variants, constructed: new Set() };
}

import { explicitDerives } from "./derives.js";
import { holdsClosed } from "./closedTraits.js";
const DERIVE = "#[derive(Debug, Clone, PartialEq)]";

export function emitUnion(decl: UnionDecl, ctx: Ctx, comments?: Comment[]): string[] {
  const lines: string[] = [];
  applyComments(lines, comments, { doc: true });
  const u = ctx.types.get(decl.name)?.unionInfo;
  if (!u) return lines;
  const variants = [...u.variants.values()];
  const hasTrait = variants.some(v => v.struct
    ? [...(ctx.types.get(v.struct)?.fields.values() ?? [])].some(f => containsTrait(f.ty) || holdsClosed(f.ty))
    : [...v.fields.values()].some(f => containsTrait(f.ty) || holdsClosed(f.ty)));
  if (decl.layout) lines.push(layoutAttribute(decl.layout));
  if (!hasTrait) lines.push(DERIVE);
  const extra = explicitDerives(decl, ctx);
  if (hasTrait && extra.traits.size) fail("cannot derive on trait object variants", decl.pos);
  const additional = [...extra.traits].filter(t => !["Debug", "Clone", "PartialEq"].includes(t));
  if (additional.length) lines.push(`#[derive(${additional.join(", ")})]`);
  lines.push(...extra.attrs);
  lines.push(`${decl.exported ? "pub " : ""}enum ${decl.name} {`);
  decl.members.forEach((m, i) => {
    const v = variants[i]!;
    applyComments(lines, m.comments, { doc: true, pad: "    " });
    const fields = (m.fields ?? []).filter(f => f.name !== u.tag);
    const tagDecl = m.fields?.find(f => f.name === u.tag);
    const commented = !!m.endComments || (m.fields ?? []).some(f => f.comments || f.after);
    if (v.struct) lines.push(`    ${v.variant}(${v.struct}),`);
    else if (!fields.length && !commented) lines.push(`    ${v.variant},`);
    else if (!commented) {
      lines.push(`    ${v.variant} { ${fields.map(f => `${rustName(f.name)}: ${renderType(v.fields.get(f.name)!.ty, ctx.uses)}`).join(", ")} },`);
    } else {
      lines.push(`    ${v.variant} {`);
      // The tag field disappears: its comments stay, before the first field.
      applyComments(lines, tagDecl?.comments, { pad: "        " });
      applyComments(lines, tagDecl?.after, { pad: "        " });
      for (const f of fields) {
        applyComments(lines, f.comments, { doc: true, pad: "        " });
        lines.push(`        ${rustName(f.name)}: ${renderType(v.fields.get(f.name)!.ty, ctx.uses)},`);
        applyComments(lines, f.after, { pad: "        " });
      }
      applyComments(lines, m.endComments, { blankLines: false, pad: "        " });
      lines.push("    },");
    }
    applyComments(lines, m.after, { pad: "    " });
  });
  lines.push("}");
  lines.push(...primitiveUnionDisplay(decl, u));
  return lines;
}

/** Known once all code is generated: TS does not report variants that are never created, rustc does. */
export function finishUnion(decl: UnionDecl, ctx: Ctx, lines: string[]): void {
  const u = ctx.types.get(decl.name)?.unionInfo;
  if (!u || decl.exported) return;
  if ([...u.variants.values()].every(v => u.constructed.has(v.variant))) return;
  const at = lines.findIndex(l => l === DERIVE || l.includes(`enum ${decl.name} {`));
  lines.splice(at, 0, "#[allow(dead_code)]");
}

// ---------- tags ----------

export interface TagAccess {
  object: Expr;
  name: string;
  union: UnionInfo;
}

/** `s.kind`, where `s` is a union and `kind` its tag. */
export function tagAccess(e: Expr, ctx: Ctx): TagAccess | undefined {
  // `typeof id` of a union of primitives (primitiveUnions.ts).
  const typed = typeofAccess(e, ctx);
  if (typed) return typed;
  if (e.kind !== "MemberExpr") return undefined;
  const t = inferType(e.object, ctx);
  const union = ctx.types.get(t.name)?.unionInfo;
  return union && e.property === union.tag ? { object: e.object, name: t.name, union } : undefined;
}

/** The variant of a tag literal (`"circle"`), checked against the union. */
export function variantOf(access: TagAccess, value: Expr): VariantInfo {
  const tags = [...access.union.variants.keys()].map(t => JSON.stringify(t)).join(", ");
  if (value.kind !== "Literal" || value.litKind !== "string")
    fail(`expected a tag of \`${access.name}\`: a string literal`, value.pos, `one of ${tags}`);
  const v = access.union.variants.get(String(value.value));
  if (!v) fail(`${JSON.stringify(value.value)} is not a tag of \`${access.name}\``, value.pos, `tags: ${tags}`);
  return v;
}

/** `s.kind === "circle"` (or `!==`, either side). */
export function tagTest(e: Expr, ctx: Ctx): { access: TagAccess; variant: VariantInfo; negated: boolean } | undefined {
  if (e.kind !== "BinaryExpr" || !["===", "!==", "==", "!="].includes(e.op)) return undefined;
  const left = tagAccess(e.left, ctx);
  const right = left ? undefined : tagAccess(e.right, ctx);
  const access = left ?? right;
  if (!access) return undefined;
  const variant = variantOf(access, left ? e.right : e.left);
  return { access, variant, negated: e.op === "!==" || e.op === "!=" };
}

/** A tag comparison determines the opposite branch only for a two-member union. */
export function tagBranches(e: Expr, ctx: Ctx) {
  // Only the true side of && and the false side of || keep the first test's
  // information. Keep the suffix grouped so short-circuit evaluation is preserved.
  const op = e.kind === "BinaryExpr" && (e.op === "&&" || e.op === "||") ? e.op : undefined;
  let first = e;
  let guard: Expr | undefined;
  while (op && first.kind === "BinaryExpr" && first.op === op) {
    guard = guard ? { kind: "BinaryExpr", op, left: first.right, right: guard, pos: first.right.pos } : first.right;
    first = first.left;
  }
  const test = tagTest(first, ctx);
  if (!test || test.access.object.kind !== "Identifier") return;
  const { access, variant, negated } = test;
  const variants = access.union.variants;
  const other = variants.size === 2 ? [...variants.values()].find(v => v !== variant) : undefined;
  const then = op === "||" ? undefined : negated ? other : variant;
  const otherwise = op === "&&" ? undefined : negated ? variant : other;
  if (guard && !then && !otherwise) return;
  return { access, then, otherwise, guard };
}

export function readsPayload(access: TagAccess, body: Stmt[]): boolean {
  const object = access.object;
  if (object.kind !== "Identifier") return false;
  let found = false;
  forEachExpr(body, e => {
    if (e.kind === "MemberExpr" && e.object.kind === "Identifier" && e.object.name === object.name &&
        e.property !== access.union.tag) found = true;
  });
  return found;
}

/** A direct assignment establishes a new variant for the rest of this block. */
export function assignedTag(s: Stmt, ctx: Ctx) {
  if (s.kind !== "ExprStmt" || s.expr.kind !== "AssignExpr" || s.expr.op !== "=") return;
  const { target, value } = s.expr;
  if (target.kind !== "Identifier") return;
  const v = ctx.lookup(target.name);
  if (!v) return;
  const info = ctx.types.get(v.ty.name);
  const union = info?.unionInfo;
  if (!union || !info) return;
  const tag = value.kind === "ObjectExpr" && value.fields.find(f => f.name === union.tag)?.value;
  const variant = tag && tag.kind === "Literal" ? union.variants.get(String(tag.value))
    : unionVariantOf(info, inferType(value, ctx).name);
  return { access: { object: target, name: v.ty.name, union }, variant, v };
}

// Like mergeTypeofExit, make the continuation a branch for ownership analysis.
// Keep track of synthetic branches so codegen can emit a flat let-else guard.
export const tagExits = new WeakSet<Stmt>();
export function mergeTagExit(list: Stmt[], i: number, ctx: Ctx): void {
  const s = list[i];
  if (s?.kind !== "IfStmt" || s.else || i + 1 === list.length || !leaves(s.then)) return;
  const test = tagBranches(s.test, ctx);
  if (!test?.otherwise) return;
  const rest = list.slice(i + 1);
  const object = test.access.object;
  if (object.kind !== "Identifier" || !readsPayload(test.access, rest)) return;
  s.else = { kind: "Block", body: rest, pos: rest[0]!.pos };
  list.length = i + 1;
  if (!readsPayload(test.access, [s.then])) tagExits.add(s);
}

/** Pattern without bindings: `Shape::Circle { .. }`, `Shape::Rect(_)`, `Shape::Empty`. */
export function plainPattern(name: string, v: VariantInfo): string {
  if (v.struct) return `${name}::${v.variant}(_)`;
  return v.fields.size ? `${name}::${v.variant} { .. }` : `${name}::${v.variant}`;
}

// ---------- narrowing ----------

function findNarrowing(v: VarInfo | undefined, ctx: Ctx): Narrowing | undefined {
  if (!v) return undefined;
  for (let i = ctx.narrowings.length - 1; i >= 0; i--) if (ctx.narrowings[i]!.v === v) return ctx.narrowings[i];
  return undefined;
}

/** The variable an identifier designates; a narrowed named variant is the wrapped struct. */
export function varOf(e: Expr, ctx: Ctx): VarInfo | undefined {
  if (e.kind !== "Identifier") return undefined;
  const v = ctx.lookup(e.name);
  return findNarrowing(v, ctx)?.whole ?? v;
}

/** `s.r` inside a narrowed inline variant: the pattern binding. */
export function narrowedField(e: MemberExpr, ctx: Ctx): VarInfo | undefined {
  if (e.object.kind !== "Identifier") return undefined;
  return findNarrowing(ctx.lookup(e.object.name), ctx)?.fields.get(e.property);
}

/** Field info of `s.r` inside a narrowed inline variant (also when the field has no binding). */
export function narrowedFieldInfo(e: MemberExpr, ctx: Ctx): FieldInfo | undefined {
  if (e.object.kind !== "Identifier") return undefined;
  const n = findNarrowing(ctx.lookup(e.object.name), ctx);
  return n && !n.variant.struct ? n.variant.fields.get(e.property) : undefined;
}

export function withNarrowing<T>(n: Narrowing | undefined, ctx: Ctx, fn: () => T): T {
  if (!n) return fn();
  ctx.narrowings.push(n);
  try {
    return fn();
  } finally {
    ctx.narrowings.pop();
  }
}

/** Narrowing used for type inference only (ownership analysis): every field, no bindings. */
export function typeNarrowing(object: Expr, access: TagAccess, variant: VariantInfo, ctx: Ctx): Narrowing | undefined {
  const v = object.kind === "Identifier" ? ctx.lookup(object.name) : undefined;
  if (!v) return undefined;
  const fields = new Map<string, VarInfo>();
  for (const [name, f] of variant.fields) fields.set(name, { rustName: rustName(name), ty: f.ty, mutable: v.mutable });
  const whole = variant.struct ? { ...v, ty: ty(variant.struct) } : undefined;
  return { v, union: access.name, variant, whole, fields };
}

/** Some code of the arms modifies the narrowed variable: the match borrows it mutably. */
export function writesTo(object: Expr, bodies: Stmt[], ctx: Ctx): boolean {
  if (object.kind !== "Identifier") return false;
  let found = false;
  forEachExpr(bodies, e => {
    if (e.kind === "Identifier" && e.name === object.name && ctx.writes.has(e)) found = true;
  });
  return found;
}

/** `match s` for a borrowed parameter, `match &s` / `match &mut s` otherwise. */
export function subjectCode(object: Expr, mutable: boolean, ctx: Ctx): string {
  const code = emitExpr(object, ctx);
  const mode = varOf(object, ctx)?.mode;
  if (mode === "ref" || mode === "mut") return code;
  return (mutable ? "&mut " : "&") + code;
}

/** Every name the arm mentions or declares: bindings must not shadow them. */
function namesIn(node: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(node)) node.forEach(n => namesIn(n, out));
  else if (node && typeof node === "object") {
    for (const [key, value] of Object.entries(node)) {
      if (key === "comments" || key === "after" || key === "endComments") continue;
      if ((key === "name" || key === "binding") && typeof value === "string") out.add(rustName(value));
      else if (typeof value === "object") namesIn(value, out);
    }
  }
  return out;
}

/** Pattern of an arm narrowed to `variant`, binding only what `body` reads. */
export function narrowArm(access: TagAccess, variant: VariantInfo, body: Stmt[], mutable: boolean, ctx: Ctx, reassign = false): { pattern: string; narrowing?: Narrowing } {
  const path = `${access.name}::${variant.variant}`;
  const object = access.object;
  const v = object.kind === "Identifier" ? ctx.lookup(object.name) : undefined;
  if (!v || object.kind !== "Identifier") return { pattern: plainPattern(access.name, variant) };
  // Only bind fields used before the first replacement, including its RHS.
  const statements = body.flatMap(s => s.kind === "Block" ? s.body : [s]);
  const at = statements.findIndex(s => s.kind === "ExprStmt" && s.expr.kind === "AssignExpr" &&
    s.expr.target.kind === "Identifier" && s.expr.target.name === object.name);
  if (at >= 0) {
    const write = statements[at]!;
    if (write.kind === "ExprStmt" && write.expr.kind === "AssignExpr") {
      body = [...statements.slice(0, at), { ...write, expr: write.expr.value }];
      reassign = true;
    }
  }
  const mode = mutable ? "mut" as const : "ref" as const;
  if (variant.struct) {
    let used = false;
    forEachExpr(body, e => {
      if (e.kind === "Identifier" && e.name === object.name) used = true;
    });
    if (!used) return { pattern: `${path}(_)` };
    // A bool or a number of a union of primitives is copied out of the borrowed union (primitiveUnions.ts).
    if (copiedVariant(variant, mutable, ctx)) {
      const whole: VarInfo = { rustName: v.rustName, ty: ty(variant.struct), mutable: v.mutable };
      return { pattern: `&${path}(${v.rustName})`, narrowing: { v, union: access.name, variant, whole, fields: new Map() } };
    }
    const binding = reassign ? ctx.freshName(v.rustName + "_value", namesIn(body)) : v.rustName;
    const whole: VarInfo = { rustName: binding, ty: ty(variant.struct), mutable: v.mutable, mode };
    return { pattern: `${path}(${binding})`, narrowing: { v, union: access.name, variant, whole, fields: new Map() } };
  }
  if (!variant.fields.size) return { pattern: path };
  const read: string[] = [];
  forEachExpr(body, e => {
    if (e.kind === "MemberExpr" && e.object.kind === "Identifier" && e.object.name === object.name &&
        variant.fields.has(e.property) && !read.includes(e.property)) read.push(e.property);
  });
  const order = [...variant.fields.keys()];
  read.sort((x, y) => order.indexOf(x) - order.indexOf(y));
  const avoid = namesIn(body);
  const fields = new Map<string, VarInfo>();
  const parts: string[] = [];
  for (const name of read) {
    const field = variant.fields.get(name)!;
    const binding = ctx.freshName(rustName(name), avoid);
    avoid.add(binding);
    parts.push(binding === rustName(name) ? binding : `${rustName(name)}: ${binding}`);
    // Matched by reference: a Copy field is read through `*`, other fields stay borrowed.
    fields.set(name, isCopy(field.ty)
      ? { rustName: "*" + binding, ty: field.ty, mutable: v.mutable }
      : { rustName: binding, ty: field.ty, mutable: v.mutable, mode });
  }
  if (read.length < variant.fields.size) parts.push("..");
  return { pattern: `${path} { ${parts.join(", ")} }`, narrowing: { v, union: access.name, variant, fields } };
}

/** A value of a named member where the union is expected: `Shape::Rect(rect)`. */
export function unionVariantOf(expected: TypeInfo, actualName: string): VariantInfo | undefined {
  return [...(expected.unionInfo?.variants.values() ?? [])].find(v => v.struct === actualName);
}
