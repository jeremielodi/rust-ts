// P8-1b: borrowed returns and fields, with the lifetimes inferred. A private function that
// returns a slice or a field of its argument returns a reference into it, and a private
// record built by one factory keeps a borrowed string field.
import type { CallExpr, Expr, FnDecl, LetDecl, Program, Stmt, TypeRef } from "../ast.js";
import { fail, rustName, type Ctx } from "./context.js";
import { emitCall, emitExpr, emitSlice, emitStringOperation, inferType } from "./expr.js";
import { forEachNode } from "./lending.js";
import { UNKNOWN, isString, renderType, type Ty } from "./types.js";

export interface BorrowedReturn {
  kind: "array" | "text" | "struct" | "field";
  param: number;
  value: Expr;
  /** The other returns of the function: a field or an element of the same argument (P8-1). */
  others?: Set<Expr>;
}

// Only change private signatures whose callers are known. In particular a function
// passed as a callback must retain its original owned return type.
export function inferBorrows(program: Program, ctx: Ctx): void {
  const candidates = program.body.filter((s): s is FnDecl => s.kind === "FnDecl" && !s.exported &&
    !s.async && !s.generator && !s.typeParams?.length && !s.body.contracts?.length &&
    s.body.body.length === 1 && s.body.body[0]?.kind === "ReturnStmt");
  const branching = program.body.filter((s): s is FnDecl => s.kind === "FnDecl" && !s.exported && !s.async && !s.generator && !s.typeParams?.length &&
    !s.body.contracts?.length && !s.blanket && !s.cAbi && !s.constant && !candidates.includes(s) && isString(ctx.fns.get(s.name)?.ret ?? UNKNOWN));
  if (!candidates.length && !branching.length) return;
  const calls = new Map<string, CallExpr[]>();
  const refs = new Map<string, TypeRef[]>();
  const locals = new Map<Expr, LetDecl>();
  const indirect = new Set<string>();
  const seen = new WeakSet<object>();
  function scan(node: unknown, parent?: object): void {
    if (!node || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    const n = node as Expr | LetDecl | TypeRef;
    if (n.kind === "LetDecl" && n.init && !n.mutable && !n.pattern && !n.exported) locals.set(n.init, n);
    if (n.kind === "TypeRef") {
      if (!refs.has(n.name)) refs.set(n.name, []);
      refs.get(n.name)!.push(n);
    }
    if (n.kind === "Identifier" && ctx.fns.has(n.name) && !ctx.shadowedFunctions.has(n)) {
      const call = parent as CallExpr;
      if (call?.kind !== "CallExpr" || call.callee !== n) indirect.add(n.name);
      else {
        if (!calls.has(n.name)) calls.set(n.name, []);
        calls.get(n.name)!.push(call);
      }
    }
    for (const child of Object.values(node)) scan(child, node);
  }
  scan(program);
  const readers = new Set<TypeRef>();
  // Resolve accessors before factories, independent of declaration order.
  const functions = candidates.filter(fn => !indirect.has(fn.name) && calls.has(fn.name));
  for (const fn of functions) {
    const stmt = fn.body.body[0];
    if (stmt?.kind !== "ReturnStmt" || stmt.value?.kind !== "MemberExpr") continue;
    const { object, property } = stmt.value;
    if (object.kind !== "Identifier") continue;
    const param = fn.params.findIndex(p => p.name === object.name);
    const sig = ctx.fns.get(fn.name);
    const source = sig?.params[param];
    const type = fn.params[param]?.type;
    if (!sig || !source || source.mode !== "ref" || source.input || type?.kind !== "TypeRef" ||
        !isString(sig.ret) || ctx.errors.results.has(sig)) continue;
    const field = ctx.types.get(source.ty.name)?.fields.get(property);
    if (!field || !isString(field.ty) || field.optional) continue;
    readers.add(type);
    const plan: BorrowedReturn = { kind: "field", param, value: stmt.value };
    ctx.borrowedReturns.set(fn.name, plan);
    for (const call of calls.get(fn.name)!) ctx.borrowedCalls.set(call, plan);
  }
  for (const fn of [...branching, ...functions]) {
    if (indirect.has(fn.name) || !calls.has(fn.name) || ctx.borrowedReturns.has(fn.name)) continue;
    const plan = branches(fn, ctx);
    if (!plan) continue;
    ctx.borrowedReturns.set(fn.name, plan);
    for (const call of calls.get(fn.name)!) ctx.borrowedCalls.set(call, plan);
  }
  for (const fn of functions) {
    if (ctx.borrowedReturns.get(fn.name)?.others) continue;
    const stmt = fn.body.body[0];
    if (stmt?.kind !== "ReturnStmt" || !stmt.value) continue;
    const value = stmt.value;
    const sig = ctx.fns.get(fn.name);
    if (!sig || ctx.errors.results.has(sig) || sig.params.some(p => p.input || p.rest)) continue;
    const sites = calls.get(fn.name)!;
    if (value.kind === "CallExpr" && value.callee.kind === "MemberExpr") {
      const {object, property} = value.callee;
      if (object.kind !== "Identifier") continue;
      const param = fn.params.findIndex(p => p.name === object.name);
      const source = sig.params[param];
      if (!source || source.mode !== "ref" || renderType(source.ty) !== renderType(sig.ret)) continue;
      const kind = property === "subarray" && source.ty.name === "Vec" ? "array"
        : property === "slice" && isString(source.ty) ? "text" : undefined;
      if (!kind) continue;
      const plan: BorrowedReturn = { kind, param, value };
      ctx.borrowedReturns.set(fn.name, plan);
      for (const call of sites) ctx.borrowedCalls.set(call, plan);
    }
    // A private record with a single construction path. All its explicit type
    // references must belong to this factory or its immutable local results.
    if (value.kind !== "ObjectExpr" || !value.fields.length) continue;
    const record = program.body.find(s => s.kind === "InterfaceDecl" && s.name === sig.ret.name);
    if (record?.kind !== "InterfaceDecl" || record.exported || record.typeParams?.length ||
        record.methods.length || record.requestDefault || sig.ret.args.length) continue;
    const field = value.fields.find(({value}) => value.kind === "Identifier" &&
      fn.params.some((p,i) => p.name === value.name && isString(sig.params[i]!.ty)));
    if (!field || field.value.kind !== "Identifier") continue;
    const arg = field.value;
    const param = fn.params.findIndex(p => p.name === arg.name);
    const stored = ctx.types.get(record.name)?.fields.get(field.name);
    if (!stored || !isString(stored.ty) || stored.optional) continue;
    const allowed = new Set([fn.returnType]);
    if (!sites.every(call => {
      const local = locals.get(call);
      const input = call.args[param];
      if (!local || !input || !(input.kind === "Literal" && input.litKind === "string" ||
          input.kind === "Identifier" && ctx.lastCallInputs.has(input))) return false;
      allowed.add(local.type);
      return true;
    })) continue;
    if (refs.get(record.name)?.some(ref => !allowed.has(ref) && !readers.has(ref))) continue;
    if (value.fields.some(f => f !== field && f.value.kind !== "Literal")) continue;
    sig.params[param]!.mode = "ref";
    ctx.borrowedFields.set(record.name, field.name);
    ctx.borrowedReturns.set(fn.name, { kind: "struct", param, value });
  }
}

/** Every return reads a string field, or a string of an array, of the same argument: `p.a`, `names[i]`. */
function branches(fn: FnDecl, ctx: Ctx): BorrowedReturn | undefined {
  const sig = ctx.fns.get(fn.name);
  if (!sig || !isString(sig.ret) || ctx.errors.results.has(sig) || sig.params.some(p => p.input || p.rest)) return undefined;
  const values: Expr[] = [];
  let clear = true;
  forEachNode(fn.body, n => {
    if (n.kind === "ArrowExpr" || n.kind === "TryStmt" || n.kind === "MatchExpr" || n.kind === "SwitchStmt") clear = false;
    if (n.kind === "LetDecl" && fn.params.some(p => p.name === (n as LetDecl).name)) clear = false;
    if (n.kind === "ReturnStmt") {
      const value = (n as Stmt & { kind: "ReturnStmt" }).value;
      if (value) values.push(value);
    }
    return undefined;
  });
  const [first] = values;
  if (!clear || !first) return undefined;
  const base = (e: Expr): string | undefined => {
    if (e.kind !== "MemberExpr" && e.kind !== "IndexExpr" || e.object.kind !== "Identifier" || (e.kind === "MemberExpr" && (e.nonNull || e.optional))) return undefined;
    const p = sig.params.find(p => p.name === (e.object as { name?: string }).name);
    if (!p || p.mode !== "ref") return undefined;
    if (e.kind === "IndexExpr") return p.ty.name === "Vec" && !p.ty.size && isString(p.ty.args[0]!) ? p.name : undefined;
    const field = ctx.types.get(p.ty.name)?.fields.get(e.property);
    return field && isString(field.ty) && !field.optional && !ctx.types.get(p.ty.name)!.typeParams ? p.name : undefined;
  };
  const name = base(first);
  if (!name || values.some(v => base(v) !== name)) return undefined;
  return { kind: "field", param: sig.params.findIndex(p => p.name === name), value: first, others: new Set(values) };
}

/** A call of a function that returns a borrow, used as a value: an owned copy. */
export function borrowedCallCode(e: CallExpr, code: string, ctx: Ctx): string {
  const borrow = ctx.borrowedCalls.get(e);
  return !borrow ? code : code + (borrow.kind === "array" ? ".to_vec()" :
    borrow.kind === "field" ? ".to_owned()" : ".into_owned()");
}

/** A read of the borrowed field of a record, as an owned value. */
export function borrowedFieldRead(e: Expr, ctx: Ctx): boolean {
  return e.kind === "MemberExpr" && ctx.borrowedFields.size > 0 &&
    ctx.borrowedFields.get(inferType(e.object, ctx).name) === e.property;
}

/** The value of the borrowed field in the literal of its record: the reference itself. */
export function borrowedFieldValue(field: { name: string; value: Expr }, label: string, ctx: Ctx): string | undefined {
  return ctx.borrowedFields.get(label) === field.name ? emitExpr(field.value, ctx) : undefined;
}

/** The return type of a function that returns a borrow. */
export function borrowedReturnType(borrow: BorrowedReturn | undefined, ret: Ty, ctx: Ctx): string | undefined {
  return borrow?.kind === "array" ? " -> &'a [" + renderType(ret.args[0]!, ctx.uses) + "]"
    : borrow?.kind === "field" ? " -> &'a str"
    : borrow?.kind === "text" ? " -> std::borrow::Cow<'a, str>"
    : borrow?.kind === "struct" ? " -> " + ret.name + "<'a>"
    : undefined;
}

/** The parameter that a returned borrow comes from: `&'a [T]`, `&'a str`, `&'a T`. */
export function borrowedParam(rn: string, t: Ty, type: string, borrow: BorrowedReturn["kind"], ctx: Ctx): string {
  if (borrow === "array") return rn + ": &'a [" + renderType(t.args[0]!, ctx.uses) + "]";
  return rn + ": &'a " + (type === "String" ? "str" : type);
}

/** The returned value of a function that returns a borrow; undefined for the other returns. */
export function emitBorrowedReturn(value: Expr, ret: Ty, ctx: Ctx): string | undefined {
  const borrow = ctx.borrowedReturns.get(ctx.currentFn);
  if (borrow?.others?.has(value) && (value.kind === "IndexExpr" || value.kind === "MemberExpr"))
    return value.kind === "MemberExpr" && ctx.borrowedFields.get(inferType(value.object, ctx).name) === value.property ? emitExpr(value, ctx) : "&" + emitExpr(value, ctx);
  if (borrow?.value === value && borrow.kind === "field" && value.kind === "MemberExpr") {
    const alreadyBorrowed = ctx.borrowedFields.get(inferType(value.object, ctx).name) === value.property;
    return (alreadyBorrowed ? "" : "&") + emitExpr(value, ctx);
  }
  if (borrow?.value === value && value.kind === "CallExpr" && value.callee.kind === "MemberExpr") {
    const recv = emitExpr(value.callee.object, ctx);
    return borrow.kind === "array" ? emitSlice(value, recv, ret.args[0]!, ctx, true)
      : emitStringOperation(value, "slice", recv, ctx, true);
  }
  return undefined;
}

/** `const part = prefix(text, 3)` at the last use of its input: the borrow, without a copy. */
export function emitBorrowedLet(s: LetDecl, declared: Ty | undefined, ctx: Ctx): string | undefined {
  if (s.mutable || s.init?.kind !== "CallExpr") return undefined;
  const borrow = ctx.borrowedCalls.get(s.init);
  const input = borrow && s.init.args[borrow.param];
  if (!borrow || !input || !(input.kind === "Identifier" && ctx.lastCallInputs.has(input) ||
      input.kind === "Literal" && input.litKind === "string")) return undefined;
  const ty = inferType(s.init, ctx);
  if (declared && renderType(declared) !== renderType(ty)) fail("incompatible view type", s.pos);
  const rn = rustName(s.name);
  const init = emitCall(s.init, ctx);
  const sliceView = borrow.kind === "array";
  ctx.declare(s.name, { rustName: rn, ty, mutable: false, decl: s, mode: "ref", sliceView });
  return borrow.kind === "text" ? `let ${rn}: &str = &${init};` : `let ${rn} = ${init};`;
}
