// The value of a key of a Record, changed where it is:
//
//   groups[key]!.push(x)          → groups.get_mut(&key).expect(...).push(x)
//   groups[key].push(x)           → the same: TypeScript gives T to r[key], and JavaScript throws without the key
//   counts[key] += n              → *counts.get_mut(&key).expect(...) += n
//   (groups[key] ??= []).push(x)  → groups.or_insert(&key, vec![]).push(x)
//   (this.tags ??= []).push(x)    → self.tags.get_or_insert_with(|| vec![]).push(x)
import type { AssignExpr, BinaryExpr, Expr } from "../ast.js";
import { isNonNull, nonNullTarget } from "../nonNull.js";
import { fail, type Ctx } from "./context.js";
import { ATOM, emitOwned, inferType, rustStringLiteral, wrap } from "./expr.js";
import { regexText } from "./regex.js";
import { RECORD, isCopy, isFloat, isInt, isKnown, isString, renderType, ty, type Ty } from "./types.js";

export const isRecord = (t: Ty): boolean => t.name === RECORD;
export const valueOf = (t: Ty): Ty => t.args[0] ?? ty("_");

/** The key of `r[key]` or `r.key`, when `r` is a record. */
export function recordAccess(e: Expr, ctx: Ctx): { record: Expr; key: Expr | string; value: Ty } | undefined {
  if (e.kind !== "IndexExpr" && e.kind !== "MemberExpr") return undefined;
  const t = inferType(e.object, ctx);
  if (!isRecord(t)) return undefined;
  if (e.kind === "MemberExpr") return { record: e.object, key: e.property, value: valueOf(t) };
  const k = inferType(e.index, ctx);
  if (isKnown(k) && !isString(k)) fail(`the keys of a Record are strings, not \`${renderType(k)}\``, e.index.pos, "use a template: `${n}`");
  return { record: e.object, key: e.index, value: valueOf(t) };
}

/** The key as a &str. */
export function recordKey(key: Expr | string, ctx: Ctx): string {
  return typeof key === "string" ? rustStringLiteral(key) : regexText(key, ctx);
}

type Link = Expr & { kind: "MemberExpr" | "IndexExpr" };
type Cast = Expr & { kind: "CastExpr" };

export const NO_KEY = '.expect("TypeError: the Record has no such key")';
const asserted = new WeakSet<Expr>();
/** `r[key].name`, without the `!`: the message names the key. */
export const isRecordAssertion = (e: Expr): boolean => asserted.has(e);

/** Links whose object is known to be something else: the type is asked once. */
const others = new WeakSet<Expr>();

function isValue(e: Expr, ctx: Ctx): e is Link {
  if ((e.kind !== "MemberExpr" && e.kind !== "IndexExpr") || others.has(e)) return false;
  const t = inferType(e.object, ctx);
  if (isRecord(t)) return true;
  if (isKnown(t) && t.name !== "Option") others.add(e);
  return false;
}

function assertion(value: Expr): Cast {
  const cast: Cast = { kind: "CastExpr", value, target: nonNullTarget(value.pos), pos: value.pos };
  asserted.add(cast);
  return cast;
}

/** `r[key].name`, `r[key][0]`, `r[key].push(x)`: the value of the key is asserted, once. */
export function assertRecordValue(e: Expr, ctx: Ctx): void {
  if ((e.kind !== "MemberExpr" && e.kind !== "IndexExpr") || e.optional || (e.kind === "MemberExpr" && e.nonNull)) return;
  if (isValue(e.object, ctx)) e.object = assertion(e.object);
}

/** `r[key] += n` → `r[key] = r[key]! + n`, before the analysis of ownership. */
export function lowerRecordUpdate(e: AssignExpr, ctx: Ctx): void {
  if (e.op === "=") return;
  assertRecordValue(e.target, ctx);
  if (!isValue(e.target, ctx)) return;
  e.value = { kind: "BinaryExpr", op: e.op.slice(0, -1), left: assertion(e.target), right: e.value, pos: e.pos };
  e.op = "=";
  delete e.postfix;
}

/** `r[key] = r[key]! + n`, where n is a number: one search of the key. */
export function emitRecordUpdate(e: AssignExpr, value: Ty, ctx: Ctx): string | undefined {
  const sum = e.value;
  if (sum.kind !== "BinaryExpr" || !["+", "-", "*"].includes(sum.op) || !isRecordAssertion(sum.left) || (sum.left as Cast).value !== e.target) return undefined;
  if (!isInt(value) && !isFloat(value)) return undefined;
  const by = sum.right;
  if (by.kind !== "Literal" && !(by.kind === "Identifier" && inferType(by, ctx).name === value.name)) return undefined;
  return `*${emitRecordPlace(e.target, ctx)}${NO_KEY} ${sum.op}= ${emitOwned(by, ctx, value)}`;
}

/** The value of a key that can be changed in place: an object, an array... */
export const isRecordPlace = (e: Expr, ctx: Ctx): e is Link => isValue(e, ctx) && !isCopy(recordAccess(e, ctx)!.value);

/** `r.get_mut(key)`: an `Option<&mut T>`. */
export function emitRecordPlace(e: Expr, ctx: Ctx): string {
  const a = recordAccess(e, ctx)!;
  refuseConstant(a.record, ctx);
  return `${wrap(a.record, ctx, ATOM)}.get_mut(${recordKey(a.key, ctx)})`;
}

/** `r.get(key)`: the value, read without a copy. */
export const emitRecordRef = (e: Expr, ctx: Ctx): string | undefined => {
  const a = isRecordPlace(e, ctx) ? recordAccess(e, ctx) : undefined;
  return a && `${wrap(a.record, ctx, ATOM)}.get(${recordKey(a.key, ctx)})`;
};

function refuseConstant(place: Expr, ctx: Ctx): void {
  let root = place;
  while (root.kind === "MemberExpr" || root.kind === "IndexExpr" || isNonNull(root)) root = root.kind === "CastExpr" ? root.value : (root as Link).object;
  const v = root.kind === "Identifier" ? ctx.lookup(root.name) : undefined;
  if (v && !v.mutable) fail(`cannot modify \`${(root as { name: string }).name}\`: it is a constant`, place.pos, `declare it with \`let ${(root as { name: string }).name}\``);
}

// ---------- (place ??= value) ----------

export const isDefaulted = (e: Expr): e is BinaryExpr & { op: "??=" } => e.kind === "BinaryExpr" && e.op === "??=";

export function defaultedType(e: BinaryExpr, ctx: Ctx): Ty {
  const t = inferType(e.left, ctx);
  return t.name === "Option" ? t.args[0]! : t;
}

/** Only read through a part: `(place ??= [])` alone would give a copy of the value. */
export function checkDefaulted(e: BinaryExpr, mode: string | undefined): void {
  if (mode !== "mut" && mode !== "ref") fail("`??=` is a statement in rust-ts", e.pos, "write it on its own line, then read the variable");
}

export function emitDefaulted(e: BinaryExpr, ctx: Ctx): string {
  const t = inferType(e.left, ctx);
  if (t.name !== "Option") return fail("the target of ??= is always set", e.pos, "remove ??=");
  const value = emitOwned(e.right, ctx, t.args[0]!);
  if (isValue(e.left, ctx)) {
    const a = recordAccess(e.left, ctx)!;
    refuseConstant(a.record, ctx);
    return `${wrap(a.record, ctx, ATOM)}.or_insert(${recordKey(a.key, ctx)}, ${value})`;
  }
  refuseConstant(e.left, ctx);
  return `${wrap(e.left, ctx, ATOM)}.get_or_insert_with(|| ${value})`;
}

/** The part of rust_ts/record.rs that changes a value in place, for the programs that do. */
export const RECORD_PLACES = String.raw`
#[allow(dead_code)]
impl<T> RustTsRecord<T> {
    pub fn get_mut(&mut self, key: &str) -> Option<&mut T> {
        match record_index(key) {
            Some(i) => self.indexes.get_mut(&i),
            None => match self.positions.get(key) {
                Some(&p) => self.names[p].as_mut().map(|entry| &mut entry.1),
                None => None,
            },
        }
    }

    /// The value of the key, set first when the record has none.
    pub fn or_insert(&mut self, key: &str, value: T) -> &mut T {
        if let Some(i) = record_index(key) {
            return self.indexes.entry(i).or_insert(value);
        }
        let p = match self.positions.get(key) {
            Some(&p) => p,
            None => {
                self.positions.insert(key.to_string(), self.names.len());
                self.names.push(Some((key.to_string(), value)));
                self.names.len() - 1
            }
        };
        &mut self.names[p].as_mut().unwrap().1
    }
}
`;
