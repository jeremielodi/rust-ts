// P8-1: a private record that borrows its texts, with one lifetime for all of them.
//
//   interface Entry { key: string; value: string; line: int; }      →  struct Entry<'a> { key: &'a str, value: &'a str, line: i32 }
//   function entry(key: string, value: string): Entry { ... }       →  fn entry<'a>(key: &'a str, value: &'a str, ...) -> Entry<'a>
//   const e: Entry = { key: text, value: "x", line: 1 };            →  let e: Entry = Entry { key: &text, value: "x", line: 1 };
//
// Every value of the record must come from a factory or from a literal in a `const`, and stay in
// its function: it is read, or lent to a function that reads it.
import type { CallExpr, Expr, FnDecl, LetDecl, Program, TypeRef } from "../ast.js";
import type { Ctx } from "./context.js";
import type { BorrowedReturn } from "./borrows.js";
import { moduleConstants } from "./moduleConstants.js";
import { isString, type Ty } from "./types.js";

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

/** A text that outlives the record: a literal, or a variable that is not changed or moved while the record lives. */
const kept = (e: Expr | undefined, record: string, ctx: Ctx): boolean => !!e && ((e.kind === "Literal" && e.litKind === "string") ||
  (e.kind === "Identifier" && (ctx.lastCallInputs.has(e) || ctx.recordInputs.get(e) === record)));

export function borrowRecords(program: Program, factories: FnDecl[], sites: RecordSites, ctx: Ctx): void {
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
        if (!local) clear = false;
        else if (local.type?.kind === "TypeRef") allowed.add(local.type);
      }
    }
    for (const [init, decl] of sites.locals) if (init.kind === "ObjectExpr" && decl.type?.kind === "TypeRef" && decl.type.name === record.name) {
      literals.push(init);
      allowed.add(decl.type);
    }
    if (!clear || (!makers.length && !literals.length) || sites.refs.get(record.name)?.some(ref => !allowed.has(ref))) continue;
    // Each text field: borrowed when every value that it receives is.
    const fields = [...info.fields].filter(([name, field]) => isString(field.ty) && !field.optional && [
      ...literals.map(value => kept(value.fields.find(f => f.name === name)?.value, record.name, ctx)),
      ...makers.map(fn => {
        const given = ((fn.body.body[0] as { value: Literal }).value).fields.find(f => f.name === name)?.value;
        if (given?.kind === "Literal") return true;
        if (given?.kind !== "Identifier") return false;
        const at = fn.params.findIndex(p => p.name === given.name), p = ctx.fns.get(fn.name)!.params[at];
        return !!p && isString(p.ty) && !p.input && !p.rest && (sites.calls.get(fn.name) ?? []).every(call => kept(call.args[at], record.name, ctx));
      }),
    ].every(Boolean)).map(([name]) => name);
    // A borrow of literals alone brings nothing that a static text does not.
    const given = [...literals, ...makers.map(fn => (fn.body.body[0] as { value: Literal }).value)];
    if (!fields.some(name => given.some(value => value.fields.find(f => f.name === name)?.value.kind === "Identifier"))) continue;
    ctx.borrowedFields.set(record.name, new Set(fields));
    for (const fn of makers) {
      const value = (fn.body.body[0] as { value: Literal }).value;
      const params = fields.flatMap(name => {
        const given = value.fields.find(f => f.name === name)!.value;
        return given.kind === "Identifier" ? [fn.params.findIndex(p => p.name === given.name)] : [];
      });
      const sig = ctx.fns.get(fn.name)!;
      for (const i of params) sig.params[i]!.mode = "ref";
      const plan: BorrowedReturn = { kind: "struct", param: params[0] ?? -1, params: new Set(params), value };
      ctx.borrowedReturns.set(fn.name, plan);
    }
  }
}

/** `entry(k, v)`, where the function only creates a record: the name of the record. */
export function factoryRecord(e: CallExpr, ctx: Ctx): string | undefined {
  if (e.callee.kind !== "Identifier" || ctx.lookup(e.callee.name) || !ctx.privateFns.has(e.callee.name)) return undefined;
  return ctx.fns.get(e.callee.name)?.ret.name;
}
