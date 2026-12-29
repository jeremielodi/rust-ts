// The array and string methods of JavaScript that search, read or change in place.
//
//   xs.indexOf(v)            →  xs.iter().position(|value| *value == v).map_or(-1, |i| i as i32)
//   xs.at(-1)                →  xs.last().copied()
//   xs.shift()               →  if xs.is_empty() { None } else { Some(xs.remove(0)) }
//   xs.splice(i, 1)          →  xs.drain(from..to).collect::<Vec<_>>(), with the bounds of JavaScript
//   xs.length = 0            →  xs.clear()
//   new Array<int>(n).fill(0)  →  vec![0; n]
//
// A method that rust-ts does not know is refused here, instead of failing in rustc.
import type { AssignExpr, CallExpr, Expr, MemberExpr, NewExpr } from "../ast.js";
import { blockCalls } from "./argumentOrder.js";
import { hasSpread } from "./arraySpread.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { ATOM, emitExpr, emitOwned, inferType, rustStringLiteral, UNARY, wrap } from "./expr.js";
import { requireBound } from "./generics.js";
import { containsTrait, I32, isCopy, isDisplay, isInt, isKnown, isNumeric, isString, renderType, resolveType, STRING, ty, UNIT, type Ty } from "./types.js";
import { COPIES, emitCopy, emitCopyWithin, emitFillRange } from "./arrayCopies.js";
import { emitTextSearch } from "./textSearch.js";
import { emitTextMethod } from "./textMethods.js";
import { varOf } from "./unions.js";

const ARRAY = new Set(["indexOf", "lastIndexOf", "at", "shift", "unshift", "splice", "reverse", "toReversed", "fill", "copyWithin"]);
const TEXT = new Set(["indexOf", "lastIndexOf", "at"]);
const UNKNOWN_ARRAY = new Set(["entries", "keys", "toString", "toLocaleString"]);
const UNKNOWN_TEXT = new Set(["localeCompare", "normalize", "substr", "search"]);

const isPlace = (e: Expr): boolean => ["Identifier", "ThisExpr", "MemberExpr", "IndexExpr"].includes(e.kind);

/** `new Array<int>(n).fill(0)`: the new expression. */
function filled(e: CallExpr): NewExpr | undefined {
  const c = e.callee;
  return c.kind === "MemberExpr" && c.property === "fill" && c.object.kind === "NewExpr" && c.object.className === "Array" ? c.object : undefined;
}

export function filledType(e: CallExpr, ctx: Ctx): Ty | undefined {
  const made = filled(e);
  if (!made || ctx.types.has("Array")) return undefined;
  return ty("Vec", made.typeArgs?.[0] ? resolveType(made.typeArgs[0], ctx.types) : e.args[0] ? inferType(e.args[0], ctx) : ty("?"));
}

export function emitFilledArray(e: CallExpr, ctx: Ctx, expected?: Ty): string | undefined {
  const made = filled(e);
  const t = filledType(e, ctx);
  if (!made || !t) return undefined;
  const [count] = made.args;
  if (e.args.length !== 1 || made.args.length !== 1 || !isInt(inferType(count!, ctx)))
    return fail("a filled array takes a length and a value", e.pos, "new Array<int>(10).fill(0)");
  const item = !made.typeArgs?.length && expected?.name === "Vec" && isKnown(expected.args[0]!) ? expected.args[0]! : t.args[0]!;
  if (containsTrait(item)) fail("an array of interface values cannot be filled with one value", e.pos);
  const size = count!.kind === "Literal" ? count!.raw : `<usize as std::convert::TryFrom<_>>::try_from(${emitExpr(count!, ctx)}).expect("Invalid array length")`;
  requireBound(item, "Clone", ctx);
  const value = emitOwned(e.args[0]!, ctx, item);
  // The type that a literal does not show: vec![0u8; n].
  const typed = /^\d+$/.test(value) && item.name !== "i32" ? value + renderType(item) : value;
  return `vec![${typed}; ${size}]`;
}

export function arrayMethodSig(c: MemberExpr, t: Ty): FnSig | undefined {
  const sig = (ret: Ty): FnSig => ({ params: [], ret });
  if (isString(t) && TEXT.has(c.property)) return sig(c.property === "at" ? ty("Option", STRING) : I32);
  if (t.name !== "Vec") return undefined;
  if (c.property === "pop") return sig(ty("Option", t.args[0]!));
  if (!ARRAY.has(c.property)) return undefined;
  switch (c.property) {
    case "indexOf": case "lastIndexOf": case "unshift": return sig(I32);
    case "at": case "shift": return sig(ty("Option", t.args[0]!));
    default: return sig({ ...t, size: undefined });
  }
}

/** The arguments that the call moves into the array. */
export const movesArguments = (property: string): boolean => ["push", "unshift", "splice", "fill", "with", "toSpliced"].includes(property);

function integer(e: Expr, what: string, ctx: Ctx): string {
  if (!isInt(inferType(e, ctx))) fail(what + " must be an integer", e.pos);
  return wrap(e, ctx, UNARY);
}

/** The value of an integer literal, negative or not. */
function constant(e: Expr): number | undefined {
  if (e.kind === "UnaryExpr" && e.op === "-") { const n = constant(e.operand); return n === undefined ? undefined : -n; }
  return e.kind === "Literal" && e.litKind === "number" && /^\d+$/.test(e.raw) ? Number(e.raw) : undefined;
}

function search(e: CallExpr, c: MemberExpr, recv: string, item: Ty, ctx: Ctx): string {
  const [value, from] = e.args;
  const last = c.property === "lastIndexOf";
  if (!value || e.args.length > 2) return fail(`${c.property} takes a value`, e.pos);
  const t = inferType(value, ctx);
  if (renderType(t) !== renderType(item) && !(value.kind === "Literal" && isInt(t) && isNumeric(item)))
    fail("value incompatible with the array elements", value.pos);
  if (!isDisplay(item) && !ctx.types.get(item.name)?.standard?.equality)
    fail(`${c.property} requires primitive elements or a class with equality`, c.pos, "use findIndex(x => ...)");
  const name = ctx.freshName("value");
  const lets: string[] = [];
  let test: string;
  const simple = value.kind === "Literal" || value.kind === "Identifier" || constant(value) !== undefined;
  if (isString(item) && value.kind === "Literal") test = `${name} == ${rustStringLiteral(String(value.value))}`;
  else if (isString(item) && value.kind === "Identifier" && varOf(value, ctx)?.mode === "ref") test = `${name} == ${emitExpr(value, ctx)}`;
  else if (!isCopy(item) && value.kind === "Identifier" && !varOf(value, ctx)?.mode) test = `*${name} == ${emitExpr(value, ctx)}`;
  else if (isCopy(item) && simple) test = `*${name} == ${emitOwned(value, ctx, item)}`;
  else {
    const key = ctx.freshName("key");
    lets.push(`let ${key} = &${wrap(value, ctx, UNARY, item)};`);
    test = `${name} == ${key}`;
  }
  if (from && last) {
    lets.push(`let (values, start) = (&${recv}, ${integer(from, "the start index", ctx)} as i64);`,
      "let end = if start < 0 { (values.len() as i64 + start + 1).max(0) as usize } else { values.len().min(start as usize + 1) };");
    return block([...lets, `values[..end].iter().rposition(|${name}| ${test}).map_or(-1, |i| i as i32)`]);
  }
  if (from) {
    lets.push(`let (values, start) = (&${recv}, ${integer(from, "the start index", ctx)} as i64);`,
      "let from = if start < 0 { values.len().saturating_sub(start.unsigned_abs() as usize) } else { start as usize };");
    return block([...lets, `values.iter().skip(from).position(|${name}| ${test}).map_or(-1, |i| (i + from) as i32)`]);
  }
  return block([...lets, `${recv}.iter().${last ? "rposition" : "position"}(|${name}| ${test}).map_or(-1, |i| i as i32)`]);
}

const block = (lines: string[]): string => (lines.length === 1 ? lines[0]! : `{\n${lines.map(l => "    " + l).join("\n")}\n}`);

function at(e: CallExpr, recv: string, item: Ty, ctx: Ctx): string {
  const [index] = e.args;
  if (!index || e.args.length !== 1) return fail("at takes an index", e.pos);
  if (containsTrait(item)) fail("cannot copy a trait object out of an array", e.pos);
  requireBound(item, "Clone", ctx);
  const copy = isCopy(item) ? ".copied()" : ".cloned()";
  const n = constant(index);
  if (n === 0) return `${recv}.first()${copy}`;
  if (n === -1) return `${recv}.last()${copy}`;
  if (n !== undefined) return n > 0 ? `${recv}.get(${n})${copy}` : `${recv}.iter().nth_back(${-n - 1})${copy}`;
  return `{
    let (values, index) = (&${recv}, ${integer(index, "the index", ctx)} as i64);
    let index = if index < 0 { index + values.len() as i64 } else { index };
    <usize as std::convert::TryFrom<_>>::try_from(index).ok().and_then(|i| values.get(i))${copy}
}`;
}

function splice(e: CallExpr, recv: string, item: Ty, ctx: Ctx): string {
  const [start, count, ...items] = e.args;
  if (!start) return fail("splice takes a start index", e.pos);
  const spread = e.args.find(a => a.kind === "SpreadExpr");
  if (spread) fail("a spread in splice is not supported yet", spread.pos, "xs = [...xs.slice(0, i), ...more, ...xs.slice(i)]");
  const lines = [`let (start, count) = (${integer(start, "the start index", ctx)} as i64, ${count ? integer(count, "the number of elements", ctx) + " as i64" : "i64::MAX"});`];
  if (items.length) lines.push(`let items = [${items.map(i => emitOwned(i, ctx, item)).join(", ")}];`);
  lines.push(`let len = ${recv}.len();`,
    "let from = if start < 0 { len.saturating_sub(start.unsigned_abs() as usize) } else { len.min(start as usize) };",
    "let to = from + (len - from).min(count.max(0) as usize);");
  const change = items.length ? `${recv}.splice(from..to, items)` : `${recv}.drain(from..to)`;
  lines.push(ctx.discarded === e ? `drop(${change});` : `${change}.collect::<Vec<_>>()`);
  return block(lines);
}

/** A method of an array or of a string, or undefined when another module handles it. */
export function emitArrayMember(e: CallExpr, c: MemberExpr, recv: string, t: Ty, ctx: Ctx): string | undefined {
  const code = member(e, c, recv, t, ctx);
  // `{ ... } == -1` does not parse at the start of a statement: parentheses are needed.
  if (code !== undefined && /^(\{|if )/.test(code)) blockCalls.add(e);
  return code;
}

function member(e: CallExpr, c: MemberExpr, recv: string, t: Ty, ctx: Ctx): string | undefined {
  if (isString(t)) return textMethod(e, c, recv, ctx);
  if (t.name !== "Vec") return undefined;
  if (UNKNOWN_ARRAY.has(c.property)) fail(`the array method ${c.property} is not supported yet`, c.pos);
  if (COPIES.has(c.property)) return emitCopy(e, c, recv, t.args[0]!, ctx);
  if (!ARRAY.has(c.property)) return undefined;
  const item = t.args[0]!;
  if (!isKnown(item)) fail("the array needs an element type", c.pos);
  const discarded = ctx.discarded === e;
  switch (c.property) {
    case "indexOf": case "lastIndexOf": return search(e, c, recv, item, ctx);
    case "at": return at(e, recv, item, ctx);
    case "splice": return splice(e, recv, item, ctx);
    case "shift":
      if (e.args.length) fail("shift takes no argument", e.pos);
      return onPlace(recv, r => discarded ? `if !${r}.is_empty() { ${r}.remove(0); }` : `if ${r}.is_empty() { None } else { Some(${r}.remove(0)) }`);
    case "unshift": {
      if (!discarded) fail("the length that unshift returns is not supported", e.pos, "call unshift in a statement, then read list.length");
      const spread = e.args.length === 1 && e.args[0]!.kind === "SpreadExpr" ? e.args[0]! : undefined;
      if (!e.args.length || (!spread && hasSpread({ kind: "ArrayExpr", items: e.args.map(value => ({ value })), pos: e.pos })) || spread)
        fail("unshift takes one or more values", e.pos, "for a whole array: xs = [...more, ...xs]");
      const values = e.args.map(a => emitOwned(a, ctx, item));
      return values.length === 1 ? `${recv}.insert(0, ${values[0]})` : `drop(${recv}.splice(0..0, [${values.join(", ")}]))`;
    }
    case "copyWithin":
      if (!discarded) fail("copyWithin modifies the array: its result is the same array", e.pos, "call it in a statement, then read the array");
      return emitCopyWithin(e, recv, item, ctx);
    case "toReversed":
      if (containsTrait(item)) fail("cannot copy a trait object out of an array", c.pos);
      requireBound(item, "Clone", ctx);
      return `${recv}.iter().rev()${isCopy(item) ? ".copied()" : ".cloned()"}.collect::<Vec<_>>()`;
    default: {
      // reverse and fill change the array, and return it.
      if (c.property === "fill") requireBound(item, "Clone", ctx);
      if (c.property === "fill" && e.args.length !== 1) {
        if (!discarded) fail("fill with bounds modifies the array: its result is the same array", e.pos, "call it in a statement, then read the array");
        return emitFillRange(e, recv, item, ctx);
      }
      const change = c.property === "fill" ? `fill(${emitOwned(e.args[0]!, ctx, item)})` : "reverse()";
      if (discarded) return `${recv}.${change}`;
      if (isPlace(c.object)) fail(`${c.property} modifies the array: its result is the same array`, e.pos, `[...xs].${c.property}(...) gives a new one`);
      const items = ctx.freshName("items");
      return block([`let mut ${items} = ${emitOwned(c.object, ctx)};`, `${items}.${change};`, items]);
    }
  }
}

/** A receiver that is read twice: computed once, unless it is a plain variable or field. */
function onPlace(recv: string, code: (recv: string) => string): string {
  if (/^[\w.#]+$/.test(recv)) return code(recv);
  return block([`let values = &mut ${recv};`, code("values")]);
}

function textMethod(e: CallExpr, c: MemberExpr, recv: string, ctx: Ctx): string | undefined {
  if (UNKNOWN_TEXT.has(c.property)) fail(`the string method ${c.property} is not supported yet`, c.pos, c.property.startsWith("subst") ? "use slice" : undefined);
  if (!TEXT.has(c.property)) return emitTextMethod(e, c, recv, ctx);
  const found = emitTextSearch(e, c, ctx);
  if (found) return found;
  const [arg] = e.args;
  if (c.property === "at") {
    if (!arg || e.args.length !== 1) return fail("at takes an index", e.pos);
    return `{
    let (text, index) = (&${recv}, ${integer(arg, "the index", ctx)} as i64);
    let index = if index < 0 { index + text.encode_utf16().count() as i64 } else { index };
    <usize as std::convert::TryFrom<_>>::try_from(index).ok().and_then(|i| text.encode_utf16().nth(i)).map(|unit| String::from_utf16_lossy(&[unit]))
}`;
  }
  if (!arg || !isString(inferType(arg, ctx))) return fail(`${c.property} expects a string`, e.pos);
  if (e.args.length > 2) fail(`${c.property} takes a text and a position`, e.pos);
  const needle = arg.kind === "Literal" ? rustStringLiteral(String(arg.value))
    : arg.kind === "Identifier" && varOf(arg, ctx)?.mode === "ref" ? emitExpr(arg, ctx) : `${wrap(arg, ctx, ATOM)}.as_str()`;
  // The index counts UTF-16 units, as JavaScript does.
  return block([`let text = &${recv};`, `text.${c.property === "indexOf" ? "find" : "rfind"}(${needle}).map_or(-1, |i| text[..i].encode_utf16().count() as i32)`]);
}

/** `xs.length = n`: a shorter array. */
export function emitLength(e: AssignExpr, ctx: Ctx): string | undefined {
  const t = e.target;
  if (t.kind !== "MemberExpr" || t.property !== "length") return undefined;
  const list = inferType(t.object, ctx);
  if (list.name !== "Vec") return isString(list) ? fail("the length of a string cannot be changed", e.pos, "s = s.slice(0, n)") : undefined;
  if (list.typedBytes) fail("Uint8Array has a fixed length", e.pos);
  if (list.size) fail("the length of a FixedArray cannot be changed", e.pos, "use a T[]");
  if (varOf(t.object, ctx)?.sliceView) fail("a subarray has a fixed length", e.pos);
  const recv = wrap(t.object, ctx, ATOM);
  if (e.op === "=" && constant(e.value) === 0) return recv + ".clear()";
  const value = integer(e.value, "the length of an array", ctx);
  if (!["=", "-="].includes(e.op)) fail("an array can only become shorter", e.pos, "add elements with push");
  // JavaScript would add holes to a longer array: rust-ts stops the program.
  return block([
    `let length = ${e.op === "=" ? `${value} as i64` : `${recv}.len() as i64 - ${value} as i64`};`,
    `assert!((0..=${recv}.len() as i64).contains(&length), "the length of an array can only be reduced");`,
    `${recv}.truncate(length as usize);`,
  ]);
}
