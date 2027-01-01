// Iteration and destructuring: what `for...of` / `Array.from` iterate (arrays, Set, Map, keys(),
// values(), entries()), and the Rust patterns of `[a, b]` / `{ x, y }`.

import { isStream } from "./streamTypes.js";
import type { Binding, BindingPattern, Expr, ForOfStmt } from "../ast.js";
import { fail, rustName, type Ctx, type VarInfo } from "./context.js";
import { inferType } from "./expr.js";
import { fieldType } from "./generics.js";
import { I32, isCopy, isKnown, renderType, ty, UNKNOWN, type Ty } from "./types.js";
import { receiverSource } from "./sync.js";
import { iteratorSource } from "./classIterators.js";
import { isRange } from "./lazyChains.js";

export interface IterSource {
  /** indices/indexed: keys() and entries() of an array. vec/set: the elements; keys/values: of a Map; entries: `[k, v]` pairs of a Map. */
  kind: "vec" | "set" | "keys" | "values" | "entries" | "channel" | "lazy" | "stream" | "iterator" | "indices" | "indexed";
  /** The collection itself (`m` for `m.keys()`). */
  collection: Expr;
  /** Element type (`Tuple(K, V)` for entries). */
  item: Ty;
  /** The collection type (`HashMap` / `HashSet` / `Vec`). */
  type: Ty;
}

/** What `for (... of e)` iterates, or undefined if `e` is not iterable. */
export function iterSource(e: Expr, ctx: Ctx, delegate = false): IterSource | undefined {
  if (e.kind === "CallExpr" && e.callee.kind === "MemberExpr" && !e.args.length &&
      ["keys", "values", "entries"].includes(e.callee.property)) {
    const collection = e.callee.object;
    // new Array(n).keys() (lazyChains.ts)
    if (e.callee.property === "keys" && isRange(collection, ctx)) return { kind: "lazy", collection: e, type: ty("Iterator", I32), item: I32 };
    const t = inferType(collection, ctx);
    const [k = UNKNOWN, v = UNKNOWN] = t.args;
    const kind = e.callee.property as "keys" | "values" | "entries";
    if (t.name === "HashMap") return { kind, collection, type: t, item: kind === "keys" ? k : kind === "values" ? v : ty("Tuple", k, v) };
    if (t.name === "HashSet") {
      if (kind === "entries") fail("`entries()` of a Set is not supported", e.pos, "iterate the Set: for (const x of s)");
      return { kind: "set", collection, type: t, item: k };
    }
    if (t.name === "Vec" && kind !== "values") return kind === "keys" ? { kind: "indices", collection, type: t, item: I32 }
      : { kind: "indexed", collection, type: t, item: ty("Tuple", I32, k) };
    // A method of a class that gives a list: bag.values().
    if (!ctx.types.get(t.name)?.methods.has(kind)) return undefined;
  }
  const t = inferType(e, ctx);
  const [a = UNKNOWN, b = UNKNOWN] = t.args;
  if (t.name === "Vec") return { kind: "vec", collection: e, type: t, item: a };
  if (t.name === "HashSet") return { kind: "set", collection: e, type: t, item: a };
  if (t.name === "HashMap") return { kind: "entries", collection: e, type: t, item: ty("Tuple", a, b) };
  // An iterator chain: xs.values().map(f) (lazyChains.ts).
  if (t.name === "Iterator") return { kind: "lazy", collection: e, type: t, item: a };
  // The values of an async generator, read by for await (asyncStreams.ts).
  if (isStream(t)) return { kind: "stream", collection: e, type: t, item: a };
  // A class iterator: next() and [Symbol.iterator]() (classIterators.ts).
  return iteratorSource(t, e, ctx, delegate) ?? receiverSource(t, e);
}

/** Iterating a Map or a Set makes the program use insertion-ordered collections (JS order). */
export function markIterated(source: IterSource | undefined, ctx: Ctx): void {
  if (source && source.kind !== "vec" && source.kind !== "channel" && source.kind !== "lazy" && source.kind !== "stream" && source.kind !== "iterator" && source.type.name !== "Vec") ctx.iterated.add(source.type.name);
}

/** Bindings of a pattern with their types: tuple elements, array items, struct fields. */
export function patternTypes(p: BindingPattern, t: Ty, ctx: Ctx): [Binding, Ty][] {
  // Unknown value: reported where it is emitted.
  if (!isKnown(t)) return p.kind === "ArrayPattern" ? p.elems.flatMap(b => (b ? [[b, UNKNOWN] as [Binding, Ty]] : [])) : p.props.map(b => [b, UNKNOWN]);
  if (p.kind === "ArrayPattern") {
    if (t.name === "Tuple") {
      if (p.elems.length > t.args.length)
        fail(`this tuple has ${t.args.length} element(s), the pattern expects ${p.elems.length}`, p.pos, `type: ${renderType(t)}`);
      return p.elems.flatMap((b, i) => (b ? [[b, t.args[i]!] as [Binding, Ty]] : []));
    }
    if (t.name === "Vec") return p.elems.flatMap(b => (b ? [[b, t.args[0] ?? UNKNOWN] as [Binding, Ty]] : []));
    return fail(`cannot destructure a value of type \`${renderType(t)}\` with [...]`, p.pos, "[a, b] works on tuples and arrays");
  }
  if (t.name === "serde_json::Value") return p.props.map(b => [b, t]);
  const info = ctx.types.get(t.name);
  if (info?.unionInfo)
    fail(`cannot destructure the union \`${info.name}\``, p.pos, `narrow it first: switch (x.${info.unionInfo.tag}) { case ${JSON.stringify([...info.unionInfo.variants.keys()][0])}: ... }`);
  if (!info || info.isTrait || info.enumInfo || info.unionInfo || !isKnown(t))
    fail(`cannot destructure a value of type \`${renderType(t)}\` with { ... }`, p.pos, "{ x, y } works on interfaces and classes with fields");
  return p.props.map(b => {
    const field = info.fields.get(b.key);
    if (!field) fail(`\`${info.name}\` has no field \`${b.key}\``, b.pos, `fields of ${info.name}: ${[...info.fields.keys()].join(", ") || "(none)"}`);
    if (ctx.currentClass?.name !== info.name && info.privateMembers.has(b.key)) fail("access to a private member: " + info.name + "." + b.key, b.pos);
    if (field.boxedLink) fail("cannot destructure a recursive link", b.pos, "read the field directly");
    return [b, fieldType(t, b.key, ctx)];
  });
}

export interface RustPattern {
  code: string;
  bindings: [Binding, VarInfo][];
}

/**
 * Rust pattern binding `p` against a value of type `t`.
 * `borrowed`: the value is only borrowed (a reference or a place used later): Copy parts are
 * copied, the others bound with `ref` (and read through the reference). Otherwise they are moved.
 */
export function rustPattern(p: BindingPattern, t: Ty, borrowed: boolean, mutable: boolean, ctx: Ctx): RustPattern {
  const types = new Map(patternTypes(p, t, ctx));
  const bindings: [Binding, VarInfo][] = [];
  const bind = (b: Binding): string => {
    const bty = types.get(b)!;
    const rn = rustName(b.name);
    const mutated = mutable && ctx.mutated.has(b);
    const byRef = borrowed && !isCopy(bty);
    if (byRef && mutated) {
      fail(`\`${b.name}\` is modified, but it is read from a value that stays in use`, b.pos,
`copy it first: let x = ${b.name}; then modify x`);
    }
    bindings.push([b, { rustName: rn, ty: bty, mutable, mode: byRef ? "ref" : undefined }]);
    return (byRef ? "ref " : mutated ? "mut " : "") + rn;
  };
  if (p.kind === "ArrayPattern") {
    const elems = p.elems.map(b => (b ? bind(b) : "_"));
    if (t.name === "Tuple") while (elems.length < t.args.length) elems.push("_");
    return { code: `(${elems.join(", ")}${elems.length === 1 ? "," : ""})`, bindings };
  }
  const info = ctx.types.get(t.name)!;
  const fields = p.props.map(b => {
    const code = bind(b);
    const field = rustName(b.key);
    return code.replace(/^(ref |mut )/, "") === field ? code : `${field}: ${code}`;
  });
  if (p.props.length < info.fields.size) fields.push("..");
  return { code: fields.length ? `${info.name} { ${fields.join(", ")} }` : info.name, bindings };
}

/** `for (const [a, b] of rows)` over an array of arrays → `for (a, b) in rows.iter().map(|row| (row[0], row[1].as_str()))`. */
export function rowHeader(s: ForOfStmt, p: BindingPattern & { kind: "ArrayPattern" }, source: IterSource, iter: string, ctx: Ctx): string {
  const names: string[] = [], reads: string[] = [];
  const item = source.item.args[0] ?? UNKNOWN, copy = isCopy(item);
  p.elems.forEach((b, i) => {
    if (!b) return;
    if (s.mutable && ctx.mutated.has(b) && !copy) fail(`\`${b.name}\` is modified, but it is read from the array`, b.pos, `copy it first: let x = ${b.name}; then modify x`);
    names.push((s.mutable && ctx.mutated.has(b) ? "mut " : "") + rustName(b.name));
    reads.push(copy ? `row[${i}]` : item.name === "String" ? `row[${i}].as_str()` : item.trait ? `row[${i}].as_ref()` : `&row[${i}]`);
    ctx.declare(b.name, { rustName: rustName(b.name), ty: item, mutable: s.mutable, mode: copy ? undefined : "ref" });
  });
  const tuple = (parts: string[]) => parts.length === 1 ? parts[0]! : `(${parts.join(", ")})`;
  return `for ${tuple(names)} in ${iter}.map(|row| ${tuple(reads)})`;
}
