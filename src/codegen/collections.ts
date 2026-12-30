// Map<K, V> → HashMap<K, V> and Set<T> → HashSet<T>: construction, methods and `size`.

import type { CallExpr, Expr, MemberExpr, NewExpr } from "../ast.js";
import { type Ctx, type FnSig, fail } from "./context.js";
import { checkHashable } from "./types.js";
import { requireBound } from "./generics.js";
import { ATOM, UNARY, cheapDefault, checkFieldValue, emitExpr, emitOwned, inferType, rustStringLiteral, wrap } from "./expr.js";
import { BOOL, I32, UNIT, UNKNOWN, collectionName, containsTrait, isCopy, isKnown, isNumeric, isString, renderType, resolveType, ty, type Ty } from "./types.js";

export const isCollection = (t: Ty) => t.name === "HashMap" || t.name === "HashSet";

/** `new Map<K, V>()` / `new Set<T>()`, unless the file declares its own class with that name. */
export function isCollectionNew(e: NewExpr, ctx: Ctx): boolean {
  return (e.className === "Map" || e.className === "Set") && !ctx.types.has(e.className);
}

const METHODS = {
  HashMap: { name: "Map", list: "get, set, has, delete, clear, size, keys, values, entries" },
  HashSet: { name: "Set", list: "add, has, delete, clear, size" },
} as const;

/**
 * Type written in `new Map<string, int>()`, or that of the initial values
 * (`new Map([["a", 1]])`, `new Set(words)`); `_` arguments when unknown.
 */
export function collectionNewType(e: NewExpr, ctx: Ctx): Ty {
  if (e.typeArgs?.length) return resolveType({ kind: "TypeRef", name: e.className, args: e.typeArgs, pos: e.pos }, ctx.types);
  const init = e.args[0];
  const source = init ? inferType(init, ctx) : UNKNOWN;
  if (e.className === "Map") {
    const first = init?.kind === "ArrayExpr" ? init.items[0]?.value : undefined;
    if (first?.kind === "ArrayExpr" && first.items.length === 2)
      return ty("HashMap", inferType(first.items[0]!.value, ctx), inferType(first.items[1]!.value, ctx));
    const pair = source.name === "Vec" ? source.args[0] : undefined;
    return pair?.name === "Tuple" && pair.args.length === 2 ? ty("HashMap", pair.args[0]!, pair.args[1]!) : ty("HashMap", UNKNOWN, UNKNOWN);
  }
  return ty("HashSet", source.name === "Vec" ? source.args[0] ?? UNKNOWN : UNKNOWN);
}

/** `new Map<string, int>()` → `HashMap::new()`. The type comes from the type arguments or the context. */
export function emitCollectionNew(e: NewExpr, ctx: Ctx, expected?: Ty): string {
  let written = e.typeArgs?.length ? collectionNewType(e, ctx) : undefined;
  const rust = e.className === "Map" ? "HashMap" : "HashSet";
  const example = e.className === "Map" ? "new Map<string, int>()" : "new Set<string>()";
  const isMap = e.className === "Map";
  const syntax = isMap ? "new Map([[key, value], ...])" : "new Set([value, ...])";
  if (e.args.length > 1) fail(`\`new ${e.className}\` expects at most one argument`, e.pos, `syntax: ${syntax}`);
  const fromContext = expected?.name === rust ? expected : undefined;
  // Send is inferred from spawn, not written in Map<K, V>.
  if (written?.args[1]?.name === "Fn" && fromContext?.args[1]?.send)
    written = { ...written, args: [written.args[0]!, { ...written.args[1], send: true }] };
  if (written && fromContext && renderType(written) !== renderType(fromContext)) {
    fail(`mismatched types: expected ${renderType(fromContext)}, created ${renderType(written)}`, e.pos);
  }
  const fromValues = !written && e.args.length ? collectionNewType(e, ctx) : undefined;
  const t = written ?? fromContext ?? (fromValues?.args.every(isKnown) ? fromValues : undefined);
  if (!t) fail(`the element type of \`new ${e.className}()\` is unknown`, e.pos, `specify it: ${example}`);
  renderType(t, ctx.uses);
  if (t.args[0] && isKnown(t.args[0])) checkHashable(t.args[0], e.pos, rust, ctx.types);
  const name = collectionName(rust);
  if (name !== rust && t.args[0]) requireBound(t.args[0], "Clone", ctx);
  const init = e.args[0];
  if (!init) return `${name}::new()`;
  // `new Map([["a", 1]])` → `vec![(String::from("a"), 1)].into_iter().collect::<HashMap<_, _>>()`
  const items = ty("Vec", isMap ? ty("Tuple", t.args[0] ?? UNKNOWN, t.args[1] ?? UNKNOWN) : t.args[0] ?? UNKNOWN);
  if (init.kind !== "ArrayExpr" && inferType(init, ctx).name !== "Vec")
    fail(`the initial values of a ${e.className} must be an array`, init.pos, `syntax: ${syntax}`);
  checkFieldValue(init, items, `the initial values of ${e.className}`, ctx);
  // A borrowed or reused array is copied element by element (no temporary Vec).
  const v = init.kind === "Identifier" ? ctx.lookup(init.name) : undefined;
  const borrowed = init.kind === "Identifier" && (v?.mode === "ref" || v?.mode === "mut" || ctx.reused.has(init));
  const values = !borrowed ? emitOwned(init, ctx, items)
    : wrap(init, ctx, ATOM) + (isCopy(items.args[0] ?? UNKNOWN) ? ".iter().copied()" : ".iter().cloned()");
  if (borrowed) requireBound(items, "Clone", ctx);
  // Rust does not see through the tuples and the arrays of a literal that `Box<Circle>` is a `Box<dyn Shape>`.
  if (init.kind === "ArrayExpr" && containsTrait(items))
    return `{ let entries: ${renderType(items, ctx.uses)} = ${values}; entries.into_iter().collect::<${name}<${isMap ? "_, _" : "_"}>>() }`;
  // An iterator collected into a Vec (`xs.map(...)`) is collected directly into the collection.
  const iter = /\.collect::<Vec<_>>\(\)$/.test(values) ? values.replace(/\.collect::<Vec<_>>\(\)$/, "") : values + ".into_iter()";
  return `${iter}.collect::<${name}<${isMap ? "_, _" : "_"}>>()`;
}

/** Type of `m.size`. */
export function collectionMemberType(objTy: Ty, property: string): Ty | undefined {
  return isCollection(objTy) && property === "size" ? I32 : undefined;
}

/** Signature of a Map/Set method call (return type only: arguments are checked when emitted). */
export function collectionCallSig(recvTy: Ty, property: string): FnSig | undefined {
  if (!isCollection(recvTy)) return undefined;
  const isMap = recvTy.name === "HashMap";
  switch (property) {
    case "get": return isMap ? { params: [], ret: ty("Option", recvTy.args[1] ?? UNKNOWN) } : undefined;
    case "has": case "delete": return { params: [], ret: BOOL };
    case "set": return isMap ? { params: [], ret: UNIT } : undefined;
    case "add": return isMap ? undefined : { params: [], ret: UNIT };
    case "clear": return { params: [], ret: UNIT };
    default: return undefined;
  }
}

/** Methods whose arguments are moved into the collection. */
export function consumesCollectionArgs(e: CallExpr, ctx: Ctx): boolean {
  const c = e.callee;
  if (c.kind !== "MemberExpr" || (c.property !== "set" && c.property !== "add")) return false;
  return isCollection(inferType(c.object, ctx));
}

// ---------- counters: m.set(k, (m.get(k) ?? 0) + 1) ----------

export interface EntryUpdate {
  map: Expr;
  key: Expr;
  fallback: Expr;
  op: "+" | "-" | "*";
  delta: Expr;
}

/** Side-effect-free expression that reads the same value each time it is evaluated. */
function stable(e: Expr): boolean {
  if (e.kind === "Literal" || e.kind === "Identifier" || e.kind === "ThisExpr") return true;
  if (e.kind === "MemberExpr") return stable(e.object);
  if (e.kind === "UnaryExpr" && e.op === "-") return stable(e.operand);
  return false;
}

/** `n`, `n * 2 + rest`: computed from variables, without reading the map. */
function steady(e: Expr, map: Expr): boolean {
  if (e.kind === "BinaryExpr" && ["+", "-", "*", "/", "%"].includes(e.op)) return steady(e.left, map) && steady(e.right, map);
  return stable(e) && !(e.kind === "MemberExpr" && same(e.object, map));
}

function same(a: Expr, b: Expr): boolean {
  if (a.kind === "Identifier" && b.kind === "Identifier") return a.name === b.name;
  if (a.kind === "ThisExpr" && b.kind === "ThisExpr") return true;
  if (a.kind === "Literal" && b.kind === "Literal") return a.litKind === b.litKind && a.value === b.value;
  if (a.kind === "MemberExpr" && b.kind === "MemberExpr") return a.property === b.property && same(a.object, b.object);
  return false;
}

/**
 * Recognizes `m.set(k, (m.get(k) ?? d) + x)` (also `-`, `*`, and `x + (...)`), emitted as
 * `*m.entry(k).or_insert(d) += x`: one hash lookup and no copy of the key.
 */
export function entryUpdate(e: CallExpr, ctx: Ctx): EntryUpdate | undefined {
  const c = e.callee;
  const [key, value] = e.args;
  if (c.kind !== "MemberExpr" || c.property !== "set" || e.args.length !== 2 || !key || !value) return undefined;
  const mapTy = inferType(c.object, ctx);
  if (mapTy.name !== "HashMap" || !isNumeric(mapTy.args[1] ?? UNKNOWN) || !stable(c.object) || !stable(key)) return undefined;
  if (value.kind !== "BinaryExpr" || (value.op !== "+" && value.op !== "-" && value.op !== "*")) return undefined;
  const isRead = (x: Expr): x is Expr & { kind: "BinaryExpr" } => {
    if (x.kind !== "BinaryExpr" || x.op !== "??" || !cheapDefault(x.right)) return false;
    const get = x.left;
    return get.kind === "CallExpr" && get.callee.kind === "MemberExpr" && get.callee.property === "get" &&
      get.args.length === 1 && same(get.callee.object, c.object) && same(get.args[0]!, key);
  };
  let read: Expr | undefined;
  let delta: Expr | undefined;
  if (isRead(value.left)) [read, delta] = [value.left, value.right];
  else if (value.op !== "-" && isRead(value.right)) [read, delta] = [value.right, value.left];
  if (!read || read.kind !== "BinaryExpr" || !delta || !steady(delta, c.object)) return undefined;
  return { map: c.object, key, fallback: read.right, op: value.op, delta };
}

// ---------- method calls ----------

/** A key passed by reference: `&word`, `"a"` for a string literal, `word` if it is already a reference. */
export function emitKey(a: Expr, keyTy: Ty, label: string, ctx: Ctx): string {
  checkFieldValue(a, keyTy, label, ctx);
  if (isString(keyTy) && a.kind === "Literal" && a.litKind === "string") return rustStringLiteral(String(a.value));
  const v = a.kind === "Identifier" ? ctx.lookup(a.name) : undefined;
  if (v?.mode === "ref" || v?.mode === "mut") return v.rustName;
  return "&" + wrap(a, ctx, UNARY, keyTy);
}

/**
 * Map/Set method → Rust. `discarded`: the call is a statement, its value is not used
 * (`m.delete(k);` then needs no `.is_some()`).
 */
export function emitCollectionCall(e: CallExpr, c: MemberExpr, recv: string, t: Ty, ctx: Ctx, discarded: boolean): string {
  const isMap = t.name === "HashMap";
  const { name, list } = METHODS[isMap ? "HashMap" : "HashSet"];
  const keyTy = t.args[0] ?? UNKNOWN;
  const valueTy = t.args[1] ?? UNKNOWN;
  if (["keys", "values", "entries"].includes(c.property) && (isMap || c.property !== "entries")) {
    fail(`\`${c.property}()\` can only be iterated with for...of or copied with Array.from`, c.pos,
      `for (const x of ${isMap ? "m" : "s"}.${c.property}()) { ... }  or  Array.from(${isMap ? "m" : "s"}.${c.property}())`);
  }
  const sig = collectionCallSig(t, c.property);
  if (!sig) fail(`\`${name}\` has no method \`${c.property}\` in rust-ts`, c.pos, `available methods: ${list}`);
  const arity = c.property === "set" ? 2 : c.property === "clear" ? 0 : 1;
  if (e.args.length !== arity) {
    const usage = { get: "m.get(key)", set: "m.set(key, value)", has: "x.has(key)", delete: "x.delete(key)", add: "s.add(value)", clear: "x.clear()" }[c.property];
    fail(`\`${name}.${c.property}\` expects ${arity} argument(s), ${e.args.length} given`, e.pos, usage ? `syntax: ${usage}` : undefined);
  }
  if (!isKnown(keyTy) || (isMap && !isKnown(valueTy))) {
    fail(`the element type of this ${name} is unknown`, c.pos, isMap ? "declare it: let m = new Map<string, int>();" : "declare it: let s = new Set<string>();");
  }
  const [first, second] = e.args;
  const keyLabel = `the key of ${name}.${c.property}`;

  switch (c.property) {
    case "get": {
      if (containsTrait(valueTy)) fail("cannot copy a trait object read from a Map", c.pos);
      const read = `${recv}.get(${emitKey(first!, keyTy, keyLabel, ctx)})`;
      requireBound(valueTy, "Clone", ctx);
      return read + (isCopy(valueTy) ? ".copied()" : ".cloned()");
    }
    case "has":
      return `${recv}.${isMap ? "contains_key" : "contains"}(${emitKey(first!, keyTy, keyLabel, ctx)})`;
    case "delete": {
      const removed = `${recv}.remove(${emitKey(first!, keyTy, keyLabel, ctx)})`;
      return isMap && !discarded ? removed + ".is_some()" : removed;
    }
    case "set": {
      if (!discarded) fail("`set` does not return the Map in rust-ts", e.pos, "write each call on its own line: m.set(a, 1); m.set(b, 2);");
      const update = entryUpdate(e, ctx);
      if (update) {
        const fallback = emitExpr(update.fallback, ctx, valueTy);
        const delta = wrap(update.delta, ctx, ATOM, valueTy);
        const right = update.delta.kind === "BinaryExpr" ? emitExpr(update.delta, ctx, valueTy) : delta;
        const owned = emitOwned(update.key, ctx, keyTy);
        // Copying the key would allocate on every call: look it up first, copy it only when it is new.
        if (isString(keyTy) && /\.to_owned\(\)$|\.clone\(\)$|^String::from\(/.test(owned)) {
          const slot = /\bslot\b/.test(delta) ? "slot_" : "slot";
          const first = /^\d+$/.test(fallback) && /^\d+$/.test(delta)
            ? String(update.op === "+" ? +fallback + +delta : update.op === "-" ? +fallback - +delta : +fallback * +delta)
            : fallback === "0" && update.op === "+" ? delta
            : `${fallback} ${update.op} ${delta}`;
          return [
            `if let Some(${slot}) = ${recv}.get_mut(${emitKey(update.key, keyTy, keyLabel, ctx)}) {`,
            `    *${slot} ${update.op}= ${right};`,
            "} else {",
            `    ${recv}.insert(${owned}, ${first});`,
            "}",
          ].join("\n");
        }
        return `*${recv}.entry(${owned}).or_insert(${fallback}) ${update.op}= ${right}`;
      }
      checkFieldValue(first!, keyTy, keyLabel, ctx);
      checkFieldValue(second!, valueTy, `the value of ${name}.set`, ctx);
      return `${recv}.insert(${emitOwned(first!, ctx, keyTy)}, ${emitOwned(second!, ctx, valueTy)})`;
    }
    case "add":
      if (!discarded) fail("`add` does not return the Set in rust-ts", e.pos, "write each call on its own line: s.add(a); s.add(b);");
      checkFieldValue(first!, keyTy, `the value of ${name}.add`, ctx);
      return `${recv}.insert(${emitOwned(first!, ctx, keyTy)})`;
    default:
      return `${recv}.clear()`;
  }
}

/** `m.set(a, 1).set(b, 2)`: TS chaining, not supported (set/add return nothing in rust-ts). */
export function checkChaining(c: MemberExpr, ctx: Ctx): void {
  const inner = c.object;
  if (inner.kind !== "CallExpr" || inner.callee.kind !== "MemberExpr") return;
  const p = inner.callee.property;
  if ((p === "set" || p === "add") && isCollection(inferType(inner.callee.object, ctx))) {
    fail(`chaining after \`${p}\` is not supported`, c.pos, `write each call on its own line: x.${p}(...); x.${c.property}(...);`);
  }
}
