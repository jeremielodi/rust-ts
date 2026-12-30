// P8-3 backend: class methods that become Rust operators (add → impl Add, index → impl Index),
// and the expressions that use them.
import { declaresOperator } from "./operatorBounds.js";
import { fail, rustName, type Ctx, type TypeInfo } from "./context.js";
import { genericList, methodSig } from "./generics.js";
import { ownPath } from "./operatorClasses.js";
import type { BinaryExpr, ClassDecl, Expr, Program, UnaryExpr } from "../ast.js";
import { isNonNull } from "../nonNull.js";
import { isCopy, isInt, isNumeric, isString, renderType, UNKNOWN, type Ty } from "./types.js";
import { ATOM, UNARY, checkFieldValue, emitExpr, inferType, wrap } from "./expr.js";
import { declareParam, type Out } from "./stmt.js";
import { varOf } from "./unions.js";

type IndexExpr = Expr & { kind: "IndexExpr" };

export const arithmeticTraits = {
  "+": "Add", "-": "Sub", "*": "Mul", "/": "Div", "%": "Rem", neg: "Neg",
} as const;
export type ArithmeticOp = keyof typeof arithmeticTraits;

export interface OperatorMethods {
  arithmetic: Map<ArithmeticOp, string>;
  index?: string;
  indexMut?: string;
}

// Keep ordinary methods (including mutating collection.add and async methods)
// callable by name. The ownership pass decides which arithmetic hooks can borrow.
export function discoverOperators(cls: ClassDecl, info: TypeInfo, ctx: Ctx): OperatorMethods | undefined {
  const arithmetic = new Map<ArithmeticOp, string>();
  const hooks: OperatorMethods = { arithmetic };
  const names = new Map((Object.keys(arithmeticTraits) as ArithmeticOp[]).map(op =>
    [arithmeticTraits[op].toLowerCase(), op]));
  for (const m of cls.methods) {
    if (m.isPrivate || m.isStatic || m.async || m.typeParams || !m.body ||
        [...info.traits].some(t => ctx.types.get(t)?.methods.has(m.name))) continue;
    const op = names.get(m.name);
    if (op) arithmetic.set(op, m.name);
    if (m.name !== "index" && m.name !== "indexMut") continue;
    const sig = info.methods.get(m.name)!;
    const stmt = m.body.body[0];
    if (sig.params.length !== 1 || sig.params[0]?.ty.name !== "i32" || sig.params[0].input ||
        m.body.contracts?.length || m.body.body.length !== 1 || stmt?.kind !== "ReturnStmt" ||
        stmt.value?.kind !== "IndexExpr" || stmt.value.object.kind !== "MemberExpr" ||
        stmt.value.object.object.kind !== "ThisExpr") continue;
    const field = info.fields.get(stmt.value.object.property)?.ty;
    if (field?.name !== "Vec" || !field.args[0] || renderType(field.args[0]) !== renderType(sig.ret)) continue;
    hooks[m.name] = m.name;
  }
  if (!hooks.index) delete hooks.indexMut;
  return arithmetic.size || hooks.index ? hooks : undefined;
}

// Borrow class operands so the same instance can participate in several operations.
// A scalar right operand is passed by value, exactly as in an ordinary method call.
/** `class Price implements Add<Vat, Price>`: a value of another class, when the program asks for it. */
const otherOperand = (info: TypeInfo, t: Ty, op: ArithmeticOp): boolean =>
  !t.trait && !["String", "Vec", "Option", "Tuple", "HashMap", "HashSet", "Fn"].includes(t.name) && (!!info.parameter || declaresOperator(info, arithmeticTraits[op]));

export function arithmeticMethod(info: TypeInfo | undefined, op: string) {
  const method = info?.operators?.arithmetic.get(op as ArithmeticOp);
  if (!info || !method) return;
  const sig = info.methods.get(method);
  if (!sig || sig.receiver !== "ref" || sig.async || sig.typeParams || sig.ret.name === "()" ||
      sig.params.length !== (op === "neg" ? 0 : 1)) return;
  const rhs = sig.params[0];
  if (rhs && (rhs.input || rhs.rest || (isCopy(rhs.ty) ? !isNumeric(rhs.ty) :
      rhs.mode !== "ref" || (rhs.ty.name !== info.name && !otherOperand(info, rhs.ty, op as ArithmeticOp))))) return;
  return { method, sig };
}

export function arithmeticImpls(info: TypeInfo, ctx: Ctx): string[] {
  const lines: string[] = [];
  const target = info.name + genericList(info.typeParams);
  for (const op of info.operators?.arithmetic.keys() ?? []) {
    const hook = arithmeticMethod(info, op);
    if (!hook) continue;
    const { method, sig } = hook;
    const trait = arithmeticTraits[op];
    const typeName = (t: Ty) => renderType(t, ctx.uses);
    const param = sig.params[0];
    const rhs = param && (isCopy(param.ty) ? "" : "&") + typeName(param.ty);
    const generics = genericList(info.typeParams, true, ctx.inferredBounds.get(sig));
    lines.push("", `impl${generics} std::ops::${trait}${rhs ? "<" + rhs + ">" : ""} for &${target} {`,
      `    type Output = ${typeName(sig.ret)};`,
      `    fn ${trait.toLowerCase()}(self${rhs ? ", rhs: " + rhs : ""}) -> Self::Output {`,
      `        ${ownPath(info)}::${rustName(method)}(self${rhs ? ", rhs" : ""})`,
      "    }", "}");
  }
  return lines;
}

/** The operator methods of every class of the program. */
export function discoverAllOperators(program: Program, ctx: Ctx): void {
  for (const s of program.body) if (s.kind === "ClassDecl") {
    const info = ctx.types.get(s.name)!;
    info.operators = discoverOperators(s, info, ctx);
  }
}

/** `t[i]` on an indexable class: the type of its index method. */
export function indexType(t: Ty, ctx: Ctx): Ty | undefined {
  const index = ctx.types.get(t.name)?.operators?.index;
  return index ? methodSig(t, index, ctx)?.ret ?? UNKNOWN : undefined;
}

/** `a + b` on a class with an arithmetic method: the type of its result. */
export function arithmeticType(left: Ty, op: string, ctx: Ctx): Ty | undefined {
  const hook = arithmeticMethod(ctx.types.get(left.name), op);
  return hook ? methodSig(left, hook.method, ctx)!.ret : undefined;
}

/** `-a` on a class with a neg method: the type of its result. */
export function negationType(e: UnaryExpr, ctx: Ctx): Ty | undefined {
  if (e.op !== "-") return undefined;
  const operand = inferType(e.operand, ctx);
  const hook = arithmeticMethod(ctx.types.get(operand.name), "neg");
  return hook ? methodSig(operand, hook.method, ctx)!.ret : undefined;
}

/** `t[i]` on a class: Rust indexing through impl Index; undefined for other types. */
export function emitIndexOperator(e: IndexExpr, objTy: Ty, ctx: Ctx): string | undefined {
  const hooks = ctx.types.get(objTy.name)?.operators;
  if (hooks?.index) {
    if (ctx.writes.has(e) && !hooks.indexMut)
      fail("this class only supports read-only indexing", e.pos);
    const key = methodSig(objTy, hooks.index, ctx)!.params[0]!.ty;
    const actual = inferType(e.index, ctx);
    if (!isInt(actual)) fail("the index must be an integer", e.index.pos);
    checkFieldValue(e.index, key, "index of " + objTy.name, ctx);
    return wrap(e.object, ctx, ATOM) + "[" + emitExpr(e.index, ctx, key) + "]";
  }
  if (objTy.name !== "Vec" && ctx.types.get(objTy.name)?.methods.has("index"))
    fail("index(i: int) must return an element of the receiver's array field", e.pos);
  return undefined;
}

/** `-a` on a class: Rust negation through impl Neg; undefined for numbers. */
export function emitNegOperator(e: UnaryExpr, t: Ty, ctx: Ctx): string | undefined {
  if (e.op !== "-") return undefined;
  if (arithmeticMethod(ctx.types.get(t.name), "neg")) return "-" + operatorBorrow(e.operand, ctx);
  if (ctx.types.get(t.name)?.isClass)
    fail("unary minus requires a public neg() method that only borrows the receiver", e.pos);
  return undefined;
}

/** `a + b` on a class: Rust arithmetic through impl Add (and the others); undefined for numbers. */
export function emitArithmeticOperator(e: BinaryExpr, left: Ty, op: string, precedence: number, ctx: Ctx): string | undefined {
  const hook = arithmeticMethod(ctx.types.get(left.name), op);
  if (!hook) return undefined;
  const arg = methodSig(left, hook.method, ctx)!.params[0]!.ty;
  checkFieldValue(e.right, arg, "right operand of " + op, ctx);
  const rhs = isCopy(arg) ? wrap(e.right, ctx, precedence + 1, arg) : operatorBorrow(e.right, ctx);
  return `${operatorBorrow(e.left, ctx)} ${op} ${rhs}`;
}

/** An operand of a class operator, borrowed. */
function operatorBorrow(value: Expr, ctx: Ctx): string {
  const mode = varOf(value, ctx)?.mode;
  const code = wrap(value, ctx, UNARY);
  if (mode === "mut" || value.kind === "ThisExpr" && ctx.currentClass?.methods.get(ctx.currentFn)?.receiver === "mut")
    return "&*" + code;
  return mode === "ref" || value.kind === "ThisExpr" ? code : "&" + code;
}

/**
 * impl Index / IndexMut for a class. Index traits return a reference into the receiver:
 * the place expression is emitted again, since a regular method call gives an owned value.
 */
/** `this.map.get(key)!` as a reference to the value in the map. */
function mapPlace(e: Expr, key: Ty, ctx: Ctx): string {
  const read = e as Expr & { kind: "CallExpr" };
  const map = (read.callee as Expr & { kind: "MemberExpr" }).object;
  return `${emitExpr(map, ctx)}.get(${isCopy(key) ? "&" : ""}${emitExpr(read.args[0]!, ctx)}).expect("a value asserted with ! is undefined")`;
}

export function emitIndexImpls(s: ClassDecl, info: TypeInfo, generics: string, target: string, out: Out, ctx: Ctx): void {
  for (const mutable of [false, true]) {
    const name = mutable ? info.operators?.indexMut : info.operators?.index;
    if (!name) continue;
    const method = s.methods.find(m => m.name === name)!;
    const sig = info.methods.get(name)!;
    const stmt = method.body?.body[0];
    if (stmt?.kind !== "ReturnStmt" || !stmt.value || sig.receiver !== "ref")
      fail("an indexing method must only read the receiver", method.pos);
    const read = info.operators?.index && info.methods.get(info.operators.index);
    if (mutable && (!read || renderType(read.ret) !== renderType(sig.ret)))
      fail("mutable indexing requires a matching read index", method.pos);
    const index = sig.params[0]!;
    const key = isCopy(index.ty) || index.mode === "owned" ? renderType(index.ty, ctx.uses) : isString(index.ty) ? "&str" : "&" + renderType(index.ty, ctx.uses);
    const output = renderType(sig.ret, ctx.uses);
    ctx.pushScope();
    const param = declareParam(method.params[0]!.name, sig.params[0]!, ctx);
    const place = isNonNull(stmt.value) ? mapPlace(stmt.value.value, index.ty, ctx) : "&" + (mutable ? "mut " : "") + emitExpr(stmt.value, ctx);
    ctx.popScope();
    const ref = mutable ? "&mut " : "&";
    out.line();
    out.line(`impl${generics} std::ops::${mutable ? "IndexMut" : "Index"}<${key}> for ${target} {`);
    if (!mutable) out.line(`    type Output = ${output};`);
    out.line(`    fn ${mutable ? "index_mut" : "index"}(${ref}self, ${param}) -> ${ref}Self::Output {`);
    out.line(`        ${place}`);
    out.line("    }");
    out.line("}");
  }
}
