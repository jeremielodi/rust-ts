// set total(value: int) { ... }: a method with one parameter. `order.total = 3` becomes `order.setTotal(3)`.
//
//   order.total += 2   →   order.setTotal(order.total + 2), and getters.ts makes a call of the read
//
// As for the getters, most assignments are found by their name before the analyses, and a name that is
// also a field somewhere is resolved later, with the type of the object.
import type { AssignExpr, CallExpr, Expr, MemberExpr, MethodDecl } from "../ast.js";
import { setterMethod } from "../setterNames.js";
import { fail, type Ctx } from "./context.js";

/** The assignments written where a value is expected: `a = o.total = 3`. */
const values = new WeakSet<object>();
/** What can hold an assignment that nobody reads. */
const STATEMENTS = new Set(["ExprStmt", "ArrowExpr", "LoopStmt"]);

/** Called for each assignment of the program, before the conversions. */
export function noteAssignment(e: object, parent: { kind?: string } | undefined): void {
  if (parent?.kind && !STATEMENTS.has(parent.kind)) values.add(e);
}

/** The setters that a class declares, by property. */
export function settersOf(name: string, methods: MethodDecl[]): Set<string> {
  const own = new Set<string>();
  for (const m of methods) {
    if (!m.setter) continue;
    const same = methods.find(o => o !== m && o.name === m.name);
    if (same) fail(same.setter ? `the setter \`${m.setter}\` is declared twice` : `\`${name}\` has a setter \`${m.setter}\` and a method \`${m.name}\`: both have the same name in Rust`, same.pos, "rename the method");
    own.add(m.setter);
  }
  return own;
}

/** The same place, read for `o.total += 1`: reading it twice must change nothing. */
function copy(e: Expr, whole: MemberExpr): Expr {
  switch (e.kind) {
    case "Identifier": case "ThisExpr": case "Literal": return { ...e };
    case "MemberExpr": return { ...e, object: copy(e.object, whole) };
    case "IndexExpr": return { ...e, object: copy(e.object, whole), index: copy(e.index, whole) };
    case "BinaryExpr": return { ...e, left: copy(e.left, whole), right: copy(e.right, whole) };
    default: return fail(`\`${whole.property}\` is a setter: its object is read twice here`, whole.pos, "keep the object in a variable first");
  }
}

/** The assignment becomes a call, in its place in the tree. The read of `+=`, when there is one. */
export function callSetter(e: AssignExpr, readable: boolean): MemberExpr | undefined {
  const target = e.target as MemberExpr, name = target.property, pos = e.pos;
  if (values.has(e) || e.gives) fail("an assignment cannot be used as a value", pos, "write it as a separate statement");
  let value = e.value, read: MemberExpr | undefined;
  if (e.op !== "=") {
    if (!readable) fail(`\`${name}\` has a setter and no getter: it cannot be read`, target.pos, `get ${name}(): int { ... }`);
    read = copy(target, target) as MemberExpr;
    value = { kind: "BinaryExpr", op: e.op.slice(0, -1), left: read, right: e.value, pos } as Expr;
  }
  const node = e as unknown as Record<string, unknown>;
  for (const key of Object.keys(node)) delete node[key];
  Object.assign(node, { kind: "CallExpr", callee: { ...target, property: setterMethod(name) }, args: [value], pos } satisfies CallExpr);
  return read;
}

export const refuseRead = (e: MemberExpr): never =>
  fail(`\`${e.property}\` has a setter and no getter: it cannot be read`, e.pos, `get ${e.property}(): int { ... }`);

/** A class of the program has a setter of this name. */
export const hasSetter = (name: string, ctx: Ctx): boolean => {
  for (const names of ctx.setters.values()) if (names.has(name)) return true;
  return false;
};
