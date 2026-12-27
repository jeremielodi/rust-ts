// Unions of primitive types (lot 1 of the parser limitations): a named union of primitives
// becomes a Rust enum whose variants wrap the values, told apart by `typeof`.
//
//   type Id = string | int;                        enum Id { String(String), Number(i32) }
//   function show(id: Id): string {                fn show(id: &Id) -> String {
//     if (typeof id === "string") return id;           if let Id::String(id) = id { return id.clone(); }
//     return `#${id}`;                                 format!("#{}", id)
//   }                                              }
//
// The union is a tagged union whose tag is `typeof` (unions.ts narrows it as it narrows `s.kind`),
// and it prints its value as JavaScript does (impl Display).
import type { Expr, IfStmt, Stmt, UnionDecl } from "../ast.js";
import { fail, forEachExpr, variantName, type Ctx, type Narrowing, type UnionInfo, type VariantInfo } from "./context.js";
import { emitOwned, inferType } from "./expr.js";
import type { Out } from "./stmt.js";
import { isCopy, isKnown, isNumeric, renderType, resolveType, ty, type Ty } from "./types.js";
import { narrowArm, subjectCode, tagTest, typeNarrowing, withNarrowing, writesTo } from "./unions.js";

/** The tag of a union of primitives: what `typeof` gives. */
export const TYPEOF_TAG = "typeof";

const isPrimitiveUnion = (u: UnionInfo | undefined): u is UnionInfo => u?.tag === TYPEOF_TAG;

/** `type Id = string | int;`: one variant per typeof text, wrapping the Rust type of the member. */
export function primitiveUnionInfo(decl: UnionDecl, ctx: Ctx): UnionInfo | undefined {
  if (!decl.members.some(m => m.primitive)) return undefined;
  const variants = new Map<string, VariantInfo>();
  const written = new Map<string, string>();
  for (const m of decl.members) {
    if (!m.primitive) fail(`a union of primitive types only holds primitive types`, m.pos, "type Id = string | int;");
    const t = resolveType(m.primitive, ctx.types);
    const text = isNumeric(t) ? "number" : t.name === "String" || t.name === "char" ? "string" : t.name === "bool" ? "boolean" : undefined;
    if (!text) fail(`\`${renderType(t)}\` cannot be a member of a union of primitive types`, m.pos, "type Id = string | int;");
    const name = m.primitive.kind === "TypeRef" ? m.primitive.name : renderType(t);
    const other = written.get(text);
    if (other !== undefined)
      fail(`\`${other}\` and \`${name}\` are both a ${text} for typeof: a union of primitive types holds one type of each kind`, m.pos,
        "keep one of them, e.g. type Id = string | int;");
    written.set(text, name);
    variants.set(text, { variant: variantName(text), tagValue: text, fields: new Map(), struct: renderType(t) });
  }
  // Printed with Display, as its value: console.log(id), `${id}`, ids.join(", ").
  const info = ctx.types.get(decl.name);
  if (info) info.standard = { display: true, equality: false, order: false, factory: false, hashCode: false };
  return { tag: TYPEOF_TAG, variants, constructed: new Set() };
}

/** `typeof id`, where `id` is a union of primitives: the tag of the union. */
export function typeofAccess(e: Expr, ctx: Ctx): { object: Expr; name: string; union: UnionInfo } | undefined {
  if (e.kind !== "UnaryExpr" || e.op !== "typeof") return undefined;
  const t = inferType(e.operand, ctx);
  const union = ctx.types.get(t.name)?.unionInfo;
  return isPrimitiveUnion(union) ? { object: e.operand, name: t.name, union } : undefined;
}

/** `typeof id === "string"` of a union of primitives: tested at run time, not decided by typeofCheck.ts. */
export function isUnionTypeof(e: Expr, ctx: Ctx): boolean {
  if (e.kind === "UnaryExpr" && e.op === "typeof") return !!typeofAccess(e, ctx);
  return e.kind === "BinaryExpr" && ["===", "!==", "==", "!="].includes(e.op) &&
    (!!typeofAccess(e.left, ctx) || !!typeofAccess(e.right, ctx));
}

/** The union prints its value, as Node.js prints the string or the number it holds. */
export function primitiveUnionDisplay(decl: UnionDecl, u: UnionInfo): string[] {
  if (!isPrimitiveUnion(u)) return [];
  const arms = [...u.variants.values()].map(v => `            ${decl.name}::${v.variant}(value) => write!(f, "{value}"),`);
  return ["", `impl std::fmt::Display for ${decl.name} {`,
    "    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {",
    "        match self {", ...arms, "        }", "    }", "}"];
}

type TypeofTest = NonNullable<ReturnType<typeof tagTest>>;

/** `typeof id === "string"` on a variable that holds a union of primitives. */
function typeofTest(e: Expr, ctx: Ctx): TypeofTest | undefined {
  const test = tagTest(e, ctx);
  return test && isPrimitiveUnion(test.access.union) && test.access.object.kind === "Identifier" ? test : undefined;
}

/** The variant a branch holds: the tested one, or the only other one. */
function branchVariants(test: TypeofTest): { then?: VariantInfo; else?: VariantInfo } {
  const others = [...test.access.union.variants.values()].filter(v => v !== test.variant);
  const other = others.length === 1 ? others[0] : undefined;
  return test.negated ? { then: other, else: test.variant } : { then: test.variant, else: other };
}

/** For the ownership pass: the types of the narrowed variable in each branch. */
export function typeofBranches(e: Expr, ctx: Ctx): { then?: Narrowing; else?: Narrowing } | undefined {
  const test = typeofTest(e, ctx);
  if (!test) return undefined;
  const { then, else: other } = branchVariants(test);
  const narrow = (v?: VariantInfo) => v && typeNarrowing(test.access.object, test.access, v, ctx);
  return { then: narrow(then), else: narrow(other) };
}

/** Leaves the statements that follow: return, throw, break or continue on every path. */
function leaves(s: Stmt): boolean {
  if (s.kind === "ReturnStmt" || s.kind === "ThrowStmt" || s.kind === "LoopControl") return true;
  if (s.kind === "Block") return !!s.body.length && leaves(s.body.at(-1)!);
  if (s.kind === "IfStmt") return !!s.else && leaves(s.then) && leaves(s.else);
  return false;
}

/**
 * `if (typeof id === "string") return ...;` followed by code that reads `id`: as in TypeScript, the
 * code that follows holds the other variant. It becomes the else branch, so both are narrowed.
 */
export function mergeTypeofExit(list: Stmt[], i: number, ctx: Ctx): void {
  const s = list[i];
  if (s?.kind !== "IfStmt" || s.else || i === list.length - 1 || !leaves(s.then)) return;
  const test = typeofTest(s.test, ctx);
  if (!test || !branchVariants(test).else) return;
  const rest = list.slice(i + 1);
  const name = (test.access.object as Expr & { kind: "Identifier" }).name;
  let read = false;
  forEachExpr(rest, e => {
    if (e.kind === "Identifier" && e.name === name) read = true;
  });
  if (!read) return;
  list.splice(i, list.length - i, { ...s, else: { kind: "Block", body: rest, pos: rest[0]!.pos } });
}

/**
 * `if (typeof id === "string") { ... } else { ... }` → `match id { Id::String(id) => { ... } Id::Number(id) => { ... } }`:
 * each branch holds its variant. Undefined when the if is not such a test.
 */
export function emitTypeofMatch(s: IfStmt, ret: Ty, out: Out, ctx: Ctx, keyword: string,
  emitBlockBody: (body: Stmt, ret: Ty, out: Out, ctx: Ctx) => void): boolean {
  if (keyword !== "if" || !s.else) return false;
  const test = typeofTest(s.test, ctx);
  if (!test) return false;
  const { then, else: other } = branchVariants(test);
  if (!then) return false;
  const object = test.access.object;
  const mutable = writesTo(object, [s.then, s.else], ctx);
  out.line(`match ${subjectCode(object, mutable, ctx)} {`);
  out.indent();
  const arm = (variant: VariantInfo | undefined, body: Stmt) => {
    const narrowed = variant ? narrowArm(test.access, variant, [body], mutable, ctx) : { pattern: "_", narrowing: undefined };
    out.line(`${narrowed.pattern} => {`);
    withNarrowing(narrowed.narrowing, ctx, () => emitBlockBody(body, ret, out, ctx));
    out.line("}");
  };
  arm(then, s.then);
  arm(other, s.else);
  out.dedent();
  out.line("}");
  return true;
}

/** `size("abc")` where size borrows an Id: the value, wrapped in its variant, then borrowed. */
export function borrowedUnionArg(a: Expr, param: Ty, mode: "ref" | "mut" | "owned" | undefined, ctx: Ctx): string | undefined {
  if (!isPrimitiveUnion(ctx.types.get(param.name)?.unionInfo)) return undefined;
  const actual = inferType(a, ctx);
  if (!isKnown(actual) || actual.name === param.name) return undefined;
  return (mode === "mut" ? "&mut " : "&") + emitOwned(a, ctx, param);
}

/** A narrowed bool or number is matched by value (`&Flag::Boolean(f)`): it reads as a bool, not `&bool`. */
export function copiedVariant(variant: VariantInfo, mutable: boolean, ctx: Ctx): boolean {
  return !!variant.struct && !mutable && !ctx.types.has(variant.struct) && isCopy(ty(variant.struct));
}
