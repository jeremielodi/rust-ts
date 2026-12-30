// P8-3 follow-ups: the operator interfaces as bounds.
//
//   function total<T extends Add<T, T>>(xs: T[], zero: T): T { ... sum = sum.add(x); ... }
//     →  fn total<T>(xs: &[T], zero: T) -> T where for<'a> &'a T: std::ops::Add<&'a T, Output = T>
//
// The body borrows both operands (`&sum + &x`), as it does on a class: nothing is cloned.
import type { Program, TypeNode, TypeParam } from "../ast.js";
import { fail, type Ctx, type MethodInfo, type ParamInfo, type TypeInfo } from "./context.js";
import { assignOperand, registerAssign } from "./assignOperators.js";
import { arithmeticMethod, type ArithmeticOp } from "./operators.js";
import { isInt, isNumeric, isString, renderType, resolveType, ty, UNIT, type Ty } from "./types.js";

const ARITHMETIC: Record<string, ArithmeticOp> = { Add: "+", Sub: "-", Mul: "*", Div: "/", Rem: "%", Neg: "neg" };
const ASSIGN = new Set(["AddAssign", "SubAssign", "MulAssign", "DivAssign", "RemAssign"]);

const INDEXED = new Set(["Index", "IndexMut"]);

/** The operator interfaces that a class implements, with their type arguments. */
const implemented = new WeakMap<TypeInfo, Map<string, Ty>>();
/** The where clauses of a type parameter. */
const clauses = new WeakMap<TypeParam, string[]>();

/** An operator interface of the prelude, unless the program declares its own type of that name. */
export const isOperatorBound = (name: string, ctx: Ctx): boolean =>
  (name in ARITHMETIC || ASSIGN.has(name) || INDEXED.has(name)) && !ctx.types.has(name);

const methodOf = (name: string): string => name[0]!.toLowerCase() + name.slice(1);

function operatorType(name: string, node: TypeNode, ctx: Ctx): Ty {
  const args = node.kind === "TypeRef" ? node.args : [];
  const count = name === "Neg" || ASSIGN.has(name) ? 1 : 2;
  if (args.length !== count) fail(`${name} takes ${count} type argument${count > 1 ? "s" : ""}`, node.pos);
  return ty(name, ...args.map(a => resolveType(a, ctx.types)));
}

/** `T extends Add<T, T>`: the bound, and the where clause that Rust writes for it. */
export function operatorBound(p: TypeParam, name: string, node: TypeNode, ctx: Ctx): Ty {
  const t = operatorType(name, node, ctx);
  if (INDEXED.has(name)) {
    const key = t.args[0]!;
    if (!isInt(key) && !isString(key)) fail(`the key of ${name} as a bound is an integer or a string`, node.pos, `${p.name} extends ${name}<int, Value>`);
    const clause = `${p.name}: ${isInt(key) ? "" : "for<'a> "}std::ops::${name}<${isInt(key) ? renderType(key) : "&'a str"}, Output = ${renderType(t.args[1]!, ctx.uses)}>`;
    if (!clauses.get(p)?.includes(clause)) clauses.set(p, [...clauses.get(p) ?? [], clause]);
    return t;
  }
  const rhs = name === "Neg" ? undefined : t.args[0]!;
  if (rhs && rhs.name !== p.name && !isNumeric(rhs))
    fail(`the operand of ${name} is ${p.name} or a number`, node.pos, `${p.name} extends ${name}<${p.name}${ASSIGN.has(name) ? "" : `, ${p.name}`}>`);
  const operand = rhs && (isNumeric(rhs) ? renderType(rhs) : `&'a ${p.name}`);
  const clause = ASSIGN.has(name) ? `${p.name}: ${isNumeric(rhs!) ? "" : "for<'a> "}std::ops::${name}<${operand}>`
    : `for<'a> &'a ${p.name}: std::ops::${name}<${operand ? operand + ", " : ""}Output = ${renderType(t.args.at(-1)!, ctx.uses)}>`;
  const list = clauses.get(p) ?? [];
  if (!list.includes(clause)) clauses.set(p, [...list, clause]);
  return t;
}

/** The method of the interface becomes a method of T, and its calls operators. */
export function enterOperator(info: TypeInfo, t: Ty, calls: (info: TypeInfo, method: string, op: ArithmeticOp | "get" | "set") => void): Map<string, MethodInfo> {
  if (INDEXED.has(t.name)) {
    const key: ParamInfo = { name: "index", ty: t.args[0]!, mode: isInt(t.args[0]!) ? "owned" : "ref" };
    calls(info, "get", "get");
    const methods = new Map<string, MethodInfo>([["get", { receiver: "ref", params: [key], ret: t.args[1]! }]]);
    if (t.name === "Index") return methods;
    calls(info, "set", "set");
    return methods.set("set", { receiver: "mut", params: [key, { name: "value", ty: t.args[1]!, mode: "owned" }], ret: UNIT });
  }
  const method = methodOf(t.name);
  const op = ARITHMETIC[t.name];
  if (op) {
    (info.operators ??= { arithmetic: new Map() }).arithmetic.set(op, method);
    calls(info, method, op);
  } else registerAssign(info, method, t.name);
  return new Map([[method, {
    receiver: op ? "ref" : "mut",
    params: t.name === "Neg" ? [] : [{ name: "rhs", ty: t.args[0]!, mode: isNumeric(t.args[0]!) ? "owned" : "ref" }],
    ret: op ? t.args.at(-1)! : UNIT,
  }]]);
}

export const operatorClauses = (params: TypeParam[] | undefined): string[] => (params ?? []).flatMap(p => clauses.get(p) ?? []);

/** `class V implements Add<V, V>`: V can be given to `T extends Add<T, T>`. */
export function implementOperator(info: TypeInfo, name: string, args: TypeNode[], ctx: Ctx): void {
  const own = implemented.get(info) ?? new Map<string, Ty>();
  own.set(name, ty(name, ...args.map(a => resolveType(a, ctx.types))));
  implemented.set(info, own);
}

export const operatorOf = (info: unknown, name: string): Ty | undefined => implemented.get(info as TypeInfo)?.get(name);

/** The operators that a class declares, known before its method signatures: `field: Sum<V>`. */
const declared = new WeakMap<object, Set<string>>();
export const declareOperator = (info: TypeInfo, name: string): void => { declared.set(info, (declared.get(info) ?? new Set()).add(name)); };
export const declaresOperator = (info: unknown, name: string): boolean => !!operatorOf(info, name) || !!declared.get(info as object)?.has(name);

/** The class has the Rust impl of the operator: its method only borrows its operands. */
export function checkOperator(actual: Ty, name: string, ctx: Ctx, pos: number): void {
  const info = ctx.types.get(actual.name);
  if (!info || !operatorOf(info, name)) return;
  if (INDEXED.has(name)) {
    const key = info.parameter ? undefined : info.methods.get("get")!.params[0];
    if (key && !isInt(key.ty) && key.mode === "owned") fail(`get() of ${actual.name} must only read its key`, pos, "Rust gives a borrow to the operator");
    return;
  }
  const op = ARITHMETIC[name];
  const sig = info.methods.get(methodOf(name))!;
  const borrows = op ? arithmeticMethod(info, op) : isNumeric(sig.params[0]!.ty) || assignOperand(info, methodOf(name), ctx)?.startsWith("&");
  if (!borrows) fail(`${methodOf(name)}() of ${actual.name} must only read its operand${op ? "s" : ""}`, pos, "Rust gives a borrow to the operator");
}

/** The bounds of a @blanket function are those of an impl for every type. */
export function checkOperatorBounds(program: Program, ctx: Ctx): void {
  const refuse = (params: TypeParam[] | undefined, what: string): void => {
    for (const p of params ?? []) for (const b of p.bounds ?? [])
      if (isOperatorBound(b, ctx)) fail(`${b} as a bound of ${what} is not supported yet`, p.pos, "give the bound to the functions that use the operator");
  };
  for (const s of program.body) {
    if (s.kind === "FnDecl" && s.blanket) refuse(s.typeParams, "a @blanket function");
  }
}
