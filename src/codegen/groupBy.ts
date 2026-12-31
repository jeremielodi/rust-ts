// Object.groupBy(list, f) and Map.groupBy(list, f): one pass over the pairs [key, x] (groups.ts).
//
//   {
//       let mut groups = crate::RustTsRecord::new();
//       for (key, value) in users.iter().map(|u| (u.city.clone(), u.clone())) { groups.or_insert(&key, vec![]).push(value); }
//       groups
//   }
import type { CallExpr, Expr } from "../ast.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { elementOf, emitElements } from "./entries.js";
import { RECORD, UNKNOWN, collectionName, isInt, isKnown, isString, renderType, ty, type Ty } from "./types.js";

function pairsOf(e: CallExpr, ctx: Ctx): { map: boolean; pairs: Expr } | undefined {
  const c = e.callee;
  if (c.kind !== "MemberExpr" || c.property !== "groupBy" || c.object.kind !== "Identifier" || !ctx.unbound(c.object.name) || ctx.types.has(c.object.name)) return undefined;
  return e.args[0] && { map: c.object.name === "Map", pairs: e.args[0] };
}

const typesOf = (pairs: Expr, ctx: Ctx): [Ty, Ty] => {
  const item = elementOf(pairs, ctx);
  return item.name === "Tuple" ? [item.args[0] ?? UNKNOWN, item.args[1] ?? UNKNOWN] : [UNKNOWN, UNKNOWN];
};

export function groupBySig(e: CallExpr, ctx: Ctx): FnSig | undefined {
  const call = pairsOf(e, ctx);
  if (!call) return undefined;
  const [key, value] = typesOf(call.pairs, ctx), group = ty("Vec", value);
  return { params: [], ret: call.map ? ty("HashMap", key, group) : ty(RECORD, group) };
}

export function emitGroupBy(e: CallExpr, ctx: Ctx): string | undefined {
  const call = pairsOf(e, ctx);
  if (!call) return undefined;
  const [key, value] = typesOf(call.pairs, ctx);
  if (!isKnown(key) || !isKnown(value)) return fail("groupBy needs a list and a key of known types", e.pos);
  if (!call.map && !isString(key) && !isInt(key)) return fail(`the keys of Object.groupBy are texts or integers, not \`${renderType(key)}\``, e.pos, "Map.groupBy keeps the type of its keys");
  const items = emitElements(call.pairs, ty("Vec", ty("Tuple", key, value)), "the elements of groupBy", ctx);
  if (!items) return fail("groupBy takes a list", e.pos);
  const groups = ctx.freshName("groups");
  const add = call.map ? `${groups}.entry(key).or_insert(Vec::new())` : `${groups}.or_insert(${isString(key) ? "&key" : "&key.to_string()"}, Vec::new())`;
  const empty = call.map ? (renderType(ty("HashMap", key, ty("Vec", value)), ctx.uses), collectionName("HashMap") + "::new()") : `${RECORD}::new()`;
  return `{\n    let mut ${groups} = ${empty};\n    for (key, value) in ${items.split("\n").join("\n    ")} {\n        ${add}.push(value);\n    }\n    ${groups}\n}`;
}
