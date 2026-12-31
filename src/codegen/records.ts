// Records: `Record<string, T>` and `{ [key: string]: T }`, the objects that a program fills
// key by key, and Object.keys / values / entries / assign on records and interfaces.
//   const errors: Record<string, string> = {};   → let mut errors = crate::RustTsRecord::new();
//   errors[field] = "tooLong";                   → errors.set(field.to_string(), String::from("tooLong"));
//   errors[field] ?? ""                          → match errors.get(field).cloned() { ... }   (a T | undefined, as JavaScript reads it)
//   "id" in errors, delete errors.id             → errors.has("id"), errors.remove("id")
//   Object.keys(errors), Object.entries(counts)  → errors.keys(), counts.entries()
//   Object.keys(user)                            → the names of the fields of the interface that are set
// The keys iterate as in JavaScript: the integer keys first ("2" before "10"), in increasing
// order, then the others in their order of insertion. The runtime is `rust_ts/record.rs`.

import type { AssignExpr, BinaryExpr, CallExpr, Expr, ObjectExpr } from "../ast.js";
import { fail, rustName, type Ctx, type FieldInfo, type FnSig } from "./context.js";
import { ATOM, emitExpr, emitOwned, inferType, rustStringLiteral, wrap } from "./expr.js";
import { regexText } from "./regex.js";
import { emitErrorAssign } from "./errorFields.js";
import { ERROR, RECORD, STRING, UNIT, isCopy, isKnown, isString, renderType, ty, type Ty } from "./types.js";

export const isRecord = (t: Ty): boolean => t.name === RECORD;
const valueOf = (t: Ty): Ty => t.args[0] ?? ty("_");

/** The key of `r[key]` or `r.key`, when `r` is a record. */
function access(e: Expr, ctx: Ctx): { record: Expr; key: Expr | string; value: Ty } | undefined {
  if (e.kind !== "IndexExpr" && e.kind !== "MemberExpr") return undefined;
  const t = inferType(e.object, ctx);
  if (!isRecord(t)) return undefined;
  if (e.kind === "MemberExpr") return { record: e.object, key: e.property, value: valueOf(t) };
  const k = inferType(e.index, ctx);
  if (isKnown(k) && !isString(k)) fail(`the keys of a Record are strings, not \`${renderType(k)}\``, e.index.pos, "use a template: `${n}`");
  return { record: e.object, key: e.index, value: valueOf(t) };
}

/** The key as a &str. */
function keyText(key: Expr | string, ctx: Ctx): string {
  return typeof key === "string" ? rustStringLiteral(key) : regexText(key, ctx);
}

/** The key as a String. */
function keyOwned(key: Expr | string, ctx: Ctx): string {
  return typeof key === "string" ? `String::from(${rustStringLiteral(key)})` : emitOwned(key, ctx, STRING);
}

/** `r[key]`: the value, absent when the record has no such key. */
export function recordReadType(e: Expr, ctx: Ctx): Ty | undefined {
  const a = access(e, ctx);
  return a ? ty("Option", a.value) : undefined;
}

export function emitRecordRead(e: Expr, ctx: Ctx): string | undefined {
  const a = access(e, ctx);
  if (!a) return undefined;
  return `${wrap(a.record, ctx, ATOM)}.get(${keyText(a.key, ctx)}).${isCopy(a.value) ? "copied" : "cloned"}()`;
}

/** `r[key] = value`. */
export function emitRecordWrite(e: AssignExpr, ctx: Ctx): string | undefined {
  const a = access(e.target, ctx);
  if (!a) return undefined;
  if (e.op !== "=") fail(`\`${e.op}\` on a key of a Record is not supported`, e.pos, "r[key] = (r[key] ?? 0) + 1");
  return `${wrap(a.record, ctx, ATOM)}.set(${keyOwned(a.key, ctx)}, ${emitOwned(e.value, ctx, a.value)})`;
}

/** `delete r[key]`, `delete user.nickname`. */
export function emitDelete(e: Expr, ctx: Ctx, statement = false): string | undefined {
  if (e.kind !== "UnaryExpr" || e.op !== "delete") return undefined;
  const a = access(e.operand, ctx);
  if (a) return `${wrap(a.record, ctx, ATOM)}.remove(${keyText(a.key, ctx)})`;
  const target = e.operand;
  if (target.kind === "MemberExpr") {
    const field = fieldsOf(inferType(target.object, ctx), ctx)?.get(target.property);
    const clear = `${wrap(target.object, ctx, ATOM)}.${rustName(target.property)} = None`;
    if (field?.optional) return statement ? clear : `{\n    ${clear};\n    true\n}`;
    if (field) fail(`\`${target.property}\` is a required field: delete removes only an optional one`, e.pos);
  }
  return fail("delete removes a key of a Record or an optional field", e.pos);
}

/** `delete r[key];` as a statement: its result is not read. */
export function emitStatementDelete(e: Expr, ctx: Ctx): string {
  return emitDelete(e, ctx, true)!;
}

/** The record or the object that `delete` modifies, for the analysis of ownership. */
export function deleted(e: Expr): Expr | undefined {
  return e.kind === "UnaryExpr" && e.op === "delete" ? e.operand : undefined;
}

function fieldsOf(t: Ty, ctx: Ctx): Map<string, FieldInfo> | undefined {
  const info = ctx.types.get(t.name);
  return info && !info.enumInfo && !info.unionInfo && !info.isTrait ? info.fields : undefined;
}

/** `key in r`, `"nickname" in user`. */
export function emitIn(e: BinaryExpr, ctx: Ctx): string | undefined {
  if (e.op !== "in") return undefined;
  const t = inferType(e.right, ctx);
  const k = inferType(e.left, ctx);
  if (isKnown(k) && !isString(k)) fail(`the key of \`in\` is a string, not \`${renderType(k)}\``, e.left.pos);
  if (isRecord(t)) return `${wrap(e.right, ctx, ATOM)}.has(${regexText(e.left, ctx)})`;
  const fields = fieldsOf(t, ctx);
  if (fields) {
    if (e.left.kind !== "Literal" || e.left.litKind !== "string") fail("`in` tests a field named by a literal on an interface", e.left.pos, '"nickname" in user');
    const field = fields.get(String(e.left.value));
    if (!field) return "false";
    return field.optional ? `${wrap(e.right, ctx, ATOM)}.${rustName(String(e.left.value))}.is_some()` : "true";
  }
  return fail(`\`in\` tests a key of a Record or a field of an interface, not of \`${renderType(t)}\``, e.right.pos);
}

/** `{}` or `{ a: 1, b: 2 }` where a record is expected. */
export function emitRecordLiteral(e: ObjectExpr, ctx: Ctx, expected: Ty | undefined): string | undefined {
  if (!expected || !isRecord(expected)) return undefined;
  if (!e.fields.length) return `${RECORD}::new()`;
  const value = valueOf(expected);
  const entries = e.fields.map(f => `(String::from(${rustStringLiteral(f.name)}), ${emitOwned(f.value, ctx, value)})`);
  return `${RECORD}::from([${entries.join(", ")}])`;
}

type ObjectFunction = "keys" | "values" | "entries" | "assign";

function objectFunction(e: CallExpr, ctx: Ctx): ObjectFunction | undefined {
  const c = e.callee;
  if (c.kind !== "MemberExpr" || c.object.kind !== "Identifier" || c.object.name !== "Object" || !ctx.unbound("Object")) return undefined;
  if (c.property === "fromEntries") return undefined; // entries.ts
  if (["keys", "values", "entries", "assign"].includes(c.property)) return c.property as ObjectFunction;
  return fail(`Object.${c.property} is not supported yet`, c.pos, "supported: Object.keys, Object.values, Object.entries, Object.fromEntries and Object.assign");
}

/** The type of the values of an interface, when its fields have one. */
function fieldValueType(t: Ty, fields: Map<string, FieldInfo>, pos: number, name: string): Ty {
  const types = [...fields.values()].map(f => (f.optional ? valueOf(f.ty) : f.ty));
  const first = types[0];
  if (!first || types.some(x => renderType(x) !== renderType(first)))
    fail(`Object.${name} of \`${renderType(t)}\` needs fields of one type`, pos, "Object.keys gives the names of the fields");
  return first!;
}

function objectType(e: CallExpr, name: ObjectFunction, ctx: Ctx): Ty {
  const [arg] = e.args;
  if (name === "assign") return arg ? inferType(arg, ctx) : UNIT;
  if (!arg || e.args.length !== 1) fail(`Object.${name} takes one object`, e.pos);
  const t = inferType(arg!, ctx);
  if (name === "keys") return ty("Vec", STRING);
  const value = isRecord(t) ? valueOf(t) : fieldsOf(t, ctx) ? fieldValueType(t, fieldsOf(t, ctx)!, arg!.pos, name) : ty("_");
  return name === "values" ? ty("Vec", value) : ty("Vec", ty("Tuple", STRING, value));
}

export function objectSig(e: CallExpr, ctx: Ctx): FnSig | undefined {
  const name = objectFunction(e, ctx);
  return name ? { params: [], ret: objectType(e, name, ctx) } : undefined;
}

/** The arguments of Object.assign: the target is modified, the sources are read. */
export function assignedTarget(e: CallExpr, ctx: Ctx): { target: Expr; sources: Expr[] } | undefined {
  if (objectFunction(e, ctx) !== "assign") return undefined;
  const [target, ...sources] = e.args;
  return target ? { target, sources } : undefined;
}

export function emitObjectCall(e: CallExpr, ctx: Ctx): string | undefined {
  const name = objectFunction(e, ctx);
  if (!name) return undefined;
  // Object.assign(new Error(message), { status }): errorFields.ts.
  if (name === "assign" && e.args[0]?.kind === "NewExpr" && inferType(e.args[0], ctx).name === ERROR.name) return emitErrorAssign(e, ctx);
  if (name === "assign") return emitAssignCall(e, ctx);
  const arg = e.args[0]!;
  const t = inferType(arg, ctx);
  objectType(e, name, ctx);
  if (isRecord(t)) return `${wrap(arg, ctx, ATOM)}.${name}()`;
  const fields = fieldsOf(t, ctx);
  if (!fields) {
    if (isKnown(t)) fail(`Object.${name} reads a Record or an interface, not \`${renderType(t)}\``, arg.pos);
    return fail(`Object.${name} needs a value of a known type`, arg.pos);
  }
  // The fields that are set, in their order of declaration.
  const object = wrap(arg, ctx, ATOM);
  const item = (field: string, info: FieldInfo, value: string): string => {
    const key = `String::from(${rustStringLiteral(field)})`;
    const copied = isCopy(info.optional ? valueOf(info.ty) : info.ty) ? value : `${value}.clone()`;
    return name === "keys" ? key : name === "values" ? copied : `(${key}, ${copied})`;
  };
  const entries = [...fields.entries()];
  if (!entries.some(([, f]) => f.optional))
    return `vec![${entries.map(([field, info]) => item(field, info, `${object}.${rustName(field)}`)).join(", ")}]`;
  const lines = ["{", `    let object = &${object};`, "    let mut items = Vec::new();"];
  for (const [field, info] of entries) {
    const place = `object.${rustName(field)}`;
    lines.push(info.optional && name === "keys"
      ? `    if ${place}.is_some() { items.push(${item(field, info, place)}); }`
      : info.optional
      ? `    if let Some(value) = &${place} { items.push(${item(field, info, isCopy(valueOf(info.ty)) ? "*value" : "value")}); }`
      : `    items.push(${item(field, info, place)});`);
  }
  return [...lines, "    items", "}"].join("\n");
}

/** `Object.assign(target, { a: 1 }, other)`: the fields or keys of each source, in order. */
function emitAssignCall(e: CallExpr, ctx: Ctx): string {
  const [target, ...sources] = e.args;
  if (!target || !sources.length) fail("Object.assign takes a target and sources", e.pos);
  if (target!.kind === "ObjectExpr" || target!.kind === "NewExpr")
    fail("Object.assign into a new object is not supported yet", target!.pos, "use a spread: { ...a, ...b }");
  const t = inferType(target!, ctx);
  const place = emitExpr(target!, ctx);
  const lines: string[] = [];
  for (const source of sources) {
    if (isRecord(t)) {
      if (source.kind === "ObjectExpr") {
        for (const f of source.fields) lines.push(`${place}.set(String::from(${rustStringLiteral(f.name)}), ${emitOwned(f.value, ctx, valueOf(t))});`);
      } else if (isRecord(inferType(source, ctx))) {
        lines.push(`for (key, value) in ${wrap(source, ctx, ATOM)}.entries() { ${place}.set(key, value); }`);
      } else fail(`Object.assign into a Record takes objects or Records`, source.pos);
      continue;
    }
    const fields = fieldsOf(t, ctx);
    if (!fields) return fail(`Object.assign modifies a Record or an interface, not \`${renderType(t)}\``, target!.pos);
    if (source.kind !== "ObjectExpr") fail("the sources of Object.assign into an interface are object literals", source.pos, "Object.assign(user, { name, email })");
    for (const f of (source as ObjectExpr).fields) {
      const field = fields.get(f.name);
      if (!field) fail(`unknown field: ${renderType(t)}.${f.name}`, f.pos, "available fields: " + [...fields.keys()].join(", "));
      lines.push(`${place}.${rustName(f.name)} = ${emitOwned(f.value, ctx, field!.ty)};`);
    }
  }
  if (ctx.discarded !== e) fail("the result of Object.assign is not supported yet", e.pos, "call it as a statement, then read the target");
  return `{\n${lines.map(l => "    " + l).join("\n")}\n}`;
}

/** `Object.keys(r).length` → `r.len() as i32`: no list is built. */
export function emitKeyCount(e: Expr, ctx: Ctx): string | undefined {
  if (e.kind !== "MemberExpr" || e.property !== "length" || e.object.kind !== "CallExpr") return undefined;
  const call = e.object;
  const name = objectFunction(call, ctx);
  if (!name || name === "assign" || call.args.length !== 1) return undefined;
  const t = inferType(call.args[0]!, ctx);
  return isRecord(t) ? `${wrap(call.args[0]!, ctx, ATOM)}.len() as i32` : undefined;
}

const RECORD_RUNTIME = String.raw`
use std::collections::{BTreeMap, HashMap};

/// An object of JavaScript used as a dictionary: its integer keys ("0", "17") iterate first,
/// in increasing order, then the other keys in their order of insertion.
#[derive(Clone, PartialEq, Default)]
pub struct RustTsRecord<T> {
    indexes: BTreeMap<u32, T>,
    names: Vec<Option<(String, T)>>,
    positions: HashMap<String, usize>,
}

/// "0" or a number without a leading zero below 2^32 - 1: an index of an array.
fn record_index(key: &str) -> Option<u32> {
    let b = key.as_bytes();
    if b.is_empty() || b.len() > 10 || (b[0] == b'0' && b.len() > 1) || !b.iter().all(u8::is_ascii_digit) { return None; }
    key.parse::<u64>().ok().filter(|&n| n < u32::MAX as u64).map(|n| n as u32)
}

#[allow(dead_code)]
impl<T> RustTsRecord<T> {
    pub fn new() -> Self {
        RustTsRecord { indexes: BTreeMap::new(), names: Vec::new(), positions: HashMap::new() }
    }

    pub fn get(&self, key: &str) -> Option<&T> {
        match record_index(key) {
            Some(i) => self.indexes.get(&i),
            None => self.positions.get(key).and_then(|&p| self.names[p].as_ref()).map(|(_, value)| value),
        }
    }

    pub fn has(&self, key: &str) -> bool {
        self.get(key).is_some()
    }

    pub fn set(&mut self, key: String, value: T) {
        if let Some(i) = record_index(&key) {
            self.indexes.insert(i, value);
        } else if let Some(&p) = self.positions.get(&key) {
            self.names[p] = Some((key, value));
        } else {
            self.positions.insert(key.clone(), self.names.len());
            self.names.push(Some((key, value)));
        }
    }

    pub fn remove(&mut self, key: &str) -> bool {
        match record_index(key) {
            Some(i) => { self.indexes.remove(&i); }
            None => {
                if let Some(p) = self.positions.remove(key) {
                    self.names[p] = None;
                    // Keep the list short when most of it was removed.
                    if self.names.len() > 32 && self.positions.len() * 2 < self.names.len() {
                        self.names.retain(Option::is_some);
                        for (p, entry) in self.names.iter().enumerate() {
                            self.positions.insert(entry.as_ref().unwrap().0.clone(), p);
                        }
                    }
                }
            }
        }
        true
    }

    pub fn len(&self) -> usize {
        self.indexes.len() + self.positions.len()
    }

    /// The keys and values in the order of JavaScript.
    pub fn iter(&self) -> impl Iterator<Item = (std::borrow::Cow<'_, str>, &T)> {
        self.indexes.iter().map(|(i, value)| (std::borrow::Cow::Owned(i.to_string()), value))
            .chain(self.names.iter().flatten().map(|(key, value)| (std::borrow::Cow::Borrowed(key.as_str()), value)))
    }

    pub fn keys(&self) -> Vec<String> {
        self.iter().map(|(key, _)| key.into_owned()).collect()
    }
}

#[allow(dead_code)]
impl<T: Clone> RustTsRecord<T> {
    pub fn values(&self) -> Vec<T> {
        self.iter().map(|(_, value)| value.clone()).collect()
    }

    pub fn entries(&self) -> Vec<(String, T)> {
        self.iter().map(|(key, value)| (key.into_owned(), value.clone())).collect()
    }
}

impl<T, const N: usize> From<[(String, T); N]> for RustTsRecord<T> {
    fn from(entries: [(String, T); N]) -> Self {
        let mut record = RustTsRecord::new();
        for (key, value) in entries { record.set(key, value); }
        record
    }
}

impl<T: std::fmt::Debug> std::fmt::Debug for RustTsRecord<T> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_map().entries(self.iter()).finish()
    }
}
`;

/** Object.fromEntries (entries.ts). */
const RECORD_ENTRIES = String.raw`
impl<T> std::iter::FromIterator<(String, T)> for RustTsRecord<T> {
    fn from_iter<I: IntoIterator<Item = (String, T)>>(entries: I) -> Self {
        let mut record = RustTsRecord::new();
        for (key, value) in entries { record.set(key, value); }
        record
    }
}
`;

const RECORD_SERDE = String.raw`
impl<T: serde::Serialize> serde::Serialize for RustTsRecord<T> {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeMap;
        let mut map = serializer.serialize_map(Some(self.len()))?;
        for (key, value) in self.iter() { map.serialize_entry(key.as_ref(), value)?; }
        map.end()
    }
}

impl<'de, T: serde::Deserialize<'de>> serde::Deserialize<'de> for RustTsRecord<T> {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Entries<T>(std::marker::PhantomData<T>);
        impl<'de, T: serde::Deserialize<'de>> serde::de::Visitor<'de> for Entries<T> {
            type Value = RustTsRecord<T>;
            fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str("an object")
            }
            fn visit_map<A: serde::de::MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
                let mut record = RustTsRecord::new();
                while let Some((key, value)) = map.next_entry::<String, T>()? { record.set(key, value); }
                Ok(record)
            }
        }
        deserializer.deserialize_map(Entries(std::marker::PhantomData))
    }
}
`;

/** `rust_ts/record.rs`, with serde when the program reads or writes JSON. */
export function recordRuntime(rust: string, serde: boolean): string | undefined {
  if (!/\bRustTsRecord\b/.test(rust)) return undefined;
  return RECORD_RUNTIME + (/collect::<crate::RustTsRecord</.test(rust) ? RECORD_ENTRIES : "") + (serde ? RECORD_SERDE : "");
}
