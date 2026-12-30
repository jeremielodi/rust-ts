// P8-1b: borrowed returns and fields, with the lifetimes inferred. A private function that
// returns a slice or a field of its argument returns a reference into it, and a private
// record built by one factory keeps a borrowed string field.
import type { CallExpr, Expr, FnDecl, LetDecl, Program, Stmt, TypeRef } from "../ast.js";
import { fail, rustName, type Ctx, type FnSig } from "./context.js";
import { borrowRecords } from "./borrowedRecords.js";
import { emitCall, emitExpr, emitSlice, emitStringOperation, inferType, rustStringLiteral } from "./expr.js";
import { forEachNode } from "./lending.js";
import { requireBound } from "./generics.js";
import { UNKNOWN, containsTrait, isCopy, isString, renderType, type Ty } from "./types.js";

export interface BorrowedReturn {
  kind: "array" | "text" | "struct" | "field";
  param: number;
  value: Expr;
  /** The other returns of the function: a field or an element of the same argument (P8-1). */
  others?: Set<Expr>;
  /** The parameters that a record borrows (borrowedRecords.ts). */
  params?: Set<number>;
}

// Only change private signatures whose callers are known. In particular a function
// passed as a callback must retain its original owned return type.
export function inferBorrows(program: Program, ctx: Ctx): void {
  const candidates = program.body.filter((s): s is FnDecl => s.kind === "FnDecl" && !s.exported &&
    !s.async && !s.generator && !s.constant && !s.body.contracts?.length &&
    s.body.body.length === 1 && s.body.body[0]?.kind === "ReturnStmt");
  const branching = program.body.filter((s): s is FnDecl => s.kind === "FnDecl" && !s.exported && !s.async && !s.generator &&
    !s.body.contracts?.length && !s.blanket && !s.cAbi && !s.constant && !candidates.includes(s) && lendable(ctx.fns.get(s.name)?.ret ?? UNKNOWN, ctx));
  const literals = program.body.some(s => s.kind === "InterfaceDecl" && !s.exported && !s.typeParams?.length && !s.methods.length);
  if (!candidates.length && !branching.length && !literals) return;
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
  for (const s of program.body) if (s.kind === "FnDecl" && !s.async && !s.generator && !s.exported)
    s.params.forEach((p, i) => { if (p.type?.kind === "TypeRef" && ctx.fns.get(s.name)?.params[i]?.mode === "ref") readers.add(p.type); });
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
  }
  borrowRecords(program, functions, { calls, refs, locals, indirect, readers }, ctx);
}

/** Every return reads a string field, or a string of an array, of the same argument: `p.a`, `names[i]`. */
function branches(fn: FnDecl, ctx: Ctx): BorrowedReturn | undefined {
  const sig = ctx.fns.get(fn.name);
  if (!sig || !lendable(sig.ret, ctx) || fn.typeParams?.some(p => p.const || p.associated || names(sig.ret, p.name)) || ctx.errors.results.has(sig) || sig.params.some(p => p.input || p.rest)) return undefined;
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
  // `p.a`, `names[i]`, `grid.rows[i].cells`: the parameter, and the type of the place.
  const place = (e: Expr): { name: string; ty: Ty } | undefined => {
    if (e.kind === "Identifier") {
      const p = sig.params.find(p => p.name === e.name);
      return p && p.mode === "ref" && !p.ty.trait ? { name: p.name, ty: p.ty } : undefined;
    }
    if ((e.kind !== "MemberExpr" && e.kind !== "IndexExpr") || e.optional || (e.kind === "MemberExpr" && e.nonNull)) return undefined;
    const from = place(e.object);
    if (!from) return undefined;
    if (e.kind === "IndexExpr") return from.ty.name === "Vec" && !from.ty.size && !from.ty.typedBytes ? { name: from.name, ty: from.ty.args[0]! } : undefined;
    const info = ctx.types.get(from.ty.name), field = info?.fields.get(e.property);
    return field && !field.optional && !field.boxedLink && !field.generatorShared && !info!.typeParams?.some(p => names(field.ty, p.name)) && !info!.layout ? { name: from.name, ty: field.ty } : undefined;
  };
  const base = (e: Expr): string | undefined => {
    const found = e.kind === "Identifier" ? undefined : place(e);
    return found && renderType(found.ty) === renderType(sig.ret) ? found.name : undefined;
  };
  const name = base(first);
  if (!name || values.some(v => base(v) !== name)) return undefined;
  return { kind: "field", param: sig.params.findIndex(p => p.name === name), value: first, others: new Set(values) };
}

const names = (t: Ty, name: string): boolean => t.name === name || t.args.some(a => names(a, name));

/** `export function last(xs: Item[]): Item`: a borrow too, when no module uses the function as a value. */
export function inferExportedBorrows(units: { program: Program; ctx: Ctx }[], root: { ctx: Ctx }): void {
  const plans = new Map<FnSig, { home: Ctx; name: string; plan: BorrowedReturn }>();
  for (const { program, ctx } of units) if (ctx !== root.ctx) for (const s of program.body) {
    if (s.kind !== "FnDecl" || !s.exported || s.async || s.generator || s.body.contracts?.length || s.blanket || s.cAbi || s.constant || s.testName) continue;
    const plan = ctx.express ? undefined : branches(s, ctx), sig = ctx.fns.get(s.name);
    if (plan && sig) plans.set(sig, { home: ctx, name: s.name, plan });
  }
  if (!plans.size) return;
  const calls: { ctx: Ctx; sig: FnSig; call: CallExpr }[] = [];
  for (const { program, ctx } of units) {
    for (const ns of ctx.namespaces.values()) for (const sig of ns.functions.values()) plans.delete(sig);
    const callees = new Set<object>();
    forEachNode(program, n => {
      const x = n as Expr;
      const callee = x.kind === "CallExpr" && x.callee.kind === "Identifier" ? x.callee : undefined;
      const sig = callee && !ctx.shadowedFunctions.has(callee) ? ctx.fns.get(callee.name) : undefined;
      if (sig && plans.has(sig)) {
        callees.add(callee!);
        calls.push({ ctx, sig, call: x as CallExpr });
      }
      if (x.kind === "Identifier" && !callees.has(x) && !ctx.shadowedFunctions.has(x) && ctx.fns.has(x.name)) plans.delete(ctx.fns.get(x.name)!);
      return undefined;
    });
  }
  for (const { home, name, plan } of plans.values()) home.borrowedReturns.set(name, plan);
  for (const { ctx, sig, call } of calls) if (plans.has(sig)) ctx.borrowedCalls.set(call, plans.get(sig)!.plan);
}

/** A value that a function can return as a reference: a text, an array or a plain structure. */
function lendable(t: Ty, ctx: Ctx): boolean {
  if (isString(t)) return true;
  if (isCopy(t) || containsTrait(t) || t.typedBytes || t.size) return false;
  const info = ctx.types.get(t.name);
  return t.name === "Vec" || (!!info && !info.nativeType && !info.isTrait && !info.parameter && !info.unionInfo && !t.closed);
}

/** Methods of a text that Rust has on `&str` too. */
const TEXT_READS = new Set(["toUpperCase", "toLowerCase", "trim", "startsWith", "endsWith", "includes"]);

/** `keyOf(e).length`, `pick(rows, 1)[0]`, `last(users).name`: read through the reference. */
export function readsBorrow(object: Expr, reader: Expr, ctx: Ctx): void {
  if (object.kind !== "CallExpr") return;
  // `last(xs).f(xs.pop())`: the argument may change what the receiver borrows.
  if (reader.kind === "CallExpr" && !reader.args.every(a => ["Literal", "Identifier", "MemberExpr", "ArrowExpr"].includes(a.kind))) return;
  if (reader.kind === "CallExpr" && isString(inferType(object, ctx)) &&
      !(reader.callee.kind === "MemberExpr" && TEXT_READS.has(reader.callee.property) && reader.args.every(a => a.kind === "Literal"))) return;
  ctx.readInPlace.add(object);
}

/** A call of a function that returns a borrow, used as a value: an owned copy. */
export function borrowedCallCode(e: CallExpr, code: string, ctx: Ctx, owned = false): string {
  const borrow = ctx.borrowedCalls.get(e);
  if (!borrow || (!owned && borrow.kind !== "text" && ctx.readInPlace.has(e))) return code;
  if (borrow.kind !== "field") return code + (borrow.kind === "array" ? ".to_vec()" : ".into_owned()");
  const t = inferType(e, ctx);
  if (isString(t)) return code + ".to_owned()";
  requireBound(t, "Clone", ctx);
  return code + ".clone()";
}

/** A read of the borrowed field of a record, as an owned value. */
export function borrowedFieldRead(e: Expr, ctx: Ctx): boolean {
  return e.kind === "MemberExpr" && ctx.borrowedFields.size > 0 &&
    !!ctx.borrowedFields.get(inferType(e.object, ctx).name)?.has(e.property);
}

/** The value of the borrowed field in the literal of its record: the reference itself. */
export function borrowedFieldValue(field: { name: string; value: Expr }, label: string, ctx: Ctx): string | undefined {
  if (!ctx.borrowedFields.get(label)?.has(field.name)) return undefined;
  const { value } = field;
  if (value.kind === "Literal") return rustStringLiteral(String(value.value));
  // A variable of the function, or a parameter that is already a `&str`.
  const code = emitExpr(value, ctx);
  return value.kind === "Identifier" && ctx.lookup(value.name)?.mode !== "ref" ? "&" + code : code;
}

/** The return type of a function that returns a borrow. */
export function borrowedReturnType(borrow: BorrowedReturn | undefined, ret: Ty, ctx: Ctx): string | undefined {
  return borrow?.kind === "array" ? " -> &'a [" + renderType(ret.args[0]!, ctx.uses) + "]"
    : borrow?.kind === "field" ? " -> &'a " + (isString(ret) ? "str" : renderType(ret, ctx.uses))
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
    return value.kind === "MemberExpr" && !!ctx.borrowedFields.get(inferType(value.object, ctx).name)?.has(value.property) ? emitExpr(value, ctx) : "&" + emitExpr(value, ctx);
  if (borrow?.value === value && borrow.kind === "field" && value.kind === "MemberExpr") {
    const alreadyBorrowed = !!ctx.borrowedFields.get(inferType(value.object, ctx).name)?.has(value.property);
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
