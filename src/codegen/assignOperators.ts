// P8-3 follow-ups: compound operators.
//
//   class Money implements AddAssign<Money> { addAssign(rhs: Money): void { this.cents += rhs.cents; } }
//   total.addAssign(price);            →  total += &price;      (impl std::ops::AddAssign<&Money> for Money)
//   t.set(i, t.get(i) + 1);            →  t[i] += 1;            (through impl IndexMut)
import type { CallExpr, ClassDecl, Expr, Program, TypeRef } from "../ast.js";
import { fail, type Ctx, type TypeInfo } from "./context.js";
import { emitArgs, inferType, wrap, ATOM } from "./expr.js";
import { enterGenerics, genericList, leaveGenerics, methodSig } from "./generics.js";
import { implementOperator } from "./operatorBounds.js";
import { ownPath } from "./operatorClasses.js";
import type { Out } from "./stmt.js";
import { isCopy, isNumeric, isString, renderType, type Ty } from "./types.js";

const TRAITS: Record<string, string> = { AddAssign: "+=", SubAssign: "-=", MulAssign: "*=", DivAssign: "/=", RemAssign: "%=" };
export const isAssignInterface = (name: string): boolean => name in TRAITS;
const methodOf = (trait: string): string => trait[0]!.toLowerCase() + trait.slice(1);

const taken = new WeakMap<ClassDecl, TypeRef[]>();
export const takenAssigns = (s: ClassDecl): TypeRef[] => taken.get(s) ?? [];
const assigns = new WeakMap<TypeInfo, Map<string, string>>();

export function takeAssignInterfaces(s: ClassDecl, own: Set<string>): void {
  const refs = s.implements.filter(ref => isAssignInterface(ref.name) && !own.has(ref.name));
  if (!refs.length) return;
  for (const ref of refs) {
    if (ref.args.length !== 1) fail(`${ref.name} takes 1 type argument`, ref.pos, `implements ${ref.name}<Rhs>`);
    const m = s.methods.find(m => m.name === methodOf(ref.name));
    if (!m) fail(`${ref.name} needs a method ${methodOf(ref.name)}()`, ref.pos);
    if (m.isPrivate || m.isStatic || m.async || m.typeParams || m.params.length !== 1)
      fail(`${m.name}() of ${ref.name} must be a public synchronous instance method with one parameter`, m.pos);
  }
  taken.set(s, [...taken.get(s) ?? [], ...refs]);
  s.implements = s.implements.filter(ref => !refs.includes(ref));
}

export const isAssignMethod = (info: TypeInfo, method: string): boolean => !!assigns.get(info)?.has(method);

/** `T extends AddAssign<T>`: the calls on a value of type T become operators. */
export function registerAssign(info: TypeInfo, method: string, trait: string): void {
  assigns.set(info, new Map([...assigns.get(info) ?? [], [method, trait]]));
}

export function discoverAssigns(program: Program, ctx: Ctx): void {
  for (const s of program.body) {
    const refs = s.kind === "ClassDecl" ? taken.get(s) : undefined;
    if (s.kind !== "ClassDecl" || !refs) continue;
    const info = ctx.types.get(s.name)!;
    for (const ref of refs) if (info.methods.get(methodOf(ref.name))!.ret.name !== "()")
      fail(`${methodOf(ref.name)}() returns nothing`, ref.pos, `${methodOf(ref.name)}(rhs: ${s.name}): void`);
    assigns.set(info, new Map(refs.map(ref => [methodOf(ref.name), ref.name])));
    enterGenerics(s.typeParams, ctx);
    for (const ref of refs) implementOperator(info, ref.name, ref.args, ctx);
    leaveGenerics(s.typeParams, ctx);
  }
}

/** The operand as the method takes it, once the ownership pass has chosen how. */
export function assignOperand(info: TypeInfo, method: string, ctx: Ctx): string | undefined {
  const sig = info.methods.get(method)!;
  const p = sig.params[0]!;
  if (sig.receiver !== "mut" || p.input || p.mode === "mut") return undefined;
  const type = renderType(p.ty, ctx.uses);
  return isCopy(p.ty) || p.mode === "owned" ? type : p.mode !== "ref" || p.ty.trait ? undefined : isString(p.ty) ? "&str" : "&" + type;
}

export function emitAssignImpls(info: TypeInfo, target: string, out: Out, ctx: Ctx): void {
  for (const [method, trait] of assigns.get(info) ?? []) {
    const type = assignOperand(info, method, ctx);
    if (!type) continue;
    const name = method.replace(/[A-Z]/g, c => "_" + c.toLowerCase());
    out.line();
    const header = out.lines.length;
    out.line();
    const finish = () => {
      out.lines[header] = `impl${genericList(info.typeParams, true, ctx.inferredBounds.get(info.methods.get(method)!))} std::ops::${trait}<${type}> for ${target} {`;
    };
    if (info.typeParams) ctx.genericHeaders.push(finish);
    finish();
    out.line(`    fn ${name}(&mut self, rhs: ${type}) {`);
    out.line(`        ${ownPath(info)}::${name}(self, rhs)`);
    out.line("    }");
    out.line("}");
  }
}

/** `total.addAssign(price)` → `total += &price`; undefined for the other calls. */
export function emitAssignCall(e: CallExpr, t: Ty, ctx: Ctx): string | undefined {
  const info = ctx.types.get(t.name);
  const c = e.callee;
  if (!info || c.kind !== "MemberExpr" || ctx.discarded !== e || c.object.kind === "ThisExpr" || e.args.length !== 1) return undefined;
  const trait = assigns.get(info)?.get(c.property);
  if (!trait || !assignOperand(info, c.property, ctx)) return undefined;
  const v = c.object.kind === "Identifier" ? ctx.lookup(c.object.name) : undefined;
  // A constant keeps the message of the method call.
  if (c.object.kind !== "Identifier" || !v?.mutable) return undefined;
  const sig = methodSig(t, c.property, ctx)!;
  return `${v.mode === "mut" ? "*" : ""}${wrap(c.object, ctx, ATOM)} ${TRAITS[trait]} ${emitArgs(e.args, sig, `\`${c.property}\``, e.pos, ctx)}`;
}

/** The same variable or literal: reading it twice gives the same value. */
function same(a: Expr, b: Expr): boolean {
  if (a.kind === "Identifier" && b.kind === "Identifier") return a.name === b.name;
  if (a.kind === "Literal" && b.kind === "Literal") return a.value === b.value;
  if (a.kind === "ThisExpr") return b.kind === "ThisExpr";
  return a.kind === "MemberExpr" && b.kind === "MemberExpr" && a.property === b.property && same(a.object, b.object);
}

/** `t.set(i, t.get(i) + x)`: the operator and x, when x is a plain value. */
export function compoundSet(e: CallExpr, value: Ty, ctx: Ctx): { op: string; rhs: Expr } | undefined {
  const [key, sum] = e.args;
  const c = e.callee;
  if (c.kind !== "MemberExpr" || !key || sum?.kind !== "BinaryExpr" || !["+", "-", "*"].includes(sum.op) || !isNumeric(value)) return undefined;
  const read = sum.left;
  if (read.kind !== "CallExpr" || read.callee.kind !== "MemberExpr" || read.callee.property !== "get" || read.args.length !== 1) return undefined;
  if (!same(read.callee.object, c.object) || !same(read.args[0]!, key)) return undefined;
  const plain = sum.right.kind === "Literal" || sum.right.kind === "Identifier";
  return plain && (sum.right.kind === "Literal" || renderType(inferType(sum.right, ctx)) === renderType(value)) ? { op: sum.op + "=", rhs: sum.right } : undefined;
}
