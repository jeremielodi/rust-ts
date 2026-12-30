// `let x = xs[0]; x.n = 1;`: in JavaScript x is the element itself, not a copy.
//
//   let x = xs[0]; x.n = 1;               →  let x = &mut xs[0]; x.n = 1;
//   let o = conf.options; o.level = 3;    →  let o = &mut conf.options; o.level = 3;
//   let f = xs.find(...); if (f !== undefined) { f.n = 8; }
//
// A variable that is only read keeps its copy or its move. Rust lends the value to one name at
// a time: a use of xs between two uses of x is refused with a message.
import type { AssignExpr, CallExpr, Expr, LetDecl, Stmt } from "../ast.js";
import { fail, forEachExpr, rustName, type Ctx } from "./context.js";
import { emitExpr, inferType } from "./expr.js";
import { chosenPlace, emitChosen, lendsForWriting, resultPlace, sharedValue } from "./mutableReturns.js";
import { isNonNull } from "../nonNull.js";
import { isBoxed, renderType, resolveType } from "./types.js";

/** The variables that borrow a value to change it, found by the ownership pass. */
const aliases = new WeakSet<object>();
const assignments = new WeakSet<Expr>();

export const isAlias = (decl: object): boolean => aliases.has(decl);
export const markAlias = (decl: object): void => { aliases.add(decl); };
export const markAliasAssign = (e: Expr): void => { assignments.add(e); };

/** The variable (or "this") that a value belongs to, with the fields that lead to it. */
export interface Source { root: Expr; path: string[] }

export function sourceOf(e: Expr, ctx: Ctx): Source | undefined {
  const t = inferType(e, ctx);
  // A type parameter may be a number: its values are given and returned.
  return sharedValue(t, ctx) && !ctx.types.get(t.name)?.parameter ? placeOf(e, ctx) : undefined;
}

function placeOf(e: Expr, ctx: Ctx): Source | undefined {
  switch (e.kind) {
    case "Identifier": return ctx.lookup(e.name) ? { root: e, path: [] } : undefined;
    case "ThisExpr": return { root: e, path: [] };
    case "MemberExpr": {
      const from = placeOf(e.object, ctx);
      // The path stops at an element: `xs[0].tags` is a part of `xs`.
      return from && { root: from.root, path: from.path.at(-1) === "[]" ? from.path : [...from.path, e.property] };
    }
    case "IndexExpr": return inside(placeOf(e.object, ctx));
    case "CastExpr": return isNonNull(e) ? placeOf(e.value, ctx) : undefined;
    case "CallExpr": {
      const from = chosenPlace(e, ctx) && e.callee.kind === "MemberExpr" ? e.callee.object : resultPlace(e, ctx);
      return from && inside(placeOf(from, ctx));
    }
    default: return undefined;
  }
}

const inside = (from: Source | undefined): Source | undefined =>
  from && (from.path.at(-1) === "[]" ? from : { root: from.root, path: [...from.path, "[]"] });

/** `a ? xs[0] : xs[1]`, `xs[0] ?? other`: a value that may be shared, which Rust cannot lend here. */
export function mayShare(e: Expr, ctx: Ctx): boolean {
  if (e.kind === "ConditionalExpr") return [e.then, e.else].some(x => !!sourceOf(x, ctx) || mayShare(x, ctx));
  if (e.kind === "BinaryExpr" && (e.op === "??" || e.op === "||")) return [e.left, e.right].some(x => !!sourceOf(x, ctx) || mayShare(x, ctx));
  return false;
}

/** Do two places share a part? `this.count` and `this.items` do not. */
export function overlapping(a: string[], b: string[]): boolean {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] === "[]" || b[i] === "[]";
  return true;
}

export const lostAlias = (name: string, pos: number): never =>
  fail(`\`${name}\` may be a part of another value, and rust-ts would change a copy`, pos, "change the value where it is stored, or copy it first: { ...value }, [...list]");

export const keptByFunction = (name: string, pos: number): never =>
  fail(`\`${name}\` changes a part of another value, and a stored function uses it`, pos, "use the value where it is stored inside the function");

export const usedWhileLent = (source: string, name: string, pos: number): never =>
  fail(`\`${source}\` is used while \`${name}\` still changes a part of it`, pos,
    `finish with \`${name}\` first, or take the value again after this line`);

/** The code of the borrow: `&mut xs[0]`, or the `Option<&mut Item>` of a find. */
function borrowed(value: Expr, ctx: Ctx): string {
  if (chosenPlace(value, ctx)) return emitChosen(value, ctx);
  const e = value as Expr;
  let root: Expr = e;
  while (root.kind === "MemberExpr" || root.kind === "IndexExpr") root = root.object;
  if (root.kind === "Identifier") {
    const v = ctx.lookup(root.name);
    if (v && !v.mutable) fail(`cannot modify a part of \`${root.name}\`: it is a constant`, e.pos, `declare it with \`let ${root.name}\``);
    if (root === e && v?.mode === "mut") return `&mut *${v.rustName}`;
  }
  if (e.kind === "ThisExpr") return "&mut *self";
  if (e.kind === "MemberExpr" && ctx.types.get(inferType(e.object, ctx).name)?.fields.get(e.property)?.boxedLink) return lostAlias(e.property, e.pos);
  const code = emitExpr(e, ctx);
  return e.kind === "CastExpr" || lendsForWriting(e, ctx) ? code : "&mut " + code;
}

/** `let x = &mut xs[0];`, with the variable to declare. */
export function aliasLet(s: LetDecl, ctx: Ctx): { code: string; info: { mode?: "mut"; boxRef?: boolean } } | undefined {
  if (!s.init || !aliases.has(s)) return undefined;
  const t = inferType(s.init, ctx);
  if (s.type && renderType(resolveType(s.type, ctx.types)) !== renderType(t)) return lostAlias(s.name, s.pos);
  // `Option<&mut Item>` is a value: its tests and its narrowing are those of an optional variable.
  const optional = chosenPlace(s.init, ctx);
  return { code: borrowed(s.init, ctx), info: optional ? {} : { mode: "mut", ...(isBoxed(t) && { boxRef: true }) } };
}

/** `const f = xs.find(...); if (!f) return; f.n = 1;` → `let Some(f) = ... else { return; };`. */
export function aliasElse(s: LetDecl, ctx: Ctx): { code: string; info: { mode: "mut"; boxRef?: boolean } } | undefined {
  const alias = aliasLet(s, ctx);
  if (!alias) return undefined;
  if (ctx.reassigned.has(s)) return lostAlias(s.name, s.pos);
  const t = inferType(s.init!, ctx).args[0]!;
  return { code: alias.info.mode ? `(${alias.code}).as_mut()` : alias.code, info: { mode: "mut", ...(isBoxed(t) && { boxRef: true }) } };
}

export function emitAliasLet(s: LetDecl, reassigned: boolean, ctx: Ctx): string | undefined {
  const alias = aliasLet(s, ctx);
  if (!alias) return undefined;
  const name = rustName(s.name);
  const ty = inferType(s.init!, ctx);
  ctx.declare(s.name, { rustName: name, ty, mutable: true, decl: s, ...alias.info });
  return `${/[A-Z]/.test(name) ? "#[allow(non_snake_case)]\n" : ""}let ${reassigned || !alias.info.mode ? "mut " : ""}${name} = ${alias.code};`;
}

/** `x = xs[1];`: x now borrows another element. */
export function emitAliasAssign(e: AssignExpr, ctx: Ctx): string | undefined {
  if (!assignments.has(e) || e.target.kind !== "Identifier") return undefined;
  return `${ctx.lookup(e.target.name)!.rustName} = ${borrowed(e.value, ctx)}`;
}

/**
 * `let names = groups[k]; names.push(x); groups[k] = names;`: the copy is put back, so the value ends up
 * the same as in JavaScript.
 */
export function storedBack(s: LetDecl, ctx: Ctx): boolean {
  const roots = new Set<string>();
  const read = (e: Expr): void => {
    if (e.kind === "Identifier") roots.add(e.name);
    else if (e.kind === "ThisExpr") roots.add("this");
    else if (e.kind === "MemberExpr" || e.kind === "IndexExpr") read(e.object);
    else if (e.kind === "CastExpr") read(e.value);
    else if (e.kind === "BinaryExpr") read(e.left);
    else if (e.kind === "CallExpr" && e.callee.kind === "MemberExpr") read(e.callee.object);
  };
  if (s.init) read(s.init);
  const belongs = (e: Expr): boolean => e.kind === "Identifier" ? roots.has(e.name) : e.kind === "ThisExpr" ? roots.has("this")
    : (e.kind === "MemberExpr" || e.kind === "IndexExpr") && belongs(e.object);
  const given = (e: Expr | undefined): boolean => e?.kind === "Identifier" && e.name === s.name;
  let found = false;
  forEachExpr(ctx.following.get(s) ?? [], e => {
    if (e.kind === "AssignExpr" && e.op === "=" && e.target.kind !== "Identifier" && given(e.value) && belongs(e.target)) found = true;
    if (e.kind === "CallExpr" && e.callee.kind === "MemberExpr" && e.callee.property === "set" && given(e.args[1]) && belongs(e.callee.object)) found = true;
  });
  return found;
}

/** The values that one `println!` or `format!` takes. */
export const printedParts = (e: Expr): Expr[] =>
  e.kind === "TemplateExpr" ? e.spans.flatMap(span => printedParts(span.expr))
    : e.kind === "BinaryExpr" && e.op === "+" ? [e, ...printedParts(e.left), ...printedParts(e.right)] : [e];

/** Can the result be a reference to a part of an argument? borrows.ts decides it after this analysis. */
export function lendsResult(e: CallExpr, ctx: Ctx): boolean {
  if (e.callee.kind !== "Identifier" || !ctx.fns.has(e.callee.name)) return lendsForWriting(e, ctx);
  const fn = ctx.localFunctions.get(e.callee.name);
  if (!fn) return true;
  const made = new Set<Expr["kind"]>(["TemplateExpr", "BinaryExpr", "Literal", "NewExpr", "ArrayExpr"]);
  const lends = (s: Stmt | undefined): boolean => {
    if (!s) return false;
    if (s.kind === "ReturnStmt") return !!s.value && !made.has(s.value.kind);
    return Object.values(s).flat().some(x => !!x && typeof x === "object" && "kind" in x && lends(x as Stmt));
  };
  return lends(fn.body);
}
