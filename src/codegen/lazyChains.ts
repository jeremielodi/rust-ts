// P7-7a: lazy iterators.
//
// Two forms give one Rust iterator chain, with no Vec between the stages:
//
//   - the iterator helpers of ES2025, lazy in JavaScript too:
//       xs.values().filter(x => x > 1).map(x => x * 2).take(3).toArray()
//     → xs.iter().copied().filter(|&x| x > 1).map(|x| x * 2).take(3).collect::<Vec<_>>()
//     The sources are `values()` of an array, Map or Set and `keys()` of a Map or Set.
//
//   - array chains that end in reduce, find, findIndex, some, every, forEach, `.length` or for...of,
//     or that have several stages. JavaScript runs each stage over the whole array before the next one:
//     they are fused only when the map and filter callbacks have no effect that could show the order.
//
// An iterator is used where it is built: storing one in a variable is refused (see the follow-ups).

import { isExchange } from "./sentValues.js";
import type { ArrowExpr, Block, CallExpr, Expr, ForOfStmt, MemberExpr, NewExpr, Stmt } from "../ast.js";
import { applyComments } from "./comments.js";
import { isIterator, iteratorSource, readIterator } from "./classIterators.js";
import { fail, rustName, type Ctx } from "./context.js";
import { accumulatorParam, accumulatorType, ownAccumulator, typedStart } from "./accumulators.js";
import { ATOM, UNARY, arrayArrow, arrayFrom, callbackScope, callbackType, emitAssign, emitExpr, emitOwned, inferType, usesName, wrap } from "./expr.js";
import { leaves } from "./errors.js";
import { requireBound } from "./generics.js";
import { writesTo } from "./unions.js";
import { BOOL, I32, UNIT, UNKNOWN, containsTrait, isBoxed, isCopy, isFloat, isInt, isKnown, isString, renderType, ty, type Ty } from "./types.js";
import { declareBoxes, keepsBox } from "./boxedArgs.js";

/** The type rust-ts gives to a lazy iterator (never written in Rust: chains are consumed where they are built). */
export const ITERATOR = "Iterator";

const STAGES = new Set(["map", "filter", "take", "drop", "flatMap"]);
const EAGER_STAGES = new Set(["map", "filter"]);
const TERMINALS = new Set(["toArray", "reduce", "find", "findIndex", "some", "every", "forEach"]);
const USE_HINT = "consume it where it is built: end the chain with toArray(), reduce(...), forEach(...), or loop over it with for...of";

const inner = (t: Ty, i = 0): Ty => t.args[i] ?? UNKNOWN;
const indent = (code: string): string => code.split("\n").map(l => (l ? "    " + l : l)).join("\n");
const method = (e: CallExpr): string => (e.callee as MemberExpr).property;

interface Chain {
  /** Starts with values() or keys(): the iterator helpers. Otherwise an array chain of map and filter. */
  lazy: boolean;
  /** An array chain over Array.from(...). */
  copied?: boolean;
  /** The collection that is iterated. */
  base: Expr;
  source: "vec" | "keys" | "values" | "set" | "own" | "range";
  item: Ty;
  stages: CallExpr[];
}

/** The element an iterator gives: owned (`T`) or borrowed from the collection (`&T`). Copy values are always owned. */
interface Element {
  item: Ty;
  owned: boolean;
}

/** `new Array(n)`: its keys are the range 0..n (arrayLengths.ts). */
export const isRange = (e: Expr, ctx: Ctx): e is NewExpr => e.kind === "NewExpr" && e.className === "Array" && e.args.length === 1 && !ctx.types.has("Array");

/** `new Array(n).keys()` → `(0..n)`. */
function emitRange(made: NewExpr, ctx: Ctx): string {
  const n = made.args[0]!, t = inferType(n, ctx);
  if (!isInt(t)) fail("the length of an array must be an integer", n.pos);
  if (n.kind === "Literal") return `(0..${n.raw})`;
  const length = n.kind === "MemberExpr" && n.property === "length";
  if (!made.anyLength && !length) return `(0..<u32 as std::convert::TryFrom<_>>::try_from(${emitExpr(n, ctx)}).expect("Invalid array length") as i32)`;
  return `(0..${t.name === "i32" ? emitExpr(n, ctx) : wrap(n, ctx, UNARY) + " as i32"})`;
}

/** `Array.from(x)`, also written `[...x]`: a stage can read x itself, without the array. */
function copiedSource(e: Expr, ctx: Ctx): Omit<Chain, "stages" | "lazy"> | undefined {
  const from = e.kind === "CallExpr" ? arrayFrom(e, ctx) : undefined;
  if (!from) return undefined;
  const lazy = lazySource(from, ctx);
  if (lazy) return lazy;
  const t = inferType(from, ctx);
  return t.name === "Vec" || t.name === "HashSet" ? { base: from, source: t.name === "Vec" ? "vec" : "set", item: inner(t) } : undefined;
}

/** `xs.values()`, `m.keys()`, `s.values()`: the lazy sources. */
function lazySource(e: Expr, ctx: Ctx): Omit<Chain, "stages" | "lazy"> | undefined {
  if (e.kind !== "CallExpr" || e.callee.kind !== "MemberExpr" || e.args.length || !["values", "keys"].includes(e.callee.property)) return undefined;
  const base = e.callee.object, keys = e.callee.property === "keys";
  if (keys && isRange(base, ctx)) return { base, source: "range", item: I32 };
  const t = inferType(base, ctx);
  if (t.name === "Vec" && !keys) return { base, source: "vec", item: inner(t) };
  if (t.name === "HashMap") return { base, source: keys ? "keys" : "values", item: inner(t, keys ? 0 : 1) };
  if (t.name === "HashSet") return { base, source: "set", item: inner(t) };
  return undefined;
}

/** A method of an iterator class or a generator that reads its next values: next(), or an iterator helper. */
export function readsIterator(t: Ty, name: string, ctx: Ctx): boolean {
  return name === "next" || (name === "return" && (t.name === "RustTsGenerator" || isExchange(t))) || ((STAGES.has(name) || TERMINALS.has(name)) && !ctx.types.get(t.name)?.methods.has(name));
}

/** A generator, or an object of an iterator class, as the source of a chain: it.take(2).map(f). */
function ownSource(e: Expr, t: Ty, ctx: Ctx): Omit<Chain, "stages" | "lazy"> | undefined {
  const item = isIterator(t, ctx) ? iteratorSource(t, e, ctx)?.item : undefined;
  return item && { base: e, source: "own", item };
}

/** The chain whose last stage is `e` (or whose source is `e`). */
function chainOf(e: Expr, ctx: Ctx): Chain | undefined {
  const stages: CallExpr[] = [];
  let cur = e;
  while (cur.kind === "CallExpr" && cur.callee.kind === "MemberExpr" && STAGES.has(cur.callee.property)) {
    stages.unshift(cur);
    cur = cur.callee.object;
  }
  const lazy = lazySource(cur, ctx);
  if (lazy) return { ...lazy, lazy: true, stages };
  const own = ownSource(cur, inferType(cur, ctx), ctx);
  if (own) return { ...own, lazy: true, stages };
  if (!stages.length || stages.some(s => !EAGER_STAGES.has(method(s)))) return undefined;
  if (leaves(e, ctx)) return undefined; // written as loops (fallibleCallbacks.ts)
  const copied = copiedSource(cur, ctx);
  if (copied) return { ...copied, lazy: false, copied: true, stages };
  const t = inferType(cur, ctx);
  return t.name === "Vec" && stages.length ? { lazy: false, base: cur, source: "vec", item: inner(t), stages } : undefined;
}

// ---------- types ----------

/** The type of a call on an iterator, or of the call that makes one; undefined for the other calls. */
export function lazyCallType(e: CallExpr, c: MemberExpr, recvTy: Ty, ctx: Ctx): Ty | undefined {
  const source = lazySource(e, ctx);
  if (source) {
    // Iterating a Map or a Set gives the order of JavaScript: the insertion order.
    if (source.source !== "vec" && source.source !== "range") ctx.iterated.add(inferType(source.base, ctx).name);
    return ty(ITERATOR, source.item);
  }
  if (isExchange(recvTy) && c.property === "return") return ty("()");
  const own = isIterator(recvTy, ctx) && readsIterator(recvTy, c.property, ctx) ? ownSource(c.object, recvTy, ctx) : undefined;
  if (own && c.property === "return") return ty("()");
  if (own && c.property === "next") return recvTy.name === "RustTsGenerator" ? ty("Option", own.item) : undefined;
  if (own) recvTy = ty(ITERATOR, own.item);
  if (recvTy.name !== ITERATOR) return undefined;
  const item = inner(recvTy), arg = e.args[0];
  switch (c.property) {
    case "filter": case "take": case "drop": return recvTy;
    case "map": case "flatMap": {
      const result = arg ? callbackType(arrayArrow(arg, c.property, ctx), [item, I32], ctx) : UNKNOWN;
      return c.property === "map" ? ty(ITERATOR, result) : ty(ITERATOR, result.name === "Vec" ? inner(result) : UNKNOWN);
    }
    case "toArray": return ty("Vec", item);
    case "reduce": return accumulatorType(e, item, ctx);
    case "forEach": return UNIT;
    case "some": case "every": return BOOL;
    case "find": return ty("Option", item);
  }
  return fail(`an iterator has no method \`${c.property}\` in rust-ts`, c.pos,
    "available methods: map, filter, take, drop, flatMap, toArray, reduce, forEach, some, every, find");
}

// ---------- purity (array chains) ----------

const PURE_STRING = new Set(["normalize", "toUpperCase", "toLowerCase", "trim", "trimStart", "trimEnd", "startsWith", "endsWith", "includes", "indexOf", "padStart", "padEnd", "repeat", "charAt"]);
const PURE_MATH = new Set(["abs", "min", "max", "floor", "ceil", "round", "trunc", "sign", "sqrt", "cbrt", "pow", "hypot", "exp", "log", "log2", "log10", "sin", "cos", "tan", "atan2"]);

/** No call with an effect, no write, no index that could stop the program: the order of evaluation cannot show. */
function pure(e: Expr, ctx: Ctx): boolean {
  switch (e.kind) {
    case "Identifier": case "Literal": return true;
    case "UnaryExpr": return pure(e.operand, ctx);
    case "CastExpr": return pure(e.value, ctx);
    case "ConditionalExpr": return pure(e.test, ctx) && pure(e.then, ctx) && pure(e.else, ctx);
    case "MemberExpr": return pure(e.object, ctx);
    case "TemplateExpr": return e.spans.every(s => pure(s.expr, ctx));
    case "ObjectExpr": return e.fields.every(f => pure(f.value, ctx));
    case "ArrayExpr": return e.items.every(i => i.value.kind !== "SpreadExpr" && pure(i.value, ctx));
    case "BinaryExpr": {
      // An integer division by a value that may be zero stops the program in Rust.
      if ((e.op === "/" || e.op === "%") && !isFloat(inferType(e, ctx)) &&
          (e.right.kind !== "Literal" || Number(e.right.value) === 0)) return false;
      return pure(e.left, ctx) && pure(e.right, ctx);
    }
    case "CallExpr": {
      const c = e.callee;
      if (c.kind !== "MemberExpr" || !e.args.every(a => pure(a, ctx))) return false;
      if (c.object.kind === "Identifier" && c.object.name === "Math" && !ctx.lookup("Math")) return PURE_MATH.has(c.property);
      return PURE_STRING.has(c.property) && isString(inferType(c.object, ctx)) && pure(c.object, ctx);
    }
  }
  return false;
}

/** Every map and filter callback is pure, checked in its scope (the type of each element is known there). */
function pureStages(chain: Chain, ctx: Ctx): boolean {
  let item = chain.item;
  for (const s of chain.stages) {
    const a = s.args[0];
    if (s.args.length !== 1 || a?.kind !== "ArrowExpr" || a.async || a.body.kind === "Block") return false;
    const body = a.body;
    if (!callbackScope(a, [item, I32], ctx, () => pure(body, ctx))) return false;
    if (method(s) === "map") item = callbackType(a, [item, I32], ctx);
  }
  return true;
}

const statements = (body: Expr | Block): Stmt[] => (body.kind === "Block" ? body.body : [{ kind: "ExprStmt", expr: body, pos: body.pos }]);

/** The callbacks of a chain write to the collection: Rust cannot iterate it meanwhile. */
function writesBase(chain: Chain, bodies: Stmt[], ctx: Ctx): boolean {
  if (chain.source === "range") return false; // its length was read before
  const callbacks = chain.stages.flatMap(s => s.args.flatMap(a => (a.kind === "ArrowExpr" ? statements(a.body) : [])));
  return writesTo(chain.base, [...callbacks, ...bodies], ctx);
}

/** An array chain fused into one iterator: every stage is pure, and nothing writes to the array. */
function fusable(chain: Chain, bodies: Stmt[], ctx: Ctx): boolean {
  return !chain.lazy && isKnown(chain.item) && pureStages(chain, ctx) && !writesBase(chain, bodies, ctx);
}

/** A lazy chain whose callbacks write to its collection: refused, as Rust lends the collection to the iterator. */
function checkLazy(chain: Chain, bodies: Stmt[], ctx: Ctx): void {
  if (!isKnown(chain.item)) fail("the collection needs an element type", chain.base.pos);
  if (!writesBase(chain, bodies, ctx)) return;
  const name = chain.base.kind === "Identifier" ? chain.base.name : "xs";
  fail(`\`${name}\` is modified while it is iterated`, chain.base.pos, `iterate over a copy: [...${name}].values()`);
}

// ---------- closures ----------

/**
 * The closure parameter of one element, and the lines that bind it as callbacks expect it:
 * a Copy value, or a borrow (`&T`, then `&str` for a String). `viaRef`: the closure receives `&element` (filter, find).
 */
function elementParam(arrow: ArrowExpr, at: number, el: Element, viaRef: boolean, lines: string[], ctx: Ctx): string {
  const p = arrow.params[at], index = arrow.params[at + 1];
  const name = p && usesName(arrow.body, p.name) ? rustName(p.name) : undefined;
  const i = index && usesName(arrow.body, index.name) ? rustName(index.name) : undefined;
  if (i) lines.push(`let ${i} = ${i} as i32;`);
  const copy = isCopy(el.item);
  let x: string;
  if (!name) x = "_";
  else if (copy || !el.owned) x = viaRef && !i ? "&" + name : name;
  else {
    x = viaRef && i ? "ref " + name : name;
    if (!viaRef) lines.push(`let ${name} = &${name};`);
  }
  if (name && !copy && (isString(el.item) || (isBoxed(el.item) && !keepsBox(arrow, p!.name, el.item, ctx)))) lines.push(`let ${name} = ${name}.${el.item.trait ? "as_ref" : "as_str"}();`);
  if (!index) return x;
  const pair = `(${i ?? "_"}, ${x})`;
  return viaRef ? "&" + pair : pair;
}

const indexed = (arrow: ArrowExpr, at: number): boolean => {
  const index = arrow.params[at + 1];
  return !!index && usesName(arrow.body, index.name);
};

/**
 * `|x| body` for one stage. `output`: the type of the value (undefined: forEach); `acc`: the accumulator of reduce.
 * Gives the closure and whether its index is used (the chain then enumerates the elements first).
 */
function closure(arrow: ArrowExpr, el: Element, viaRef: boolean, ctx: Ctx, output: Ty | undefined, acc?: Ty): { code: string; enumerate: boolean } {
  if (arrow.async) fail("async callbacks are not supported in an iterator chain", arrow.pos, "await in a for...of loop");
  const at = acc ? 1 : 0;
  const lines: string[] = [];
  applyComments(lines, arrow.comments);
  const param = elementParam(arrow, at, el, viaRef, lines, ctx);
  const item = arrow.params[at]?.name;
  const box = item && keepsBox(arrow, item, el.item, ctx) ? [item] : [];
  const accName = acc && arrow.params[0] ? rustName(arrow.params[0].name) : "_";
  const types = acc ? [acc, el.item, I32] : [el.item, I32];
  callbackScope(arrow, types, ctx, () => {
    declareBoxes(box, ctx);
    if (acc) ownAccumulator(arrow, ctx);
    const body = arrow.body;
    if (body.kind === "Block") lines.push(...ctx.emitArmBlock!(body, output ?? UNIT, false, { label: false }));
    else if (!output) lines.push((body.kind === "AssignExpr" ? emitAssign(body, ctx) : emitExpr(body, ctx)) + ";");
    else lines.push(emitOwned(body, ctx, output));
  });
  applyComments(lines, arrow.after);
  const block = output && lines.length === 1 && arrow.body.kind !== "Block" ? lines[0]! : "{\n" + indent(lines.join("\n")) + "\n}";
  return { code: `|${acc ? accumulatorParam(arrow, accName, acc, ctx) + ", " : ""}${param}| ${block}`, enumerate: indexed(arrow, at) };
}

/** `take(n)` / `drop(n)`: a count of elements. */
function count(e: CallExpr, ctx: Ctx): string {
  const n = e.args[0];
  if (e.args.length !== 1 || !n) return fail(`${method(e)} expects one count`, e.pos);
  if (!isInt(inferType(n, ctx))) fail(`the count of ${method(e)} must be an integer`, n.pos);
  if (n.kind === "Literal" && Number(n.value) >= 0) return String(n.value);
  if (n.kind === "UnaryExpr" && n.op === "-") fail(`the count of ${method(e)} must not be negative`, n.pos);
  // JavaScript throws a RangeError for a negative count.
  // Written with the trait, so that it compiles in every Rust edition.
  return `<usize as std::convert::TryFrom<${renderType(inferType(n, ctx))}>>::try_from(${emitExpr(n, ctx)}).expect("the count of ${method(e)} must not be negative")`;
}

/** The elements given to the caller: owned copies when the chain borrows them. */
function owning(chain: string, el: Element, pos: number, ctx: Ctx): string {
  if (el.owned) return chain;
  if (containsTrait(el.item)) fail("cannot copy trait objects out of a collection", pos, "iterate with for...of instead");
  requireBound(el.item, "Clone", ctx);
  return chain + ".cloned()";
}

// ---------- chains ----------

/** The source and the stages of a chain, as Rust code, with the element it gives. */
function emitStages(chain: Chain, ctx: Ctx, expected?: Ty): { code: string; el: Element } {
  const own = chain.source === "own" || chain.source === "range";
  const recv = own ? "" : wrap(chain.base, ctx, ATOM);
  const copy = isCopy(chain.item);
  // An array built here is given away: its elements are owned.
  const temporary = chain.source === "vec" && (chain.base.kind === "ArrayExpr" || chain.base.kind === "CallExpr");
  const iter = temporary ? "into_iter" : chain.source === "vec" || chain.source === "set" ? "iter" : chain.source;
  let code = chain.source === "range" ? emitRange(chain.base as NewExpr, ctx) : own ? readIterator(chain.base, ctx, true) : `${recv}.${iter}()${copy && !temporary ? ".copied()" : ""}`;
  let el: Element = { item: chain.item, owned: copy || temporary || own };
  chain.stages.forEach((s, n) => {
    const m = method(s), arg = s.args[0];
    if (m === "take" || m === "drop") {
      code += `.${m === "take" ? "take" : "skip"}(${count(s, ctx)})`;
      return;
    }
    if (s.args.length !== 1 || !arg) fail(`${m} expects one callback`, s.pos);
    const arrow = arrayArrow(arg, m, ctx);
    const result = callbackType(arrow, [el.item, I32], ctx);
    if (m === "filter") {
      if (result.name !== "bool") fail("filter requires a boolean predicate", arrow.pos);
      const f = closure(arrow, el, true, ctx, BOOL);
      code += f.enumerate ? `.enumerate().filter(${f.code}).map(|(_, value)| value)` : `.filter(${f.code})`;
      return;
    }
    if (m === "flatMap" && result.name !== "Vec") fail("the callback of flatMap must give an array", arrow.pos, "xs.values().flatMap(x => [x, x * 2])");
    const last = n === chain.stages.length - 1;
    const output = m === "map" && last && expected?.name === "Vec" ? inner(expected) : result;
    const f = closure(arrow, el, false, ctx, output);
    code += `${f.enumerate ? ".enumerate()" : ""}.${m === "map" ? "map" : "flat_map"}(${f.code})`;
    el = { item: m === "map" ? output : inner(result), owned: true };
  });
  return { code, el };
}

/** The last call of a chain: what it gives back. */
function emitTerminal(e: CallExpr, m: string, code: string, el: Element, ctx: Ctx): string {
  const arg = e.args[0];
  if (m === "toArray") {
    if (e.args.length) fail("toArray takes no argument", e.pos);
    return owning(code, el, e.pos, ctx) + ".collect::<Vec<_>>()";
  }
  if (!arg) return fail(`${m} expects a callback`, e.pos);
  const arrow = arrayArrow(arg, m, ctx);
  if (m === "reduce") {
    if (e.args.length > 2) fail("reduce takes a callback and an initial value", e.pos);
    const seed = e.args[1];
    const acc = accumulatorType(e, el.item, ctx);
    const output = callbackType(arrow, [acc, el.item, I32], ctx);
    if (!isKnown(acc) || renderType(output) !== renderType(acc)) fail("reduce must return the accumulator type", arrow.pos);
    if (seed) {
      const f = closure(arrow, el, false, ctx, acc, acc);
      return `${code}${f.enumerate ? ".enumerate()" : ""}.fold(${typedStart(emitOwned(seed, ctx, acc), rustName(arrow.params[0]?.name ?? "_"), f.code, acc)}, ${f.code})`;
    }
    // Without a seed, the first element is the accumulator, and the indices of the others start at 1.
    const owned: Element = { item: el.item, owned: true };
    const f = closure(arrow, owned, false, ctx, acc, acc);
    const it = ctx.freshName("__iter");
    const first = `${it}.next().expect("reduce of empty array with no initial value")`;
    const fold = f.enumerate ? `${it}.enumerate().map(|(i, value)| (i + 1, value))` : it;
    const lines = [`let mut ${it} = ${owning(code, el, e.pos, ctx)};`, `let first = ${first};`, `${fold}.fold(first, ${f.code})`];
    return "{\n" + indent(lines.join("\n")) + "\n}";
  }
  if (e.args.length !== 1) fail(`${m} expects one callback`, e.pos);
  if (m === "forEach") {
    callbackType(arrow, [el.item, I32], ctx, true);
    const f = closure(arrow, el, false, ctx, undefined);
    return `${code}${f.enumerate ? ".enumerate()" : ""}.for_each(${f.code})`;
  }
  const result = callbackType(arrow, [el.item, I32], ctx);
  if (result.name !== "bool") fail(`${m} requires a boolean predicate`, arrow.pos);
  if (m === "find") {
    const f = closure(arrow, el, true, ctx, BOOL);
    const found = f.enumerate ? `${code}.enumerate().find(${f.code}).map(|(_, value)| value)` : `${code}.find(${f.code})`;
    return owning(found, el, e.pos, ctx);
  }
  const f = closure(arrow, el, false, ctx, BOOL);
  const iter = code + (f.enumerate ? ".enumerate()" : "");
  if (m === "findIndex") return `${iter}.position(${f.code}).map_or(-1, |i| i as i32)`;
  return `${iter}.${m === "some" ? "any" : "all"}(${f.code})`;
}

const isAsync = (s: CallExpr): boolean => s.args[0]?.kind === "ArrowExpr" && !!s.args[0].async;

const terminalBodies = (e: CallExpr): Stmt[] => e.args.flatMap(a => (a.kind === "ArrowExpr" ? statements(a.body) : []));

/**
 * A call that this module emits: a stage or the end of an iterator chain, or the end of an array chain
 * that can be fused. Undefined for the other calls.
 */
export function emitLazyCall(e: CallExpr, c: MemberExpr, recvTy: Ty, ctx: Ctx, expected?: Ty): string | undefined {
  const m = c.property;
  // it.return(): the generator runs its finally blocks, and gives no other value.
  if (m === "return" && (recvTy.name === "RustTsGenerator" || isExchange(recvTy))) {
    if (ctx.discarded !== e || e.args.some(a => a.kind !== "Identifier" || a.name !== "None")) return fail("return() of a generator is a statement without a value", e.pos, "it.return();");
    return `crate::RustTsClose::close(&mut ${emitExpr(c.object, ctx)})`;
  }
  if (lazySource(e, ctx)) {
    // `m.values()` alone keeps the message of collections.ts.
    if (!isRange(c.object, ctx) && inferType(c.object, ctx).name !== "Vec") return undefined;
    return fail("an iterator cannot be stored or passed around yet", e.pos, USE_HINT);
  }
  if (recvTy.name === ITERATOR || (m !== "next" && isIterator(recvTy, ctx) && readsIterator(recvTy, m, ctx))) {
    if (STAGES.has(m)) return fail("an iterator cannot be stored or passed around yet", e.pos, USE_HINT);
    const chain = chainOf(c.object, ctx);
    if (!chain?.lazy) return fail("an iterator cannot be stored or passed around yet", c.object.pos, USE_HINT);
    checkLazy(chain, terminalBodies(e), ctx);
    const { code, el } = emitStages(chain, ctx);
    return emitTerminal(e, m, code, el, ctx);
  }
  if (recvTy.name !== "Vec") return undefined;
  // The end of an array chain: reduce, find, ... after map or filter.
  if (TERMINALS.has(m) && m !== "toArray") {
    const chain = chainOf(c.object, ctx);
    if (!chain || !fusable(chain, terminalBodies(e), ctx)) return undefined;
    const { code, el } = emitStages(chain, ctx);
    return emitTerminal(e, m, code, el, ctx);
  }
  // Several stages of map and filter, collected at the end. Two pure stages of Copy values are
  // already fused by expr.ts (pureStage there): keep that code.
  if (EAGER_STAGES.has(m)) {
    const chain = chainOf(e, ctx);
    if (!chain || chain.stages.some(isAsync)) return undefined;
    // One stage over a range runs in order, whatever it does.
    const alone = chain.source === "range" && chain.stages.length === 1;
    if (!alone && (!chain.copied && (chain.stages.length < 2 || isCopy(chain.item)) || !fusable(chain, [], ctx))) return undefined;
    const { code, el } = emitStages(chain, ctx, expected);
    return owning(code, el, e.pos, ctx) + ".collect::<Vec<_>>()";
  }
  return undefined;
}

/** `xs.filter(f).length` → `.filter(f).count()`: no array is built. */
export function emitLazyLength(e: MemberExpr, ctx: Ctx): string | undefined {
  if (e.property !== "length") return undefined;
  const chain = chainOf(e.object, ctx);
  if (!chain || !fusable(chain, [], ctx)) return undefined;
  return `${emitStages(chain, ctx).code}.count() as i32`;
}

/** `Array.from(xs.values().map(f))`: the same as toArray(). */
export function emitLazyCollect(e: Expr, ctx: Ctx): string {
  const chain = chainOf(e, ctx);
  if (!chain?.lazy) return fail("an iterator cannot be stored or passed around yet", e.pos, USE_HINT);
  checkLazy(chain, [], ctx);
  const { code, el } = emitStages(chain, ctx);
  return owning(code, el, e.pos, ctx) + ".collect::<Vec<_>>()";
}

/**
 * `for (const x of chain)` over an iterator chain, or over an array chain that can be fused:
 * the loop header, with the loop variable declared. Undefined for the other loops.
 */
export function lazyForOf(s: ForOfStmt, ctx: Ctx): string | undefined {
  const chain = chainOf(s.iterable, ctx);
  // `for (const v of m.values())` without stages stays a loop of stmt.ts (it may change the values in place).
  if (!chain || (!chain.stages.length && chain.source !== "vec" && chain.source !== "range")) return undefined;
  if (chain.lazy) {
    if (s.pattern) fail("a pattern over an iterator chain is not supported yet", s.pos, "for (const x of ...) { const [a, b] = x; ... }");
    checkLazy(chain, [s.body], ctx);
  } else if (s.pattern || !fusable(chain, [s.body], ctx)) return undefined;
  let { code, el } = emitStages(chain, ctx);
  const rn = rustName(s.name);
  let used = false;
  if (usesName(s.body.kind === "Block" ? s.body : { kind: "Block", body: [s.body], pos: s.pos } as Block, s.name)) used = true;
  const mutated = ctx.mutated.has(s);
  // In JavaScript, changing an object of the chain changes the one in the collection: a copy would hide it.
  if (mutated && !el.owned && !isString(el.item))
    fail("the elements of an iterator chain cannot be modified", s.pos, "loop over the collection itself: for (const x of xs) { ... }");
  if (mutated && !el.owned) {
    code = owning(code, el, s.pos, ctx);
    el = { item: el.item, owned: true };
  }
  if (!el.owned && (isString(el.item) || isBoxed(el.item))) code += el.item.trait ? ".map(Box::as_ref)" : ".map(String::as_str)";
  ctx.declare(s.name, { rustName: rn, ty: el.item, mutable: s.mutable, mode: el.owned ? undefined : "ref" });
  const pattern = !used ? "_" : (mutated ? "mut " : "") + rn;
  if (chain.source === "range" && !chain.stages.length) code = code.slice(1, -1); // for i in 0..n
  return `for ${pattern} in ${code}`;
}
