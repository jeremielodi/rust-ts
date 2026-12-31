// forEach on a Map and a Set, in insertion order as in JavaScript:
//
//   stock.forEach((count, name) => { total += count; })   → stock.iter().for_each(|(name, &count)| { ... })
//   tags.forEach(tag => console.log(tag))                 → tags.iter().for_each(|tag| { ... })
//
// A callback whose error goes to a try or to the caller is written as a loop (fallibleCallbacks.ts).
import type { ArrowExpr, CallExpr, MemberExpr, Stmt } from "../ast.js";
import { applyComments } from "./comments.js";
import { fail, rustName, type Ctx, type FnSig } from "./context.js";
import { arrayArrow, callbackScope, callbackType, emitAssign, emitExpr, inferType, usesName } from "./expr.js";
import { isCollection } from "./collectionTypes.js";
import { throwsOut } from "./fallibleCallbacks.js";
import { declareBoxes, keepsBox } from "./boxedArgs.js";
import { UNIT, UNKNOWN, isBoxed, isCopy, isKnown, isString, type Ty } from "./types.js";
import { writesTo } from "./unions.js";

const indent = (code: string): string => code.split("\n").map(l => (l ? "    " + l : l)).join("\n");

/** The value, then the key: the parameters of the callback of a Map; the element of a Set. */
const parameters = (t: Ty): Ty[] => (t.name === "HashMap" ? [t.args[1] ?? UNKNOWN, t.args[0] ?? UNKNOWN] : [t.args[0] ?? UNKNOWN]);

/** The collection of `m.forEach(...)`, which is iterated: it keeps the insertion order. */
function looped(e: CallExpr, ctx: Ctx): Ty | undefined {
  if (e.callee.kind !== "MemberExpr" || e.callee.property !== "forEach") return undefined;
  const t = inferType(e.callee.object, ctx);
  return isCollection(t) ? t : undefined;
}

export function collectionLoopSig(e: CallExpr, ctx: Ctx): FnSig | undefined {
  const t = looped(e, ctx);
  if (!t) return undefined;
  ctx.iterated.add(t.name);
  return { params: [], ret: UNIT };
}

/** The types of the parameters of the callback, for the ownership analysis. */
export function collectionCallbackTypes(e: CallExpr, ctx: Ctx): Ty[] | undefined {
  const t = looped(e, ctx);
  return t && parameters(t);
}

export function emitCollectionLoop(e: CallExpr, c: MemberExpr, recv: string, t: Ty, ctx: Ctx): string | undefined {
  if (c.property !== "forEach" || !isCollection(t)) return undefined;
  const isMap = t.name === "HashMap", [arg] = e.args;
  if (e.args.length !== 1 || !arg) return fail("forEach expects one callback", e.pos);
  const types = parameters(t);
  if (!types.every(isKnown)) fail(`the element type of this ${isMap ? "Map" : "Set"} is unknown`, c.pos);
  const arrow: ArrowExpr = arrayArrow(arg, "forEach", ctx);
  if (arrow.params.length > types.length) fail(isMap ? "the callback of Map.forEach takes the value and the key" : "the callback of Set.forEach takes the element", arrow.pos);
  const body = arrow.body;
  const statements: Stmt[] = body.kind === "Block" ? body.body : [{ kind: "ExprStmt", expr: body, pos: body.pos }];
  if (writesTo(c.object, statements, ctx)) {
    const name = c.object.kind === "Identifier" ? c.object.name : "m";
    fail(`\`${name}\` is modified while it is iterated`, c.object.pos, `iterate over a copy: Array.from(${name}).forEach(...)`);
  }
  callbackType(arrow, types, ctx, true);
  const lines: string[] = [];
  applyComments(lines, arrow.comments);
  const boxes: string[] = [];
  const names = types.map((item, i) => {
    const p = arrow.params[i];
    if (!p || !usesName(body, p.name)) return undefined;
    const name = rustName(p.name), kept = keepsBox(arrow, p.name, item, ctx);
    if (kept) boxes.push(p.name);
    if (isString(item) || (isBoxed(item) && !kept)) lines.push(`let ${name} = ${name}.${item.trait ? "as_ref" : "as_str"}();`);
    return isCopy(item) ? "&" + name : name;
  });
  const out = throwsOut(arrow, ctx);
  callbackScope(arrow, types, ctx, () => {
    declareBoxes(boxes, ctx);
    if (body.kind === "Block") lines.push(...ctx.emitArmBlock!(body, UNIT, false, { label: out }));
    else lines.push((body.kind === "AssignExpr" ? emitAssign(body, ctx) : emitExpr(body, ctx)) + ";");
  });
  applyComments(lines, arrow.after);
  const [value, key] = names;
  const pattern = key && value ? `(${key}, ${value})` : key ?? value ?? "_";
  const source = `${recv}.${!isMap || (key && value) ? "iter" : key ? "keys" : "values"}()`;
  const block = "{\n" + indent(lines.join("\n")) + "\n}";
  return out ? `for ${pattern} in ${source} ${block}` : `${source}.for_each(|${pattern}| ${block})`;
}
