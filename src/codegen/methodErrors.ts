// P8-9e: the errors of methods and constructors reach a try/catch, from any module.
//
//   class Account { withdraw(n: int): void { if (n > this.balance) throw new Error("..."); ... } }
//     →  fn withdraw(&mut self, n: i32) -> Result<(), crate::RustTsError>
//   constructor(n: int) { if (n < 0) throw new RangeError("..."); this.n = n; }
//     →  fn new(n: i32) -> Result<Self, crate::RustTsError>
//
// As for functions (errors.ts), only the methods whose errors can reach a try change. The
// methods of an interface and those of its classes have one Rust signature: they change together.
// Which ones change depends on every module of the program, so they are chosen once all are analyzed.
import type { ArrowExpr, ClassDecl, Expr, MethodDecl, Program, ThrowStmt } from "../ast.js";
import { isAssignMethod } from "./assignOperators.js";
import { inferBorrows } from "./borrows.js";
import { isIteratorNext } from "./classIterators.js";
import { fail, type Ctx, type FnSig, type MethodInfo, type TypeInfo } from "./context.js";
import { DISPOSE } from "./dispose.js";
import { checkErrors, declared, fallible, followErrors } from "./errors.js";
import { giveArrow } from "./callbackParams.js";
import { declaredShapes, storedArrowSig } from "./storedErrors.js";
import { forEachNode } from "./lending.js";
import { declaresOperator } from "./operatorBounds.js";
import type { Ty } from "./types.js";
import { arithmeticTraits } from "./operators.js";
import { isIndexSetter } from "./operatorInterfaces.js";

/** Rust calls these methods itself, through a trait whose signature has no error. */
function roleOf(name: string, info: TypeInfo): string | undefined {
  if (name === DISPOSE) return "Rust calls it when the value goes away";
  if (isIteratorNext(info, name) || (name === "return" && isIteratorNext(info, "next"))) return "the loops call it";
  const operators = info.operators;
  if (operators && ([...operators.arithmetic.values()].includes(name) || operators.index === name || operators.indexMut === name) ||
      isIndexSetter(info, name) || isAssignMethod(info, name)) return "it is an operator in Rust";
  const standard = info.standard;
  if (standard && ((name === "toString" && standard.display) || (name === "equals" && standard.equality) || (name === "compareTo" && standard.order) ||
      (name === "hashCode" && standard.hashCode) || (name === "default" && standard.factory))) return "Rust uses it to show, compare or create the values";
  return undefined;
}

/** `add(line: Line): Line` that throws stays a method: only a class that declares `Add` needs its operator. */
export function keepMethods(ctx: Ctx): void {
  for (const info of ctx.types.values()) for (const [op, name] of info.operators?.arithmetic ?? []) {
    const sig = info.methods.get(name);
    if (sig && fallible(sig, ctx) && !declaresOperator(info, arithmeticTraits[op])) info.operators!.arithmetic.delete(op);
  }
}

/** Why a method cannot return its errors. */
function obstacle(m: MethodDecl, info: TypeInfo, sig: MethodInfo): string | undefined {
  if (sig.lends) return "it lends its value (@lends)";
  if (m.body?.contracts?.some(c => c.kind === "ensures")) return "it has ensures contracts";
  return roleOf(m.name, info);
}

/** The method returns a Result: refused where Rust, or a contract, needs its plain value. */
export function checkFallible(m: MethodDecl, info: TypeInfo, sig: MethodInfo): void {
  const reason = obstacle(m, info, sig);
  if (reason) fail(`the errors of \`${info.name}.${m.name}\` reach a try/catch, and ${reason}`, m.pos, "catch the errors inside the method, or throw them from another method");
}

/** The calls written in the fields of a class: their errors leave its constructor. */
export function fieldErrors(s: ClassDecl, info: TypeInfo, ctx: Ctx): void {
  for (const f of s.fields) if (f.init?.kind === "ArrowExpr" && !f.init.async) keptFieldErrors(f.init, info.fields.get(f.name)?.ty, ctx);
  const owner = info.ctor;
  if (!owner) return;
  const add = (node: object, kind: "call" | "method", pos: number, callee: FnSig | undefined) => {
    if (!callee) return;
    const site = { node, kind, callee, owner, target: "fn" as const, lexicalTry: false, pos };
    ctx.errors.sites.push(site);
    ctx.errors.byNode.set(node, site);
  };
  for (const f of s.fields) if (f.init) forEachNode(f.init, n => {
    if (n.kind === "ArrowExpr") return false;
    const e = n as import("../ast.js").Expr;
    if (e.kind === "NewExpr") add(e, "method", e.pos, ctx.types.get(e.className)?.ctor);
    if (e.kind !== "CallExpr") return undefined;
    const c = e.callee;
    if (c.kind === "Identifier") add(e, "call", e.pos, ctx.fns.get(c.name));
    else if (c.kind === "MemberExpr" && c.object.kind === "Identifier") add(e, "method", e.pos, ctx.types.get(c.object.name)?.methods.get(c.property));
    return undefined;
  });
}

/** `onError: (n: int) => int = n => check(n);`: the errors of a function that a field holds from the start. */
function keptFieldErrors(arrow: ArrowExpr, wanted: Ty | undefined, ctx: Ctx): void {
  const sig = storedArrowSig(arrow);
  giveArrow(arrow, sig);
  const fn = wanted?.name === "Option" ? wanted.args[0] : wanted;
  ctx.errors.stored.push({ sig, params: arrow.params.length, arrow: true, pos: arrow.pos, ...(fn?.name === "Fn" && { wanted: fn }) });
  let caught = false;
  forEachNode(arrow.body, n => { if (n.kind === "TryStmt") caught = true; });
  if (caught) return;
  forEachNode(arrow.body, n => {
    if (n.kind === "ArrowExpr") return false;
    const e = n as Expr | ThrowStmt;
    const callee = e.kind === "NewExpr" ? ctx.types.get(e.className)?.ctor
      : e.kind === "CallExpr" && e.callee.kind === "Identifier" && !ctx.isForeign(e.callee.name) ? ctx.fns.get(e.callee.name) : undefined;
    if (!callee && e.kind !== "ThrowStmt") return undefined;
    const site = { node: n, kind: callee ? "call" as const : "throw" as const, ...(callee && { callee }), owner: sig, target: "fn" as const, lexicalTry: false, pos: e.pos };
    ctx.errors.sites.push(site);
    ctx.errors.byNode.set(n, site);
    return undefined;
  });
}

/** A field whose value is computed by a call: the class needs a constructor signature, which can fail. */
export function computesFields(s: ClassDecl): boolean {
  let calls = false;
  for (const f of s.fields) if (f.init) forEachNode(f.init, n => {
    if (n.kind === "CallExpr" || n.kind === "NewExpr") calls = true;
    return n.kind !== "ArrowExpr";
  });
  return calls;
}

export interface ErrorUnit {
  program: Program;
  ctx: Ctx;
}

/** The functions and methods that other programs can call, when they compile the same modules. */
function visible(units: ErrorUnit[], root: ErrorUnit): Set<FnSig> {
  const found = new Set<FnSig>();
  for (const unit of units) if (unit !== root) for (const shape of declaredShapes(unit.ctx).shapes) found.add(shape);
  for (const unit of units) if (unit !== root) for (const s of unit.program.body) {
    if (s.kind === "FnDecl" && s.exported && !s.cAbi && !s.constant && !s.blanket && !s.generator && !s.body.contracts?.some(c => c.kind === "ensures"))
      found.add(unit.ctx.fns.get(s.name)!);
    if ((s.kind !== "ClassDecl" && s.kind !== "InterfaceDecl") || !s.exported) continue;
    const info = unit.ctx.types.get(s.name)!;
    if (s.kind === "ClassDecl" && info.ctor) found.add(info.ctor);
    for (const m of s.methods) {
      const sig = info.methods.get(m.name)!;
      if (!obstacle(m, info, sig)) found.add(sig);
    }
  }
  return found;
}

/**
 * Follows the errors through all the modules: `try { service.find(1) }` catches what another
 * module throws. `shared`: other programs use these modules, whose Rust cannot depend on this
 * one, so everything they export returns its errors.
 */
export function linkErrors<T extends ErrorUnit>(units: T[], root: T, shared: boolean, at: (unit: T, action: () => void) => void): void {
  if (units.length < 2) return;
  const before = units.map(u => u.ctx.errors.results);
  followErrors(units.map(u => u.ctx), shared ? visible(units, root) : undefined);
  units.forEach((unit, i) => {
    at(unit, () => checkErrors(unit.ctx));
    keepMethods(unit.ctx);
    const { program, ctx } = unit;
    // A function that returns its errors no longer lends its result.
    const own = [...ctx.fns.values(), ...[...ctx.types.values()].flatMap(t => [...t.methods.values()])];
    if (!own.some(sig => ctx.errors.results.has(declared(sig)) !== before[i]!.has(declared(sig)))) return;
    ctx.borrowedReturns.clear();
    ctx.borrowedFields.clear();
    ctx.borrowedCalls = new WeakMap();
    at(unit, () => inferBorrows(program, ctx));
  });
}
