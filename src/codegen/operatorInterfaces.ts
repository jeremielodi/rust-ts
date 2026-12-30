// P8-3: the operator interfaces of the prelude (Add, Sub, Mul, Div, Rem, Neg, Index).
// `class V implements Add<V, V>` keeps `a.add(b)` valid TypeScript that Node.js runs as a method
// call, and rust-ts compiles the call to `&a + &b` through impl std::ops::Add (operators.ts emits
// the impls). `t.get(i)` and `t.set(i, v)` of an Index become `t[i]` and `t[i] = v`.
import type { AssignExpr, CallExpr, ClassDecl, Expr, MethodDecl, Program, TypeRef } from "../ast.js";
import { fail, type Ctx, type TypeInfo } from "./context.js";
import { isNonNull } from "../nonNull.js";
import { compoundSet, discoverAssigns, takeAssignInterfaces, takenAssigns } from "./assignOperators.js";
import { ATOM, emitArgs, emitExpr, emitOwned, inferType, wrap } from "./expr.js";
import { enterGenerics, leaveGenerics, methodSig, requireBound } from "./generics.js";
import { checkOperatorBounds, declareOperator, implementOperator } from "./operatorBounds.js";
import { arithmeticMethod, emitArithmeticOperator, emitNegOperator, type ArithmeticOp, type OperatorMethods } from "./operators.js";
import { declareParam, type Out } from "./stmt.js";
import { isCopy, isInt, renderType } from "./types.js";

const ARITHMETIC: Record<string, ArithmeticOp> = { Add: "+", Sub: "-", Mul: "*", Div: "/", Rem: "%", Neg: "neg" };
const PRECEDENCE: Record<string, number> = { "+": 11, "-": 11, "*": 12, "/": 12, "%": 12, neg: 14 }; // UNARY of expr.ts (a constant here: the modules import each other)
type CallKind = ArithmeticOp | "get" | "set";
const OPERATOR_METHODS = new Set(["add", "sub", "mul", "div", "rem", "neg", "get", "set"]);

/** The operator interfaces each class implements, taken out of its implements list. */
const implemented = new WeakMap<ClassDecl, TypeRef[]>();
/** The methods whose calls become operators, by class. */
const operatorCalls = new WeakMap<TypeInfo, Map<string, CallKind>>();

const isOperatorInterface = (name: string) => name in ARITHMETIC || name === "Index" || name === "IndexMut";

/**
 * Before the declarations are collected: the prelude interfaces are not traits of the program,
 * so they leave `implements` (unless the program declares its own interface of that name).
 */
export function takeOperatorInterfaces(program: Program): void {
  const own = new Set(program.body.flatMap(s => "name" in s && typeof s.name === "string" ? [s.name] : []));
  for (const s of program.body) {
    if (s.kind !== "ClassDecl") continue;
    takeAssignInterfaces(s, own);
    const taken = s.implements.filter(ref => isOperatorInterface(ref.name) && !own.has(ref.name));
    if (!taken.length) continue;
    const seen = new Set<string>();
    for (const ref of taken) {
      if (seen.has(ref.name)) fail("duplicate implementation of " + ref.name, ref.pos);
      seen.add(ref.name);
      const count = ref.name === "Neg" ? 1 : 2;
      if (ref.args.length !== count)
        fail(`${ref.name} takes ${count} type argument${count > 1 ? "s" : ""}`, ref.pos,
          ref.name === "Neg" ? "implements Neg<Output>" : ref.name.startsWith("Index") ? `implements ${ref.name}<int, Value>` : `implements ${ref.name}<Rhs, Output>`);
    }
    implemented.set(s, (implemented.get(s) ?? []).concat(taken));
    s.implements = s.implements.filter(ref => !taken.includes(ref));
  }
}

/** Once every type has a name: what each class implements, for the types that the signatures write. */
export function declareOperators(program: Program, ctx: Ctx): void {
  const classes = program.body.filter((s): s is ClassDecl => s.kind === "ClassDecl")
    .map(s => ({ s, refs: [...implemented.get(s) ?? [], ...takenAssigns(s)] })).filter(({ refs }) => refs.length);
  const names = (s: ClassDecl, ref: TypeRef) => ref.name === "IndexMut" || (ref.name === "Index" && s.methods.some(m => m.name === "set")) ? ["Index", "IndexMut"] : [ref.name];
  for (const { s, refs } of classes) for (const ref of refs) for (const name of names(s, ref)) declareOperator(ctx.types.get(s.name)!, name);
  // The arguments of a generic class name its parameters: they are resolved with its methods.
  for (const { s, refs } of classes) if (!s.typeParams)
    for (const ref of refs) implementOperator(ctx.types.get(s.name)!, ref.name, ref.args, ctx);
}

/** The method of a bound such as `T extends Add<T, T>` (operatorBounds.ts). */
export function registerOperator(info: TypeInfo, method: string, op: CallKind): void {
  operatorCalls.set(info, new Map([...operatorCalls.get(info) ?? [], [method, op]]));
}

/** After discoverAllOperators: the operator methods of the classes that implement the interfaces. */
export function discoverOperatorInterfaces(program: Program, ctx: Ctx): void {
  checkOperatorBounds(program, ctx);
  discoverAssigns(program, ctx);
  for (const s of program.body) {
    const refs = s.kind === "ClassDecl" ? implemented.get(s) : undefined;
    if (s.kind !== "ClassDecl" || !refs) continue;
    const info = ctx.types.get(s.name)!;
    const hooks: OperatorMethods = info.operators ??= { arithmetic: new Map() };
    const calls = new Map<string, CallKind>();
    enterGenerics(s.typeParams, ctx);
    for (const ref of refs) implementOperator(info, ref.name, ref.args, ctx);
    leaveGenerics(s.typeParams, ctx);
    for (const ref of refs) {
      if (ref.name === "Index" || ref.name === "IndexMut") {
        const field = indexedField(s, info, ctx, ref);
        hooks.index = "get";
        calls.set("get", "get");
        // The key of a Map: set() inserts, which `m[k] = v` cannot do in Rust. It stays a method.
        if (field && s.methods.some(m => m.name === "set")) {
          checkSetter(s, info, field, ctx);
          calls.set("set", "set");
          // `Index` with set() is enough for `T extends IndexMut<int, V>`.
          enterGenerics(s.typeParams, ctx);
          for (const name of ["Index", "IndexMut"]) implementOperator(info, name, ref.args, ctx);
          leaveGenerics(s.typeParams, ctx);
        } else if (ref.name === "IndexMut")
          fail("IndexMut needs a method set() that writes the array field get() reads", ref.pos, "set(i: int, value: Value): void { this.items[i] = value; }");
        continue;
      }
      const op = ARITHMETIC[ref.name]!;
      const name = ref.name.toLowerCase();
      operatorMethod(s, name, ref);
      hooks.arithmetic.set(op, name);
      calls.set(name, op);
    }
    operatorCalls.set(info, calls);
  }
}

/** The public instance method an interface asks for. */
function operatorMethod(s: ClassDecl, name: string, ref: TypeRef): MethodDecl {
  const m = s.methods.find(m => m.name === name);
  if (!m) fail(`${ref.name} needs a method ${name}()`, ref.pos);
  if (m.isPrivate || m.isStatic || m.async || m.typeParams || !m.body)
    fail(`${name}() of ${ref.name} must be a public synchronous instance method without type parameters`, m.pos);
  return m;
}

/** `get(i: int): V { return this.items[i]; }`: the array field it reads. */
function indexedField(s: ClassDecl, info: TypeInfo, ctx: Ctx, ref: TypeRef): string | undefined {
  const m = operatorMethod(s, "get", ref);
  const sig = info.methods.get("get")!;
  if (sig.params.length !== 1 || sig.params[0]!.input) fail("get() of Index takes one index", m.pos, "get(i: int): Value");
  const stmt = m.body!.body[0];
  if (stmt?.kind === "ReturnStmt" && m.body!.body.length === 1 && !m.body!.contracts?.length && mapField(stmt.value, m, info)) return undefined;
  if (!isInt(sig.params[0]!.ty)) fail("get() of Index takes an integer, or returns this.map.get(key)!", m.pos, "get(i: int): Value");
  const read = stmt?.kind === "ReturnStmt" ? stmt.value : undefined;
  if (m.body!.contracts?.length || m.body!.body.length !== 1 || read?.kind !== "IndexExpr" ||
      read.object.kind !== "MemberExpr" || read.object.object.kind !== "ThisExpr" || !isParam(read.index, m, 0))
    fail("get() of Index must return an element of an array field", m.pos, "get(i: int): Value { return this.items[i]; }");
  const field = info.fields.get(read.object.property)?.ty;
  if (field?.name !== "Vec" || !field.args[0] || renderType(field.args[0], ctx.uses) !== renderType(sig.ret, ctx.uses))
    fail("get() of Index must return an element of an array field", m.pos, "get(i: int): Value { return this.items[i]; }");
  return read.object.property;
}

/** `set(i: int, value: V): void { this.items[i] = value; }`, on the field that get() reads. */
function checkSetter(s: ClassDecl, info: TypeInfo, field: string, ctx: Ctx): void {
  const m = s.methods.find(m => m.name === "set")!;
  const hint = `set(i: int, value: Value): void { this.${field}[i] = value; }`;
  if (m.isPrivate || m.isStatic || m.async || m.typeParams || !m.body)
    fail("set() of Index must be a public synchronous instance method", m.pos, hint);
  const sig = info.methods.get("set")!;
  const read = info.methods.get("get")!;
  if (sig.params.length !== 2 || sig.params[0]!.ty.name !== read.params[0]!.ty.name || sig.ret.name !== "()" ||
      renderType(sig.params[1]!.ty, ctx.uses) !== renderType(read.ret, ctx.uses))
    fail("set() of Index takes an int index and a value of the type get() returns", m.pos, hint);
  const stmt = m.body.body[0];
  const write = stmt?.kind === "ExprStmt" && stmt.expr.kind === "AssignExpr" ? stmt.expr : undefined;
  if (m.body.contracts?.length || m.body.body.length !== 1 || write?.op !== "=" || write.target.kind !== "IndexExpr" ||
      write.target.object.kind !== "MemberExpr" || write.target.object.object.kind !== "ThisExpr" ||
      write.target.object.property !== field || !isParam(write.target.index, m, 0) || !isParam(write.value, m, 1))
    fail("set() of Index must write its value at its index of the field get() reads", m.pos, hint);
}

/** `return this.map.get(key)!;` */
function mapField(e: Expr | undefined, m: MethodDecl, info: TypeInfo): boolean {
  const read = e && isNonNull(e) ? e.value : undefined;
  return read?.kind === "CallExpr" && read.callee.kind === "MemberExpr" && read.callee.property === "get" && read.args.length === 1 && isParam(read.args[0]!, m, 0) &&
    read.callee.object.kind === "MemberExpr" && read.callee.object.object.kind === "ThisExpr" && info.fields.get(read.callee.object.property)?.ty.name === "HashMap";
}

const isParam = (e: Expr, m: MethodDecl, i: number) => e.kind === "Identifier" && e.name === m.params[i]?.name;

/** The operator a call stands for, or undefined for an ordinary call. */
function callKind(e: CallExpr, ctx: Ctx): CallKind | undefined {
  const c = e.callee;
  if (c.kind !== "MemberExpr" || !OPERATOR_METHODS.has(c.property)) return undefined;
  const calls = operatorCalls.get(ctx.types.get(inferType(c.object, ctx).name)!);
  return calls?.get(c.property);
}

/** The Rust precedence of an operator call (for parentheses), or undefined. */
export function operatorCallPrecedence(e: CallExpr, ctx: Ctx): number | undefined {
  const kind = callKind(e, ctx);
  return kind === undefined ? undefined : kind === "get" ? ATOM : kind === "set" ? 1 : PRECEDENCE[kind];
}

/** `a.add(b)` → `&a + &b`; `t.get(i)` → `t[i]`; `t.set(i, v)` → `t[i] = v`. Undefined for other calls. */
export function emitOperatorCall(e: CallExpr, ctx: Ctx): string | undefined {
  const kind = callKind(e, ctx);
  if (kind === undefined || e.callee.kind !== "MemberExpr") return undefined;
  const receiver = e.callee.object;
  const t = inferType(receiver, ctx);
  if (kind === "get" || kind === "set") {
    const read = methodSig(t, "get", ctx)!;
    const key = isInt(read.params[0]!.ty) ? emitExpr(e.args[0]!, ctx, read.params[0]!.ty) : emitArgs(e.args.slice(0, 1), read, "`get`", e.pos, ctx);
    const place = `${wrap(receiver, ctx, ATOM)}[${key}]`;
    const value = read.ret;
    // t.set(i, t.get(i) + 1) → t[i] += 1 (assignOperators.ts).
    const compound = kind === "set" ? compoundSet(e, value, ctx) : undefined;
    if (compound) return `${place} ${compound.op} ${emitExpr(compound.rhs, ctx, value)}`;
    if (kind === "set") return `${place} = ${emitOwned(e.args[1]!, ctx, value)}`;
    if (!isCopy(value)) requireBound(value, "Clone", ctx);
    return isCopy(value) ? place : place + ".clone()";
  }
  if (kind === "neg")
    return emitNegOperator({ kind: "UnaryExpr", op: "-", operand: receiver, pos: e.pos }, t, ctx);
  const binary = { kind: "BinaryExpr" as const, op: kind, left: receiver, right: e.args[0]!, pos: e.pos };
  const code = arithmeticMethod(ctx.types.get(t.name), kind) && emitArithmeticOperator(binary, t, kind, PRECEDENCE[kind]!, ctx);
  if (!code) fail(`${e.callee.property}() must only read this and its operand, a number or a value of its class`, e.pos,
    "an operator method returns a new value and changes neither operand");
  return code;
}

/** `set()` of an Index: never called by name in Rust, where `t[i] = v` goes through IndexMut. */
export function isIndexSetter(info: TypeInfo, name: string): boolean {
  return operatorCalls.get(info)?.get(name) === "set";
}

/** impl IndexMut from `set(i, v) { this.items[i] = v; }`: a mutable reference to the place it writes. */
export function emitIndexSetter(s: ClassDecl, info: TypeInfo, generics: string, target: string, out: Out, ctx: Ctx): void {
  if (!isIndexSetter(info, "set")) return;
  const m = s.methods.find(m => m.name === "set")!;
  const sig = info.methods.get("set")!;
  const write = (m.body!.body[0] as { expr: AssignExpr }).expr;
  ctx.pushScope();
  const param = declareParam(m.params[0]!.name, sig.params[0]!, ctx);
  const place = emitExpr(write.target, ctx);
  ctx.popScope();
  out.line();
  out.line(`impl${generics} std::ops::IndexMut<${renderType(sig.params[0]!.ty, ctx.uses)}> for ${target} {`);
  out.line(`    fn index_mut(&mut self, ${param}) -> &mut Self::Output {`);
  out.line(`        &mut ${place}`);
  out.line("    }");
  out.line("}");
}
