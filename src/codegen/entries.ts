// The elements that fill a new Map, Set or Record:
//
//   new Map(users.map(u => [u.id, u]))       → users.iter().map(|u| (u.id, u.clone())).collect::<HashMap<_, _>>()
//   new Set(other), new Map(other)           → a copy, in the order of the other collection
//   Object.fromEntries(entries)              → entries.into_iter().collect::<RustTsRecord<_>>()
import type { CallExpr, Expr } from "../ast.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { ATOM, checkFieldValue, emitExpr, emitOwned, inferType, wrap } from "./expr.js";
import { requireBound } from "./generics.js";
import { iterSource, markIterated } from "./iteration.js";
import { RECORD, STRING, UNKNOWN, isCopy, isInt, isKnown, isString, renderType, ty, type Ty } from "./types.js";

const COLLECTED = /\.collect::<Vec<_>>\(\)$/;
const HINT = "Object.fromEntries(users.map(u => [u.name, u.age]))";

/** The type of the elements of an array, a Map, a Set or their keys(), values() and entries(). */
export function elementOf(source: Expr, ctx: Ctx): Ty {
  return iterSource(source, ctx)?.item ?? UNKNOWN;
}

/** Another collection than an array: its elements are copied, in their order. */
const isIterable = (source: Expr, ctx: Ctx): boolean => {
  const kind = iterSource(source, ctx)?.kind;
  return kind !== undefined && kind !== "vec" && kind !== "stream" && kind !== "channel" && kind !== "iterator";
};

/** Ownership analysis: `new Set(m.keys())` reads the keys in insertion order. A copy of the same kind has the order of its source. */
export function markCopied(e: Expr, ctx: Ctx): void {
  if (e.kind !== "NewExpr" || (e.className !== "Map" && e.className !== "Set") || !e.args[0] || ctx.types.has(e.className)) return;
  const source = iterSource(e.args[0], ctx);
  if (source?.type.name !== (e.className === "Map" ? "HashMap" : "HashSet")) markIterated(source, ctx);
}

/** An iterator of owned elements; undefined when `source` cannot be read here. */
export function emitElements(source: Expr, items: Ty, label: string, ctx: Ctx): string | undefined {
  let code: string;
  // An object whose elements are in a list: new Map(url.searchParams).
  const read = iterSource(source, ctx);
  if (read?.kind === "vec") source = read.collection;
  if (isIterable(source, ctx)) {
    const found = ty("Vec", elementOf(source, ctx));
    if (renderType(found) !== renderType(items)) fail(`mismatched types for ${label}: expected ${renderType(items)}, found ${renderType(found)}`, source.pos);
    code = emitExpr({ kind: "CallExpr", callee: { kind: "MemberExpr", object: { kind: "Identifier", name: "Array", pos: source.pos }, property: "from", pos: source.pos }, args: [source], pos: source.pos }, ctx);
  } else {
    if (source.kind !== "ArrayExpr" && inferType(source, ctx).name !== "Vec") return undefined;
    checkFieldValue(source, items, label, ctx);
    // A borrowed or reused array is copied element by element (no temporary Vec).
    const v = source.kind === "Identifier" ? ctx.lookup(source.name) : undefined;
    if (source.kind === "Identifier" && (v?.mode === "ref" || v?.mode === "mut" || ctx.reused.has(source))) {
      requireBound(items, "Clone", ctx);
      code = wrap(source, ctx, ATOM) + (isCopy(items.args[0] ?? UNKNOWN) ? ".iter().copied()" : ".iter().cloned()");
    } else code = emitOwned(source, ctx, items);
  }
  // An iterator collected into a Vec (`xs.map(...)`) is collected directly into the collection.
  return COLLECTED.test(code) ? code.replace(COLLECTED, "") : code + ".into_iter()";
}

/** The argument of `Object.fromEntries(entries)`. */
function entriesOf(e: CallExpr, ctx: Ctx): Expr | undefined {
  const c = e.callee;
  if (c.kind !== "MemberExpr" || c.property !== "fromEntries" || c.object.kind !== "Identifier" || c.object.name !== "Object" || !ctx.unbound("Object")) return undefined;
  if (e.args.length !== 1) fail("Object.fromEntries takes one list of entries", e.pos, HINT);
  return e.args[0];
}

function entryTypes(source: Expr, ctx: Ctx): [Ty, Ty] | undefined {
  const item = elementOf(source, ctx);
  return item.name === "Tuple" && item.args.length === 2 && item.args.every(isKnown) ? [item.args[0]!, item.args[1]!] : undefined;
}

export function fromEntriesSig(e: CallExpr, ctx: Ctx): FnSig | undefined {
  const source = entriesOf(e, ctx);
  if (!source) return undefined;
  markIterated(iterSource(source, ctx), ctx);
  return { params: [], ret: ty(RECORD, entryTypes(source, ctx)?.[1] ?? UNKNOWN) };
}

export function emitFromEntries(e: CallExpr, ctx: Ctx, expected?: Ty): string | undefined {
  const source = entriesOf(e, ctx);
  if (!source) return undefined;
  const value = expected?.name === RECORD && isKnown(expected.args[0] ?? UNKNOWN) ? expected.args[0] : undefined;
  if (source.kind === "ArrayExpr" && !source.items.length) return `${RECORD}::new()`;
  const [key, found] = entryTypes(source, ctx) ?? fail("Object.fromEntries needs a list of [key, value] pairs", source.pos, HINT);
  if (!isString(key) && !isInt(key)) fail(`the keys of Object.fromEntries must be strings or integers, not \`${renderType(key)}\``, source.pos, "write the key as a text: [String(key), value]");
  const items = ty("Vec", ty("Tuple", key, value ?? found));
  const elements = emitElements(source, items, "the entries of Object.fromEntries", ctx);
  if (!elements) return fail("Object.fromEntries needs a list of [key, value] pairs", source.pos, HINT);
  // { [user.id]: user }: the keys of an object are texts.
  return `${elements}${isString(key) ? "" : ".map(|(key, value)| (key.to_string(), value))"}.collect::<${RECORD}<_>>()`;
}
