// Array spread: `[id, ...cols]`, `[...a, ...b]`, `a.concat(b)`, `list.push(...more)`, `list.push(a, b)`
// and rest parameters (`function sum(...xs: int[])`).
//
//   [...a, ...b]   (a and b still used)  →  [a.as_slice(), b.as_slice()].concat()
//   [id, ...cols]                        →  { let mut items = vec![id]; items.extend(cols); items }
//   list.push(...more)                   →  list.extend_from_slice(&more)
//   sum(1, 2, 3)                         →  sum(&vec![1, 2, 3])
//
// A Vec that the code no longer uses is moved (`extend(cols)`); one used again is copied
// (`extend_from_slice(&cols)`). Sets, Map keys and the other iterables go through Array.from.
import type { CallExpr, Expr, MemberExpr, SpreadExpr } from "../ast.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { ATOM, checkFieldValue, emitExpr, emitOwned, inferType, spreadCopy, wrap } from "./expr.js";
import { applyComments } from "./comments.js";
import { containsTrait, isKnown, renderType, ty, UNKNOWN, type Ty } from "./types.js";
import { requireBound } from "./generics.js";

type ArrayLiteral = Extract<Expr, { kind: "ArrayExpr" }>;
type Item = ArrayLiteral["items"][number];

const isSpread = (e: Expr): e is SpreadExpr => e.kind === "SpreadExpr";

export function hasSpread(e: ArrayLiteral): boolean {
  return e.items.some(item => isSpread(item.value));
}

export function spreadError(e: SpreadExpr): never {
  return fail("a spread is only supported in an array literal, in push and for a rest parameter", e.pos,
    "[...items, last], list.push(...items), or a function with ...items: T[]");
}

/** `Array.from(value)`: the elements of a Set, of Map keys or values, as an array. */
function arrayFrom(value: Expr): CallExpr {
  return { kind: "CallExpr", callee: { kind: "MemberExpr", object: { kind: "Identifier", name: "Array", pos: value.pos }, property: "from", pos: value.pos },
    args: [value], pos: value.pos };
}

/** The array that a spread copies, and its element type. */
function source(value: Expr, ctx: Ctx): { array: Expr; vec: boolean; item: Ty } {
  const t = inferType(value, ctx);
  if (t.name === "Vec") return { array: value, vec: true, item: t.args[0] ?? UNKNOWN };
  if (t.name === "Option") fail("a spread value cannot be undefined", value.pos, "test it first: if (x !== undefined) { ... }");
  const from = arrayFrom(value);
  const copied = inferType(from, ctx);
  if (copied.name !== "Vec" || !isKnown(copied.args[0] ?? UNKNOWN))
    fail("a spread needs an array or an iterable (Set, Map keys and values)", value.pos, isKnown(t) ? `found ${renderType(t)}` : undefined);
  return { array: from, vec: false, item: copied.args[0]! };
}

/** `Vec<T>` of an array literal with spreads, from its first element. */
export function arraySpreadType(e: ArrayLiteral, ctx: Ctx): Ty {
  const first = e.items[0]?.value;
  if (!first) return ty("Vec", UNKNOWN);
  return ty("Vec", isSpread(first) ? source(first.value, ctx).item : inferType(first, ctx));
}

/** A copy of a Vec (`a.clone()`), or the Vec itself at its last use. */
function owned(array: Expr, ctx: Ctx, vecTy: Ty): { code: string; copied: boolean } {
  const code = spreadCopy(array, ctx, () => emitOwned(array, ctx, vecTy));
  return { code, copied: code.endsWith(".clone()") || code.endsWith(".to_vec()") };
}

/** `&list`, or `list` when it is a parameter that is already a reference. */
function borrowed(array: Expr, ctx: Ctx): string {
  const v = array.kind === "Identifier" ? ctx.lookup(array.name) : undefined;
  return v && (v.mode === "ref" || v.mode === "mut") ? v.rustName : "&" + wrap(array, ctx, ATOM);
}

/** Appends the parts to `target`, one statement each: values in groups, spreads moved or copied. */
function appendParts(target: string, parts: Item[], item: Ty, ctx: Ctx): string[] {
  const lines: string[] = [];
  const vecTy = ty("Vec", item);
  let values: Expr[] = [];
  const flush = () => {
    if (!values.length) return;
    if (values.length === 1) lines.push(`${target}.push(${emitOwned(values[0]!, ctx, item)});`);
    else if (values.length) lines.push(`${target}.extend([${values.map(v => emitOwned(v, ctx, item)).join(", ")}]);`);
    values = [];
  };
  for (const part of parts) {
    const value = part.value;
    // A commented element keeps its own statement, between its comments.
    if (part.comments) { flush(); applyComments(lines, part.comments); }
    if (!isSpread(value)) {
      checkFieldValue(value, item, "this array element", ctx);
      values.push(value);
      if (part.after) { flush(); applyComments(lines, part.after); }
      continue;
    }
    flush();
    const from = source(value.value, ctx);
    if (isKnown(from.item) && isKnown(item) && renderType(from.item) !== renderType(item))
      fail(`mismatched types: this array holds ${renderType(item)}, the spread gives ${renderType(from.item)}`, value.pos);
    if (from.vec) {
      const { code, copied } = owned(from.array, ctx, vecTy);
      lines.push(copied ? `${target}.extend_from_slice(${borrowed(from.array, ctx)});` : `${target}.extend(${code});`);
    } else lines.push(`${target}.extend(${emitOwned(from.array, ctx, vecTy).replace(/\.collect::<Vec<_>>\(\)$/, "")});`);
    applyComments(lines, part.after);
  }
  flush();
  return lines;
}

/** An array literal with spreads, where `expected` may give its element type. */
export function emitArraySpread(e: ArrayLiteral, ctx: Ctx, expected?: Ty): string {
  const vecTy = expected?.name === "Vec" && isKnown(expected.args[0] ?? UNKNOWN) ? { ...expected, size: undefined } : arraySpreadType(e, ctx);
  const item = vecTy.args[0] ?? UNKNOWN;
  if (!isKnown(item)) fail("the array needs an element type", e.pos, "give the type: const items: int[] = [...a, ...b];");
  // Arrays that stay in use, copied together: one allocation.
  const sources = e.items.map(part => isSpread(part.value) ? source(part.value.value, ctx) : undefined);
  const commented = !!e.endComments || e.items.some(p => p.comments || p.after);
  if (e.items.length > 1 && sources.every(s => s?.vec && owned(s.array, ctx, vecTy).copied) && !commented) {
    for (const s of sources) if (renderType(s!.item) !== renderType(item))
      fail(`mismatched types: this array holds ${renderType(item)}, the spread gives ${renderType(s!.item)}`, s!.array.pos);
    return `[${sources.map(s => `${wrap(s!.array, ctx, ATOM)}.as_slice()`).join(", ")}].concat()`;
  }
  const items = ctx.freshName("items");
  const [first, ...rest] = e.items;
  let start: string;
  let parts = rest;
  const lines: string[] = [];
  if (isSpread(first!.value)) {
    applyComments(lines, first!.comments);
    const from = sources[0]!;
    if (renderType(from.item) !== renderType(item))
      fail(`mismatched types: this array holds ${renderType(item)}, the spread gives ${renderType(from.item)}`, first!.value.pos);
    start = from.vec ? owned(from.array, ctx, vecTy).code : emitOwned(from.array, ctx, vecTy);
    lines.push(`let mut ${items} = ${start};`);
    applyComments(lines, first!.after);
  } else {
    // The values before the first spread start the array, with their comments (vec![ ... ]).
    let i = 0;
    while (i < e.items.length && !isSpread(e.items[i]!.value)) i++;
    const lead = e.items.slice(0, i);
    for (const v of lead) checkFieldValue(v.value, item, "this array element", ctx);
    lines.push(`let mut ${items} = ${emitExpr({ kind: "ArrayExpr", items: lead, pos: e.pos }, ctx, vecTy)};`);
    parts = e.items.slice(i);
  }
  lines.push(...appendParts(items, parts, item, ctx));
  applyComments(lines, e.endComments);
  lines.push(items);
  return "{\n" + lines.map(l => "    " + l.split("\n").join("\n    ")).join("\n") + "\n}";
}

/** `a.concat(b, [x], y)`: the same array as `[...a, ...b, x, y]`. */
export function emitConcat(e: CallExpr, c: MemberExpr, vecTy: Ty, ctx: Ctx): string {
  const items: Item[] = [{ value: { kind: "SpreadExpr", value: c.object, pos: c.object.pos } }];
  for (const arg of e.args) {
    if (arg.kind === "ArrayExpr") items.push(...arg.items);
    else if (isSpread(arg)) spreadError(arg);
    else items.push({ value: inferType(arg, ctx).name === "Vec" ? { kind: "SpreadExpr", value: arg, pos: arg.pos } : arg });
  }
  return emitArraySpread({ kind: "ArrayExpr", items, pos: e.pos }, ctx, vecTy);
}

/** `list.push(x)`, `list.push(a, b)`, `list.push(...more)`. */
export function emitPush(e: CallExpr, recv: string, vecTy: Ty, ctx: Ctx): string {
  const item = vecTy.args[0] ?? UNKNOWN;
  const [only] = e.args;
  if (!only) fail("push expects a value", e.pos);
  // const n = list.push(x): the new length.
  if (ctx.discarded !== e) return `{ ${appendParts(recv, e.args.map(value => ({ value })), item, ctx).join(" ")} ${recv}.len() as i32 }`;
  if (e.args.length === 1 && !isSpread(only)) return recv + ".push(" + emitOwned(only, ctx, item) + ")";
  const lines = appendParts(recv, e.args.map(value => ({ value })), item, ctx);
  // The statement adds its own semicolon.
  return lines.join("\n").replace(/;$/, "");
}

/** `const [first, ...rest] = list`: the elements after the first ones, none when the list is shorter. */
export function emitRestSlice(e: CallExpr, recv: string, item: Ty, ctx: Ctx): string {
  if (containsTrait(item)) fail("a rest element cannot copy trait objects", e.pos);
  requireBound(item, "Clone", ctx);
  const start = e.args[0]!;
  const n = start.kind === "Literal" ? start.raw : "0";
  return `${recv}.get(${n}..).unwrap_or_default().to_vec()`;
}

/** The arguments of a call, the remaining ones gathered in an array for a rest parameter. */
export function restArgs(args: Expr[], sig: FnSig, ctx: Ctx): Expr[] {
  const at = sig.params.findIndex(p => p.rest);
  if (at < 0) {
    const spread = args.find(isSpread);
    if (spread) spreadError(spread);
    return args;
  }
  const remaining = args.slice(at);
  const [only] = remaining;
  if (args.slice(0, at).some(isSpread)) spreadError(args.find(isSpread)! as SpreadExpr);
  // sum(...values): the array itself.
  if (remaining.length === 1 && only && isSpread(only) && inferType(only.value, ctx).name === "Vec") return [...args.slice(0, at), only.value];
  const pos = remaining[0]?.pos ?? 0;
  return [...args.slice(0, at), { kind: "ArrayExpr", items: remaining.map(value => ({ value })), pos }];
}
