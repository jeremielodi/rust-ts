// P8-5f: arrays of a fixed size, on the stack, and sizes as type parameters.
//
//   const row: FixedArray<int, 4> = [1, 2, 3, 4];               →  let row: [i32; 4] = [1, 2, 3, 4];
//   function sum<N extends number>(xs: FixedArray<int, N>): int  →  fn sum<const N: usize>(xs: &[i32; N]) -> i32
//   class Matrix<R extends number, C extends number> { ... }     →  struct Matrix<const R: usize, const C: usize>
//
// A FixedArray is read as any array. Its length cannot change, and it is copied into a T[] where
// one is needed. `new Array<int>(64).fill(0) as FixedArray<int, 64>` → `[0; 64]`.
import type { Expr, TypeNode, TypeParam } from "../ast.js";
import { CompileError } from "../diagnostics.js";
import { fail, type Ctx } from "./context.js";
import { hasSpread } from "./arraySpread.js";
import { emitExpr, emitOwned, inferType } from "./expr.js";
import { isCopy, isKnown, renderType, resolveType, ty, type Ty } from "./types.js";

const HINT = "FixedArray<int, 4>, or FixedArray<int, N> with <N extends number>";
type Types = Parameters<typeof resolveType>[1];
const constant = (name: string, types: Types) => (types.get(name) as { parameter?: TypeParam } | undefined)?.parameter?.const;

/** A size: `4`, or a parameter `N extends number`. */
export function resolveSize(node: TypeNode, types: Types): Ty {
  if (node.kind === "TypeRef" && !node.args.length && (/^\d+$/.test(node.name) || constant(node.name, types))) return ty(node.name);
  throw new CompileError("a size is a whole number or a parameter N extends number", node.pos, HINT);
}

/** `FixedArray<T, N>`; a number or a size anywhere else is refused. */
export function resolveFixed(node: TypeNode & { kind: "TypeRef" }, types: Types): Ty | undefined {
  if (/^\d+$/.test(node.name))
    throw new CompileError("only string literal types are supported, as the tag of a union member", node.pos, 'e.g. kind: "circle", or a size: ' + HINT);
  if (constant(node.name, types)) throw new CompileError(`${node.name} is a size, not the type of a value`, node.pos, "use int for a number");
  if (node.name !== "FixedArray" || types.has("FixedArray")) return undefined;
  if (node.args.length !== 2) throw new CompileError("FixedArray takes the type of its elements and a size", node.pos, HINT);
  return { ...ty("Vec", resolveType(node.args[0]!, types)), size: resolveSize(node.args[1]!, types) };
}

/** `[1, 2, 3, 4]` where a FixedArray is expected: the number of elements is checked. */
export function checkSize(count: number, expected: Ty, pos: number): void {
  const size = expected.size!.name;
  if (!/^\d+$/.test(size)) fail(`an array literal of ${count} element(s) cannot have the size ${size}, which each call chooses`, pos, "take the array as a parameter");
  if (Number(size) !== count) fail(`this array has ${size} element(s), ${count} given`, pos, `type: ${renderType(expected)}`);
}

/** A T[] is not a FixedArray: its length is only known at run time. */
export function checkFixed(e: Expr, expected: Ty, ctx: Ctx): void {
  if (!expected.size || (e.kind === "ArrayExpr" && !hasSpread(e)) || e.kind === "CastExpr") return;
  const actual = inferType(e, ctx);
  if (isKnown(actual) && actual.name === "Vec" && renderType(actual) !== renderType(expected))
    fail(`expected ${renderType(expected)}, found ${renderType(actual)}`, e.pos, actual.size ? undefined : "declare the array as a " + HINT);
}

/** A FixedArray where a T[] is needed. */
export const widens = (actual: Ty, expected: Ty | undefined) =>
  !!actual.size && expected?.name === "Vec" && !expected.size && (!isKnown(expected.args[0]!) || renderType(actual.args[0]!) === renderType(expected.args[0]!));

const RESIZE = new Set(["push", "pop", "shift", "unshift", "splice", "clear"]);

export function refuseResize(method: string, t: Ty, pos: number): void {
  if (t.size && RESIZE.has(method)) fail(`${method} changes the length of a FixedArray`, pos, "use a T[]");
}

/** `new Array<int>(64).fill(0) as FixedArray<int, 64>` → `[0; 64]`. */
export function emitFilled(e: Expr & { kind: "CastExpr" }, to: Ty, ctx: Ctx): string | undefined {
  if (!to.size) return undefined;
  const fill = e.value;
  const made = fill.kind === "CallExpr" && fill.callee.kind === "MemberExpr" && fill.callee.property === "fill" ? fill.callee.object : undefined;
  const [value] = fill.kind === "CallExpr" ? fill.args : [];
  const count = made?.kind === "NewExpr" && made.className === "Array" && made.args.length === 1 ? made.args[0] : undefined;
  // new Array<int>(xs.length) with xs: FixedArray<int, N>: the size N itself.
  const sized = count?.kind === "MemberExpr" && count.property === "length" && inferType(count.object, ctx).size?.name === to.size.name;
  if (!value || fill.kind !== "CallExpr" || fill.args.length !== 1 || !sized && (count?.kind !== "Literal" || count.litKind !== "number"))
    return fail("a FixedArray is made of a literal or of a filled array", e.pos, "new Array<int>(64).fill(0) as FixedArray<int, 64>");
  if (count?.kind === "Literal") checkSize(Number(count.value), to, count.pos);
  const item = to.args[0]!;
  const array = (code: string) => count?.kind === "MemberExpr" && count.object.kind === "Identifier" ? `{ let _ = &${emitExpr(count.object, ctx)}; ${code} }` : code;
  const code = emitOwned(value, ctx, item);
  const typed = /^\d+$/.test(code) && item.name !== "i32" ? code + renderType(item) : code; // [0u8; 64]
  return array(isCopy(item) ? `[${typed}; ${to.size.name}]` : `std::array::from_fn::<_, ${to.size.name}, _>(|_| ${code})`);
}
