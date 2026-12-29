// The array methods that give a new array, and the positions of the methods that search or fill.
//
//   xs.flat()            →  xs.concat()
//   xs.flatMap(f)        →  xs.iter().map(f).flatten().collect::<Vec<_>>()
//   xs.toSorted(f)       →  [...xs].sort(f)
//   xs.toSpliced(i, 1)   →  { let mut items = xs.clone(); items.drain(..); items }
//   xs.with(i, v)        →  { let mut items = xs.clone(); items[i] = v; items }
//   xs.fill(v, 1, 3)     →  the bounds of JavaScript, then xs[from..to].fill(v)
//
// for (const [i, x] of xs.entries())  →  for (i, x) in (0_i32..).zip(xs.iter())
import type { CallExpr, Expr, MemberExpr } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { callbackType, emitExpr, emitOwned, inferType, UNARY, wrap } from "./expr.js";
import { requireBound } from "./generics.js";
import { containsTrait, I32, isCopy, isInt, ty, UNKNOWN, type Ty } from "./types.js";

export const COPIES = new Set(["flat", "flatMap", "toSorted", "toSpliced", "with"]);

const calling = (e: CallExpr, c: MemberExpr, property: string, object: Expr = c.object): CallExpr =>
  ({ ...e, callee: { ...c, property, object } });
/** `Array.from(xs)`: moved when the array is not used again. */
const copyOf = (c: MemberExpr): Expr => ({ kind: "CallExpr", args: [c.object], pos: c.pos,
  callee: { kind: "MemberExpr", object: { kind: "Identifier", name: "Array", pos: c.pos }, property: "from", pos: c.pos } });

export function copyType(e: CallExpr, c: MemberExpr, t: Ty, ctx: Ctx): Ty | undefined {
  if (t.name !== "Vec" || !COPIES.has(c.property)) return undefined;
  if (c.property === "flat") return t.args[0]!.name === "Vec" ? { ...t.args[0]!, size: undefined } : ty("Vec", UNKNOWN);
  if (c.property !== "flatMap") return { ...t, size: undefined };
  const [arrow] = e.args;
  const result = arrow?.kind === "ArrowExpr" ? callbackType(arrow, [t.args[0]!, I32], ctx) : arrow ? inferType(arrow, ctx).args.at(-1) ?? UNKNOWN : UNKNOWN;
  return result.name === "Vec" ? { ...result, size: undefined } : ty("Vec", UNKNOWN);
}

export function emitCopy(e: CallExpr, c: MemberExpr, recv: string, item: Ty, ctx: Ctx): string {
  const [first, second] = e.args;
  if (containsTrait(item)) fail("cannot copy a trait object out of an array", c.pos);
  switch (c.property) {
    case "flat":
      if (first && !(first.kind === "Literal" && first.raw === "1")) fail("flat removes one level of arrays", first.pos, "call it again: xs.flat().flat()");
      if (item.name !== "Vec") fail("flat expects an array of arrays", e.pos, "[[1, 2], [3]].flat()");
      requireBound(item, "Clone", ctx);
      return `${recv}.concat()`;
    case "flatMap": {
      if (!first || e.args.length !== 1) return fail("flatMap takes a function", e.pos, "xs.flatMap(x => [x, x])");
      if (copyType(e, c, ty("Vec", item), ctx)!.args[0]!.name === "_" && callbackResult(first, item, ctx) !== "Vec")
        fail("the function of flatMap must return an array", first.pos, "xs.flatMap(x => [x, x])");
      const mapped = emitExpr(calling(e, c, "map"), ctx);
      const chain = mapped.endsWith(".collect::<Vec<_>>()") ? mapped.slice(0, -".collect::<Vec<_>>()".length) : `(${mapped}).into_iter()`;
      return `${chain}.flatten().collect::<Vec<_>>()`;
    }
    case "toSorted": return emitExpr(calling(e, c, "sort", copyOf(c)), ctx);
    case "toSpliced": {
      requireBound(item, "Clone", ctx);
      const items = ctx.freshName("copied");
      ctx.pushScope();
      ctx.declare(items, { rustName: items, ty: ty("Vec", item), mutable: true });
      const change = calling(e, c, "splice", { kind: "Identifier", name: items, pos: c.pos });
      const before = ctx.discarded;
      ctx.discarded = change;
      const code = emitExpr(change, ctx);
      ctx.discarded = before;
      ctx.popScope();
      return lines([`let mut ${items} = ${recv}.to_vec();`, code + (code.endsWith("}") ? "" : ";"), items]);
    }
    default: {
      if (!first || !second || e.args.length !== 2) return fail("with takes an index and a value", e.pos, "xs.with(0, value)");
      if (!isInt(inferType(first, ctx))) fail("the index must be an integer", first.pos);
      requireBound(item, "Clone", ctx);
      const literal = first.kind === "Literal";
      const index = wrap(first, ctx, UNARY);
      return lines([
        ...(literal ? [] : [`let index = ${index} as i64;`]),
        `let value = ${emitOwned(second, ctx, item)};`,
        `let mut items = ${recv}.to_vec();`,
        ...(literal ? [] : ["let index = if index < 0 { index + items.len() as i64 } else { index };"]),
        literal ? `items[${index}] = value;` : 'items[<usize as std::convert::TryFrom<_>>::try_from(index).expect("Invalid index")] = value;',
        "items",
      ]);
    }
  }
}

function callbackResult(f: Expr, item: Ty, ctx: Ctx): string {
  return f.kind === "ArrowExpr" ? callbackType(f, [item, I32], ctx).name : inferType(f, ctx).args.at(-1)?.name ?? "_";
}

const lines = (code: string[]): string => `{\n${code.join("\n").split("\n").map(l => l && "    " + l).join("\n")}\n}`;

/** fill(value, start, end): the bounds count from the end when they are negative. */
export function emitFillRange(e: CallExpr, recv: string, item: Ty, ctx: Ctx): string {
  const [value, start, end] = e.args;
  if (!value || !start || e.args.length > 3) return fail("fill takes a value, a start and an end", e.pos);
  for (const bound of [start, end]) if (bound && !isInt(inferType(bound, ctx))) fail("the bounds of fill must be integers", bound.pos);
  return lines([
    `let value = ${emitOwned(value, ctx, item)};`,
    `let (start, end) = (${wrap(start, ctx, UNARY)} as i64, ${end ? wrap(end, ctx, UNARY) + " as i64" : "i64::MAX"});`,
    `let len = ${recv}.len();`,
    "let bound = |i: i64| if i < 0 { len.saturating_sub(i.unsigned_abs() as usize) } else { len.min(i as usize) };",
    `let (from, to) = (bound(start), bound(end));`,
    `if from < to {\n    ${recv}[from..to].fill(value);\n}`,
  ]);
}

/** copyWithin(target, start, end): copies a part of the array over another, which may overlap it. */
export function emitCopyWithin(e: CallExpr, recv: string, item: Ty, ctx: Ctx): string {
  const [target, start, end] = e.args;
  if (!target || !start || e.args.length > 3) return fail("copyWithin takes a target, a start and an end", e.pos);
  for (const bound of [target, start, end]) if (bound && !isInt(inferType(bound, ctx))) fail("the bounds of copyWithin must be integers", bound.pos);
  if (containsTrait(item)) fail("cannot copy a trait object out of an array", e.pos);
  requireBound(item, "Clone", ctx);
  const copy = isCopy(item) ? [`    ${recv}.copy_within(from..from + count, to);`]
    : [`    let copied = ${recv}[from..from + count].to_vec();`, `    ${recv}[to..to + count].clone_from_slice(&copied);`];
  return lines([
    `let (target, start, end) = (${wrap(target, ctx, UNARY)} as i64, ${wrap(start, ctx, UNARY)} as i64, ${end ? wrap(end, ctx, UNARY) + " as i64" : "i64::MAX"});`,
    `let len = ${recv}.len();`,
    "let bound = |i: i64| if i < 0 { len.saturating_sub(i.unsigned_abs() as usize) } else { len.min(i as usize) };",
    "let (to, from) = (bound(target), bound(start));",
    "let count = bound(end).saturating_sub(from).min(len - to);",
    `if count > 0 {\n${copy.join("\n")}\n}`,
  ]);
}

/** The loops and copies of xs.keys() and xs.entries(). */
export function indexedIterator(kind: "indices" | "indexed", recv: string, item: Ty): string {
  if (kind === "indices") return `0..${recv}.len() as i32`;
  return `(0_i32..).zip(${recv}.iter()${isCopy(item) ? ".copied()" : ""})`;
}
