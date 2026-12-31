// Object spread: `{ ...user, name }`, `{ ...a, ...b }` and `...(admin && { role })`.
//
// Where an interface is expected, the spread becomes a Rust struct literal: each field comes from
// the last part that gives it, as in JavaScript. `{ ...user, name }` of the same type uses the
// struct update syntax (`User { name, ..user }`); other spreads copy their fields one by one,
// moved or cloned as the ownership pass decided for the spread value. A conditional spread gives
// `if admin { Some(role) } else { None }`, so its fields must be optional unless an earlier part
// gives them. The object literals of res.json build their JSON value in the same order.
import type { Comment, Expr, Identifier, MemberExpr, ObjectExpr, ObjectSpread, ObjectSpreadExpr } from "../ast.js";
import { applyComments } from "./comments.js";
import { fail, rustName, type Ctx, type FieldInfo, type TypeInfo } from "./context.js";
import { emitCondition, isTruthyCondition } from "./truthiness.js";
import { emitExpr, emitFieldValue, emitOwned, inferType, rustStringLiteral, spreadCopy } from "./expr.js";
import { noneTest } from "./optional.js";
import { restType } from "./restStructs.js";
import { BOOL, isCopy, isKnown, renderType, UNKNOWN, type Ty } from "./types.js";

const innerOf = (t: Ty): Ty => t.args[0] ?? UNKNOWN;

type Part = ObjectSpreadExpr["parts"][number];
type Field = ObjectExpr["fields"][number];

const isSpread = (part: Part): part is ObjectSpread => "spread" in part;

/** A field's value so far: its Rust code, the index of the part that gave it, and its comments. */
interface Value {
  code: string;
  index: number;
  /** Evaluating it later, or not at all, changes nothing. */
  pure: boolean;
  /** Evaluated before the struct, in a variable that must be read. */
  hoisted?: boolean;
  comments: Comment[];
}

/** `cond && { a }`, `cond ? { a } : {}`, `cond ? { a } : { b }`. */
interface Conditional {
  test: Expr;
  then: ObjectExpr;
  else?: ObjectExpr;
}

function conditional(e: Expr): Conditional | undefined {
  if (e.kind === "BinaryExpr" && e.op === "&&" && e.right.kind === "ObjectExpr") return { test: e.left, then: e.right };
  if (e.kind === "ConditionalExpr" && e.then.kind === "ObjectExpr" && e.else.kind === "ObjectExpr")
    return { test: e.test, then: e.then, else: e.else };
  return undefined;
}

/** A variable, a chain of fields or an element (`rows[0]`): reading it twice reads the same value. */
function isPlace(e: Expr): boolean {
  if (e.kind === "IndexExpr") return isPlace(e.object) && (e.index.kind === "Literal" || e.index.kind === "Identifier");
  return e.kind === "Identifier" || e.kind === "ThisExpr" || (e.kind === "MemberExpr" && isPlace(e.object));
}

/** No call, no assignment, no await: evaluated later, twice or not at all, it changes nothing. */
function isPure(e: Expr): boolean {
  switch (e.kind) {
    case "Literal": case "Identifier": case "ThisExpr": case "ArrowExpr": return true;
    case "MemberExpr": return isPure(e.object);
    case "TemplateExpr": return e.spans.every(span => isPure(span.expr));
    case "BinaryExpr": return isPure(e.left) && isPure(e.right);
    case "UnaryExpr": return isPure(e.operand);
    case "CastExpr": return isPure(e.value);
    case "ConditionalExpr": return isPure(e.test) && isPure(e.then) && isPure(e.else);
    case "ArrayExpr": return e.items.every(item => isPure(item.value));
    case "ObjectExpr": return e.fields.every(field => isPure(field.value));
    default: return false;
  }
}

function samePlace(a: Expr, b: Expr): boolean {
  if (a.kind === "Identifier" && b.kind === "Identifier") return a.name === b.name;
  if (a.kind === "ThisExpr" && b.kind === "ThisExpr") return true;
  return a.kind === "MemberExpr" && b.kind === "MemberExpr" && a.property === b.property && samePlace(a.object, b.object);
}

/** `x !== undefined`: the place that the condition tests. */
function guarded(test: Expr, ctx: Ctx): Expr | undefined {
  const none = noneTest(test);
  if (!none?.present || !isPlace(none.subject)) return undefined;
  return inferType(none.subject, ctx).name === "Option" ? none.subject : undefined;
}

function checkCondition(test: Expr, ctx: Ctx): void {
  const t = inferType(test, ctx);
  if (t.name === "Option") fail("the condition of a spread must be a boolean", test.pos, "test the value: x !== undefined && { ... }");
  if (isKnown(t) && t.name !== BOOL.name && !isTruthyCondition(test, ctx)) fail("the condition of a spread must be a boolean", test.pos, "x > 0 && { ... }");
}

/** The interface whose fields a spread value gives. */
function spreadType(e: Expr, ctx: Ctx): { ty: Ty; info: TypeInfo } {
  const t = inferType(e, ctx);
  const info = ctx.types.get(t.name);
  if (t.name === "Option") fail("a spread value cannot be undefined", e.pos, "test it first: if (x !== undefined) { ... }");
  if (!isKnown(t) || !info || info.isClass || info.isTrait || info.unionInfo || info.enumInfo || !info.fields.size)
    fail("a spread needs a value of an interface of fields", e.pos, isKnown(t) ? `found ${renderType(t)}` : "give the type of the value");
  if (info.typeParams) fail("a spread of a generic interface is not supported yet", e.pos, "list the fields");
  return { ty: t, info };
}

function member(object: Expr, property: string): MemberExpr {
  return { kind: "MemberExpr", object, property, pos: object.pos };
}

/** `{ ...a, x }` with the fields of `a` and `x`: the type of `a`. Otherwise the enclosing code gives it. */
export function objectSpreadType(e: ObjectSpreadExpr, ctx: Ctx): Ty {
  // const { id, ...rest } = user: a struct of the other fields (restStructs.ts).
  if (e.omit) return restType({ ...e, omit: e.omit }, ctx);
  let found: Ty | undefined;
  for (const part of e.parts) {
    if (!isSpread(part)) continue;
    if (conditional(part.spread)) return UNKNOWN;
    const t = inferType(part.spread, ctx);
    if (!isKnown(t) || (found && renderType(found) !== renderType(t))) return UNKNOWN;
    found = t;
  }
  const info = found && ctx.types.get(found.name);
  if (!found || !info || info.isClass || info.unionInfo || info.typeParams) return UNKNOWN;
  return e.parts.every(part => isSpread(part) || info.fields.has(part.name)) ? found : UNKNOWN;
}

/** The struct literal of an object with spreads, where `expected` is its interface. */
export function emitObjectSpread(e: ObjectSpreadExpr, ctx: Ctx, expected?: Ty): string {
  const source = e.parts[0];
  if (e.omit && source && isSpread(source) && inferType(source.spread, ctx).name === "serde_json::Value") {
    ctx.features.add("json");
    ctx.features.add("orderedJson");
    const keys = e.omit.map(rustStringLiteral).join(", ");
    return `{
    let source = &(${emitExpr(source.spread, ctx)});
    let omitted: &[&str] = &[${keys}];
    let mut rest = serde_json::Map::new();
    match source {
        serde_json::Value::Object(fields) => {
            for (key, value) in fields {
                if !omitted.contains(&key.as_str()) { rest.insert(key.clone(), value.clone()); }
            }
        }
        serde_json::Value::Array(items) => {
            for (i, value) in items.iter().enumerate() {
                let key = i.to_string();
                if !omitted.contains(&key.as_str()) { rest.insert(key, value.clone()); }
            }
        }
        _ => {}
    }
    serde_json::Value::Object(rest)
}`;
  }
  // `const copy = { ...user };`: the type of the spread value.
  if (!expected || !isKnown(expected)) expected = objectSpreadType(e, ctx);
  const info = isKnown(expected) ? ctx.types.get(expected.name) : undefined;
  if (info?.unionInfo)
    fail("a spread in a member of a union is not supported yet", e.pos, "give the type of the member: const circle: Circle = { ...other };");
  if (!info || info.isTrait || info.isClass || info.enumInfo)
    fail("an object literal with a spread needs an interface of fields", e.pos,
      info?.isClass ? `use new ${info.name}(...)` : "give the type: const user: User = { ...other, name };");
  if (info.typeParams) fail("a spread into a generic interface is not supported yet", e.pos, "list the fields");
  if (info.tags?.size) fail("a spread into an interface with tag fields is not supported yet", e.pos, "list the fields");
  if ([...info.fields.values()].some(f => f.boxedLink)) fail("a spread into a recursive interface is not supported yet", e.pos, "list the fields");
  const update = structUpdate(e, info, ctx);
  if (update) return update;
  ctx.pushScope();
  try {
    return buildStruct(e, info, ctx);
  } finally {
    ctx.popScope();
  }
}

/** `{ ...user, name }` of the same type: `User { name, ..user }`, or the value itself for `{ ...user }`. */
function structUpdate(e: ObjectSpreadExpr, info: TypeInfo, ctx: Ctx): string | undefined {
  const [first, ...rest] = e.parts;
  if (!first || !isSpread(first) || conditional(first.spread) || rest.some(isSpread)) return undefined;
  if (e.endComments || e.parts.some(p => p.comments || p.after)) return undefined;
  const explicit = rest as Field[];
  // The base is evaluated after the fields: only a place, or fields without effects, keep the order.
  if (!isPlace(first.spread) && !explicit.every(f => isPure(f.value))) return undefined;
  const t = inferType(first.spread, ctx);
  if (t.name !== info.name) return undefined;
  for (const f of explicit) if (!info.fields.has(f.name)) unknownField(f, info);
  const base = spreadCopy(first.spread, ctx, () => emitOwned(first.spread, ctx, t));
  // A copied base would also copy the fields given after it: copy only the others.
  if (base.endsWith(".clone()") && explicit.some(f => !isCopy(info.fields.get(f.name)!.ty))) return undefined;
  if (!explicit.length) return base;
  const fields = explicit.map(f => {
    const value = emitFieldValue(f.value, info.fields.get(f.name)!, `${info.name}.${f.name}`, ctx);
    const name = rustName(f.name);
    return name === value ? name : `${name}: ${value}`;
  });
  return `${info.name} { ${fields.join(", ")}, ..${base} }`;
}

function unknownField(f: Field, info: TypeInfo): never {
  return fail(`unknown field: ${info.name}.${f.name}`, f.pos, "available fields: " + [...info.fields.keys()].join(", "));
}

function buildStruct(e: ObjectSpreadExpr, info: TypeInfo, ctx: Ctx): string {
  const label = info.name;
  const values = new Map<string, Value>();
  const lets: string[] = [];
  const target = (name: string, pos: number, owner?: string): FieldInfo => {
    const field = info.fields.get(name);
    if (!field) {
      if (owner) fail(`\`${name}\` of \`${owner}\` is not a field of \`${label}\``, pos,
        `Node.js would keep it in the object: add it to ${label}, or list the fields`);
      fail(`unknown field: ${label}.${name}`, pos, "available fields: " + [...info.fields.keys()].join(", "));
    }
    return field;
  };
  // Evaluates the values given so far before what comes next: they keep the order of the source.
  const hoist = (): void => {
    for (const [name, value] of values) {
      if (value.pure) continue;
      const temp = ctx.freshName(rustName(name));
      ctx.declare(temp, { rustName: temp, ty: info.fields.get(name)!.ty, mutable: false });
      lets.push(`let ${temp} = ${value.code};`);
      values.set(name, { ...value, code: temp, pure: true, hoisted: true });
    }
  };
  const set = (name: string, value: Value, pos: number): void => {
    const old = values.get(name);
    if (old && (!old.pure || old.hoisted)) fail(`the value of \`${name}\` is replaced by the part after it`, pos, "remove it, or give it after the spread");
    values.set(name, { ...value, comments: [...(old?.comments ?? []), ...value.comments] });
  };
  // The earlier value, read once more by a later part: evaluated first if it has effects.
  const previous = (name: string): string | undefined => {
    if (values.get(name)?.pure === false) hoist();
    return values.get(name)?.code;
  };
  e.parts.forEach((part, index) => {
    const comments = [...(part.comments ?? []), ...(part.after ?? [])];
    if (!isSpread(part)) {
      const field = target(part.name, part.pos);
      set(part.name, { code: emitFieldValue(part.value, field, `${label}.${part.name}`, ctx), index, pure: isPure(part.value), comments }, part.pos);
      return;
    }
    const cond = conditional(part.spread);
    if (cond) return spreadConditional(cond, index, comments);
    const { ty: sourceTy, info: source } = spreadType(part.spread, ctx);
    let object = part.spread;
    if (!isPlace(object)) {
      hoist();
      const temp = ctx.freshName(rustName(source.name.replace(/^[A-Z]/, c => c.toLowerCase())));
      lets.push(`let ${temp} = ${spreadCopy(object, ctx, () => emitOwned(object, ctx, sourceTy))};`);
      ctx.declare(temp, { rustName: temp, ty: sourceTy, mutable: false });
      object = { kind: "Identifier", name: temp, pos: object.pos } satisfies Identifier;
    }
    let first = true;
    for (const [name, field] of source.fields) {
      if (e.omit?.includes(name)) continue;
      const goal = target(name, part.pos, source.name);
      const read = member(object, name);
      const old = values.get(name);
      if (old && (!old.pure || old.hoisted) && !field.optional)
        fail(`the value of \`${name}\` is replaced by the spread after it`, part.pos, "remove it, or give it after the spread");
      const prev = field.optional ? previous(name) : undefined;
      let code: string;
      if (prev !== undefined) {
        // An optional field may be missing: the earlier value stays, as in JavaScript.
        const given = goal.optional ? field.ty : innerOf(field.ty);
        if (renderType(given) !== renderType(goal.ty))
          fail(`mismatched types for ${label}.${name}: expected ${renderType(goal.ty)}, found ${renderType(given)}`, part.pos);
        code = `${emitOwned(read, ctx, field.ty)}.${goal.optional ? "or" : "unwrap_or"}(${prev})`;
      } else {
        code = emitFieldValue(read, goal, `${label}.${name}`, ctx);
      }
      const kept = values.get(name)?.comments ?? [];
      values.set(name, { code, index, pure: true, comments: first ? [...kept, ...comments] : kept });
      first = false;
    }
  });
  function spreadConditional(cond: Conditional, index: number, comments: Comment[]): void {
    checkCondition(cond.test, ctx);
    const names = [...new Set([...cond.then.fields, ...(cond.else?.fields ?? [])].map(f => f.name))];
    const guard = guarded(cond.test, ctx);
    let test = emitCondition(cond.test, ctx);
    if (names.length > 1 && !isPure(cond.test)) {
      hoist();
      const temp = ctx.freshName("condition");
      lets.push(`let ${temp} = ${test};`);
      test = temp;
    }
    names.forEach((name, i) => {
      const field = target(name, cond.test.pos);
      const prev = previous(name);
      const fallback = prev ?? (field.optional ? "None" : fail(`missing required field: ${label}.${name}`, cond.test.pos,
        `give ${name} before the spread, or make it optional: ${name}?: ...`));
      const branch = (object: ObjectExpr | undefined) => {
        const f = object?.fields.find(x => x.name === name);
        return f ? emitFieldValue(f.value, field, `${label}.${name}`, ctx) : fallback;
      };
      const only = cond.then.fields.find(f => f.name === name);
      // ...(x !== undefined && { x }): the optional value itself.
      const code = guard && only && !cond.else && prev === undefined && samePlace(only.value, guard)
        ? emitFieldValue(only.value, field, `${label}.${name}`, ctx)
        : `if ${test} { ${branch(cond.then)} } else { ${branch(cond.else)} }`;
      values.set(name, { code, index, pure: true, comments: i === 0 ? comments : [] });
    });
  }
  for (const [name, field] of info.fields) {
    if (values.has(name)) continue;
    if (!field.optional) fail(`missing required field: ${label}.${name}`, e.pos, `add ${name}: ...`);
    values.set(name, { code: "None", index: e.parts.length, pure: true, comments: [] });
  }
  // Rust evaluates the fields in the order they are written: the order of the parts.
  const entries = [...values].sort((a, b) => a[1].index - b[1].index).map(([name, value]) => {
    const rust = rustName(name);
    return { code: rust === value.code ? rust : `${rust}: ${value.code}`, comments: value.comments };
  });
  let struct: string;
  if (!e.endComments && entries.every(x => !x.comments.length && !x.code.includes("\n"))) {
    struct = `${label} { ${entries.map(x => x.code).join(", ")} }`;
  } else {
    const lines = [label + " {"];
    for (const entry of entries) {
      applyComments(lines, entry.comments, { pad: "    " });
      lines.push(indent(entry.code) + ",");
    }
    applyComments(lines, e.endComments, { pad: "    " });
    struct = [...lines, "}"].join("\n");
  }
  return lets.length ? "{\n" + indent([...lets, struct].join("\n")) + "\n}" : struct;
}

const indent = (code: string): string => code.split("\n").map(l => (l ? "    " + l : l)).join("\n");

/**
 * The JSON value of an object with spreads, as res.json sends it. Without conditions nor fields
 * given twice, a json! literal (`{ "id": user.id, "token": token }`); otherwise a block that
 * inserts the keys in order, which keeps the place of a key given again, as in JavaScript.
 */
export function jsonObjectSpread(e: ObjectSpreadExpr, ctx: Ctx, json: (e: Expr) => string): { literal?: string; block?: string } {
  ctx.pushScope();
  try {
    return jsonParts(e, ctx, json);
  } finally {
    ctx.popScope();
  }
}

function jsonParts(e: ObjectSpreadExpr, ctx: Ctx, json: (e: Expr) => string): { literal?: string; block?: string } {
  // Each key at its first place, with its last value, when the values replaced have no effect.
  const keys = new Map<string, Expr>();
  let literal = true;
  for (const part of e.parts) {
    const given: [string, Expr][] | undefined = !isSpread(part) ? [[part.name, part.value]]
      : conditional(part.spread) || !isPlace(part.spread) ? undefined
      : [...spreadType(part.spread, ctx).info.fields.keys()].map(n => [n, member(part.spread, n)]);
    if (!given) literal = false;
    for (const [name, value] of given ?? []) {
      const old = keys.get(name);
      if (old && !(isPure(old) && isPure(value))) literal = false;
      keys.set(name, value);
    }
  }
  const key = (name: string) => JSON.stringify(name);
  if (literal) {
    const entries = [...keys].map(([name, value]) => `${key(name)}: ${json(value)}`);
    return { literal: entries.length ? `{ ${entries.join(", ")} }` : "{}" };
  }
  const object = ctx.freshName("object");
  const lead: Field[] = [];
  let i = 0;
  for (; i < e.parts.length && !isSpread(e.parts[i]!); i++) lead.push(e.parts[i] as Field);
  const lines = [`let mut ${object} = serde_json::json!({${lead.length ? " " + lead.map(f => `${key(f.name)}: ${json(f.value)}`).join(", ") + " " : ""}});`];
  const insert = (name: string, value: Expr) => {
    const code = json(value);
    return `${object}[${key(name)}] = serde_json::json!(${/^\([^()]*\)$/.test(code) ? code.slice(1, -1) : code});`;
  };
  for (const part of e.parts.slice(i)) {
    applyComments(lines, part.comments);
    if (!isSpread(part)) {
      lines.push(insert(part.name, part.value));
      continue;
    }
    const cond = conditional(part.spread);
    if (!cond) {
      const { ty, info } = spreadType(part.spread, ctx);
      let source = part.spread;
      if (!isPlace(source)) {
        const temp = ctx.freshName(rustName(info.name.replace(/^[A-Z]/, c => c.toLowerCase())));
        lines.push(`let ${temp} = ${spreadCopy(source, ctx, () => emitOwned(source, ctx, ty))};`);
        ctx.declare(temp, { rustName: temp, ty, mutable: false });
        source = { kind: "Identifier", name: temp, pos: source.pos } satisfies Identifier;
      }
      for (const name of info.fields.keys()) lines.push(insert(name, member(source, name)));
      continue;
    }
    checkCondition(cond.test, ctx);
    const guard = guarded(cond.test, ctx);
    const branch = (fields: Field[]) => fields.map(f => insert(f.name, f.value));
    if (guard) {
      // ...(x !== undefined && { x }): `if let Some(x) = &x`, the value sent without its Option.
      // A variable is narrowed in place (`if let Some(details) = &details`); a field gets a name.
      const inner = innerOf(inferType(guard, ctx));
      const variable = guard.kind === "Identifier" ? ctx.lookup(guard.name) : undefined;
      const bound = variable?.rustName ?? ctx.freshName(rustName(guard.kind === "MemberExpr" ? guard.property : "value"));
      const code = emitExpr(guard, ctx);
      ctx.pushScope();
      ctx.declare(guard.kind === "Identifier" ? guard.name : bound, { rustName: bound, ty: inner, mutable: false, mode: "ref" });
      const ident: Identifier = guard.kind === "Identifier" ? guard : { kind: "Identifier", name: bound, pos: guard.pos };
      const then = cond.then.fields.map(f => insert(f.name, samePlace(f.value, guard) ? ident : f.value));
      ctx.popScope();
      lines.push(`if let Some(${bound}) = &${code} {`, ...then.map(indent));
    } else {
      lines.push(`if ${emitCondition(cond.test, ctx)} {`, ...branch(cond.then.fields).map(indent));
    }
    if (cond.else?.fields.length) lines.push("} else {", ...branch(cond.else.fields).map(indent));
    lines.push("}");
  }
  applyComments(lines, e.endComments);
  lines.push(object);
  return { block: "{\n" + indent(lines.join("\n")) + "\n}" };
}
