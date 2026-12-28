// The type of a rest property: `const { password, ...safe } = user;` (restProperties.ts).
//
// The rest holds the other fields of the interface. An interface of the program with exactly
// these fields (same names, types and optionality) is its type, so that the rest goes where
// TypeScript accepts it. Otherwise rust-ts declares a struct named after the source and the
// fields left out:
//
//   interface User { id: int; name: string; password: string; }
//   const { password, ...safe } = user;
//   →  struct UserWithoutPassword { id: i32, name: String }
//      let safe = UserWithoutPassword { id: user.id, name: user.name.clone() };
import type { FieldDecl, InterfaceDecl, ObjectSpreadExpr, Program } from "../ast.js";
import { fail, type Ctx, type FieldInfo, type TypeInfo } from "./context.js";
import { inferType } from "./expr.js";
import { isKnown, renderType, ty, UNKNOWN, type Ty } from "./types.js";

/** The structs declared for rest properties, per module, with the type they come from. */
const declared = new WeakMap<Ctx, { decl: InterfaceDecl; source: string }[]>();
const restFields = new WeakSet<object>();

/**
 * The fields of a struct made for a rest property: TypeScript does not report the fields the
 * program never reads, so rustc's dead_code lint is allowed on it.
 */
export function isRestStruct(fields: object): boolean {
  return restFields.has(fields);
}

const pascal = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1);

function sameFields(a: Map<string, FieldInfo>, b: Map<string, FieldInfo>): boolean {
  if (a.size !== b.size) return false;
  for (const [name, f] of a) {
    const g = b.get(name);
    if (!g || !!g.optional !== !!f.optional || renderType(g.ty) !== renderType(f.ty)) return false;
  }
  return true;
}

/** A struct of the program, or one of its imports, that a rest with these fields can be. */
function existing(fields: Map<string, FieldInfo>, ctx: Ctx): TypeInfo | undefined {
  for (const info of ctx.types.values()) {
    if (info.isClass || info.isTrait || info.enumInfo || info.unionInfo || info.typeParams || info.tags?.size || info.nativeType) continue;
    if (sameFields(info.fields, fields)) return info;
  }
  return undefined;
}

/** The type of `{ ...user }` without the fields of the pattern. */
export function restType(e: ObjectSpreadExpr & { omit: string[] }, ctx: Ctx): Ty {
  const part = e.parts[0];
  if (!part || !("spread" in part)) return UNKNOWN;
  const t = inferType(part.spread, ctx);
  if (!isKnown(t)) return UNKNOWN;
  if (t.name === "serde_json::Value") return t;
  const info = ctx.types.get(t.name);
  if (t.name === "Option") fail("the rest of an undefined value", e.pos, "test it first: if (x !== undefined) { ... }");
  if (info?.isClass) fail("rest properties of a class instance are not supported yet", e.pos, "list the fields");
  if (!info || info.isTrait || info.enumInfo || info.unionInfo || info.nativeType)
    fail(`cannot take the rest of a value of type \`${renderType(t)}\``, e.pos, "{ id, ...rest } works on interfaces of fields");
  if (info.typeParams) fail("rest properties of a generic interface are not supported yet", e.pos, "list the fields");
  if (info.tags?.size) fail("rest properties of an interface with tag fields are not supported yet", e.pos, "list the fields");
  if ([...info.fields.values()].some(f => f.boxedLink)) fail("rest properties of a recursive interface are not supported yet", e.pos, "list the fields");
  const fields = new Map([...info.fields].filter(([name]) => !e.omit.includes(name)));
  const found = existing(fields, ctx);
  if (found) return ty(found.name);
  // A new struct, declared beside the interface it comes from.
  const base = info.name + "Without" + e.omit.map(pascal).join("And");
  let name = base;
  for (let i = 2; ctx.types.has(name); i++) name = base + i;
  ctx.types.set(name, { name, isClass: false, isTrait: false, traits: new Set(), privateMembers: new Set(),
    fields, methods: new Map(), ctor: undefined });
  const fieldDecls: FieldDecl[] = [...fields].map(([field, f]) =>
    ({ name: field, type: undefined, optional: !!f.optional, init: undefined, isPrivate: false, pos: e.pos }));
  restFields.add(fieldDecls);
  const list = declared.get(ctx) ?? [];
  list.push({ decl: { kind: "InterfaceDecl", name, fields: fieldDecls, methods: [], exported: false, pos: e.pos }, source: info.name });
  declared.set(ctx, list);
  return ty(name);
}

/** Puts the structs of the rest properties in the program, after the interfaces they come from. */
export function declareRestStructs(program: Program, ctx: Ctx): void {
  for (const { decl, source } of declared.get(ctx) ?? []) {
    if (program.body.includes(decl)) continue;
    const at = program.body.findIndex(s => s.kind === "InterfaceDecl" && s.name === source);
    const first = program.body.findIndex(s => s.kind !== "InterfaceDecl" && s.kind !== "EnumDecl" && s.kind !== "UnionDecl");
    program.body.splice(at >= 0 ? at + 1 : Math.max(first, 0), 0, decl);
  }
}
