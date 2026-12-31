// P8-1: a private record with one lifetime per borrowed text or array.
//
//   interface Entry { key: string; value: string; line: int; }      →  struct Entry<'a, 'b> { key: &'a str, value: &'b str, line: i32 }
//   function entry(key: string, value: string): Entry { ... }       →  fn entry<'a, 'b>(key: &'a str, value: &'b str, ...) -> Entry<'a, 'b>
//   const e: Entry = { key: text, value: "x", line: 1 };            →  let e: Entry = Entry { key: &text, value: "x", line: 1 };
//
// Every value of the record must come from a factory or from a literal in a `const`, and stay in
// its function: it is read, or lent to a function that reads it.
import type { CallExpr, Expr, FnDecl, LetDecl, Program, TypeRef } from "../ast.js";
import type { Ctx } from "./context.js";
import type { BorrowedReturn } from "./borrows.js";
import { forEachNode } from "./lending.js";
import { moduleConstants } from "./moduleConstants.js";
import { containsTrait, isString, renderType, type Ty } from "./types.js";

export interface RecordSites {
  calls: Map<string, CallExpr[]>;
  refs: Map<string, TypeRef[]>;
  locals: Map<Expr, LetDecl>;
  indirect: Set<string>;
  /** The types of the parameters that only read the record. */
  readers: Set<TypeRef>;
}

const names = (t: Ty, name: string): boolean => t.name === name || t.args.some(a => names(a, name));

type Literal = Expr & { kind: "ObjectExpr" };

/** A literal text or a variable that is not changed or moved while the record lives. */
const kept = (e: Expr | undefined, record: string, ctx: Ctx): boolean => !!e && ((e.kind === "Literal" && e.litKind === "string") ||
  (e.kind === "Identifier" && (ctx.lastCallInputs.has(e) || ctx.recordInputs.get(e) === record)));

/** The variables whose value is given to another place, where it could be changed: let d = plan; [plan]; structuredClone(plan). */
function givenAway(program: Program): Set<string> {
  const found = new Set<string>();
  forEachNode(program, (n, parent) => {
    const p = parent as Expr | undefined;
    if (n.kind !== "Identifier" || !p) return;
    if (p.kind === "MemberExpr" || p.kind === "BinaryExpr" || (p.kind === "CallExpr" && !(p.callee.kind === "Identifier" && p.callee.name === "structuredClone"))) return;
    found.add((n as Expr & { kind: "Identifier" }).name);
  });
  return found;
}

export function borrowRecords(program: Program, factories: FnDecl[], sites: RecordSites, ctx: Ctx): void {
  const given = givenAway(program);
  for (const record of program.body) {
    if (record.kind !== "InterfaceDecl" || record.exported || record.typeParams?.length || record.methods.length || record.requestDefault) continue;
    const info = ctx.types.get(record.name);
    if (!info || info.isTrait || info.derive || info.layout) continue;
    // A static, or a local kept in the state of a generator, has no lifetime to borrow for.
    if ([...moduleConstants(ctx).values()].some(c => names(c.ty, record.name)) ||
        program.body.some(s => s.kind === "FnDecl" && s.generator)) continue;
    const makers = factories.filter(fn => ctx.fns.get(fn.name)?.ret.name === record.name && !ctx.fns.get(fn.name)!.ret.args.length);
    const allowed = new Set<TypeRef>(sites.readers);
    const literals: Literal[] = [];
    let clear = true;
    for (const fn of makers) {
      const s = fn.body.body[0];
      if (s?.kind !== "ReturnStmt" || s.value?.kind !== "ObjectExpr") { clear = false; break; }
      if (fn.returnType?.kind === "TypeRef") allowed.add(fn.returnType);
      for (const call of sites.calls.get(fn.name) ?? []) {
        const local = sites.locals.get(call);
        if (!local || ctx.mutated.has(local) || given.has(local.name)) clear = false;
        else if (local.type?.kind === "TypeRef") allowed.add(local.type);
      }
    }
    for (const [init, decl] of sites.locals) if (init.kind === "ObjectExpr" && decl.type?.kind === "TypeRef" && decl.type.name === record.name) {
      literals.push(init);
      if (ctx.mutated.has(decl) || given.has(decl.name)) clear = false;
      allowed.add(decl.type);
    }
    if (!clear || (!makers.length && !literals.length) || sites.refs.get(record.name)?.some(ref => !allowed.has(ref))) continue;
    // Keep the Vec type so readers can pass the field directly to a &Vec parameter.
    const fields = [...info.fields].filter(([name, field]) => {
      const t = field.ty;
      if (field.optional || field.generatorShared || (!isString(t) &&
          (t.name !== "Vec" || t.size || t.typedBytes || containsTrait(t)))) return false;
      if (!literals.every(value => kept(value.fields.find(f => f.name === name)?.value, record.name, ctx))) return false;
      return makers.every(fn => {
        const given = ((fn.body.body[0] as { value: Literal }).value).fields.find(f => f.name === name)?.value;
        if (given?.kind === "Literal") return isString(t);
        if (given?.kind !== "Identifier") return false;
        const at = fn.params.findIndex(p => p.name === given.name), p = ctx.fns.get(fn.name)!.params[at];
        return !!p && renderType(p.ty) === renderType(t) && !p.input && !p.rest && (sites.calls.get(fn.name) ?? []).every(call => kept(call.args[at], record.name, ctx));
      });
    }).map(([name]) => name);
    // A borrow of literals alone brings nothing that a static text does not.
    const values = [...literals, ...makers.map(fn => (fn.body.body[0] as { value: Literal }).value)];
    if (!fields.some(name => values.some(value => value.fields.find(f => f.name === name)?.value.kind === "Identifier"))) continue;
    const lifetimes = new Map(fields.map((name, i) => [name, i < 26 ? "'" + String.fromCharCode(97 + i) : "'field" + i]));
    ctx.borrowedFields.set(record.name, lifetimes);
    for (const fn of makers) {
      const value = (fn.body.body[0] as { value: Literal }).value;
      const params = new Map<number, string>();
      // Return arguments follow field order, even when parameters are reordered or reused.
      const result = fields.map(name => {
        const given = value.fields.find(f => f.name === name)!.value;
        if (given.kind !== "Identifier") return "'static";
        const index = fn.params.findIndex(p => p.name === given.name);
        if (!params.has(index)) params.set(index, lifetimes.get(name)!);
        return params.get(index)!;
      });
      const sig = ctx.fns.get(fn.name)!;
      for (const i of params.keys()) sig.params[i]!.mode = "ref";
      const plan: BorrowedReturn = { kind: "struct", param: params.keys().next().value ?? -1, record: { params, result }, value };
      ctx.borrowedReturns.set(fn.name, plan);
    }
  }
}

/** `entry(k, v)`, where the function only creates a record: the name of the record. */
export function factoryRecord(e: CallExpr, ctx: Ctx): string | undefined {
  if (e.callee.kind !== "Identifier" || ctx.lookup(e.callee.name) || !ctx.privateFns.has(e.callee.name)) return undefined;
  return ctx.fns.get(e.callee.name)?.ret.name;
}
