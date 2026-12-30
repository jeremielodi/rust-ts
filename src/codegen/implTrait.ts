// P8-5e: `impl Trait` in return position, found without any syntax.
//
//   function make(r: double): Shape { return new Circle(r); }  →  fn make(r: f64) -> impl Shape
//
// Every return creates the same class, and every use of the result accepts its hidden type:
// a method call, an argument, a value returned or stored as a `Shape`. Any other use, two
// different classes or a function given as a value keep `Box<dyn Shape>`. The functions that a
// module exports follow the same rules once every module is analyzed (exportedImpl.ts).
import type { CallExpr, Expr, FnDecl, LetDecl, NewExpr, Program, Stmt } from "../ast.js";
import type { Ctx, FnSig, TypeInfo } from "./context.js";
import { forEachNode } from "./lending.js";
import { isConstantDecl } from "./moduleConstants.js";
import type { Ty } from "./types.js";

/** The class created by a returned value, and undefined when it is not known. */
function created(e: Expr, locals: Map<string, LetDecl>, forwarded: (name: string) => string | undefined): string | undefined {
  // return make(n * 2): the class that make creates.
  if (e.kind === "CallExpr" && e.callee.kind === "Identifier") return forwarded(e.callee.name);
  if (e.kind === "ConditionalExpr") {
    const then = created(e.then, locals, forwarded);
    return then === created(e.else, locals, forwarded) ? then : undefined;
  }
  if (e.kind === "Identifier") {
    const decl = locals.get(e.name);
    return decl?.init && !decl.type && !decl.pattern && decl.init.kind === "NewExpr" ? created(decl.init, locals, forwarded) : undefined;
  }
  return e.kind === "NewExpr" && !(e as NewExpr).typeArgs?.length ? e.className : undefined;
}

function returnsOneClass(fn: FnDecl, ctx: Ctx, forwarded: (name: string) => string | undefined): string | undefined {
  const locals = new Map<string, LetDecl>();
  const values: Expr[] = [];
  let clear = true;
  forEachNode(fn.body, n => {
    if (n.kind === "ArrowExpr") return false;
    const s = n as Stmt;
    if (s.kind === "LetDecl") {
      if (locals.has(s.name) || fn.params.some(p => p.name === s.name)) clear = false;
      locals.set(s.name, s);
    }
    if (s.kind === "ReturnStmt" && s.value) values.push(s.value);
    return undefined;
  });
  const classes = new Set(values.map(v => created(v, locals, forwarded)));
  const [name] = classes;
  return clear && classes.size === 1 && !!name && !!ctx.types.get(name)?.isClass && !ctx.types.get(name)!.typeParams ? name : undefined;
}

/** The functions that always create the same class for a result declared as an interface. */
export function singleClassFunctions(program: Program, ctx: Ctx, exported: boolean): Map<string, FnDecl> {
  const candidates = new Map<string, FnDecl>();
  const functions = new Map<string, FnDecl>();
  for (const s of program.body) {
    if (s.kind !== "FnDecl" || !!s.exported !== exported || s.generator || s.testName || s.body.contracts?.length) continue;
    const ret = ctx.fns.get(s.name)?.ret;
    if (ret?.trait && !ret.closed) functions.set(s.name, s);
  }
  // The class of each function, through the functions that it forwards (a cycle has none).
  const classes = new Map<string, string | undefined>();
  const classOf = (name: string): string | undefined => {
    if (classes.has(name)) return classes.get(name);
    classes.set(name, undefined);
    const fn = functions.get(name);
    if (fn) classes.set(name, returnsOneClass(fn, ctx, classOf));
    return classes.get(name);
  };
  for (const [name, fn] of functions) if (classOf(name)) candidates.set(name, fn);
  return candidates;
}

/** The result of these functions is one hidden type. */
export function hideReturns(sigs: Iterable<FnSig>): void {
  for (const sig of sigs) {
    const { trait: _, ...hidden } = sig.ret;
    sig.ret = { ...hidden, impl: true };
  }
}

/** Marks the functions whose result is one hidden type. */
export function discoverImplReturns(program: Program, ctx: Ctx): void {
  const candidates = singleClassFunctions(program, ctx, false);
  if (!candidates.size) return;
  const { boxed, annotated } = refusedUses(program, ctx, new Set(candidates.keys()));
  hideReturns([...candidates.keys()].filter(name => !boxed.has(name)).map(name => ctx.fns.get(name)!));
  // const s: Shape = make(1): the variable has the hidden type too.
  for (const { fn, decl } of annotated) if (!boxed.has(fn)) decl.type = undefined;
}

/**
 * The functions with a use that needs `Box<dyn Shape>`, and the variables declared `s: Shape`.
 * `library`: the variables of the module are statics, whose type is written.
 */
export function refusedUses(program: Program, ctx: Ctx, candidates: Set<string>, library = false, traits: (name: string) => TypeInfo | undefined = name => ctx.types.get(name)):
  { boxed: Set<string>; annotated: { fn: string; decl: LetDecl }[]; called: Set<string> } {
  /** The interfaces whose methods are called on a result. */
  const called = new Set<string>();

  const boxed = new Set<string>();
  const parents = new Map<object, object | undefined>();
  const calls: CallExpr[] = [];
  forEachNode(program.body, (n, parent) => {
    parents.set(n, parent);
    if (n.kind !== "Identifier") return;
    const name = (n as { name?: string }).name!;
    if (!candidates.has(name)) return;
    const call = parent as CallExpr | undefined;
    if (call?.kind === "CallExpr" && call.callee === n) calls.push(call);
    else boxed.add(name);
  });
  // A method call on the value, or an argument of a function or method of the program.
  const accepts = (e: Expr): boolean => {
    const parent = parents.get(e) as Expr | Stmt | undefined;
    if (parent?.kind === "ExprStmt") return true;
    // return make(n): the hidden type of the function around, or its Box<dyn Shape>.
    if (parent?.kind === "ReturnStmt") {
      let scope: object | undefined = parent;
      while (scope && !["FnDecl", "ArrowExpr"].includes((scope as Stmt).kind)) scope = parents.get(scope);
      return (scope as Stmt | undefined)?.kind === "FnDecl" && ctx.fns.get((scope as FnDecl).name)?.ret.name === result(e)!.name;
    }
    if (parent?.kind === "MemberExpr") {
      const call = parents.get(parent) as Expr | undefined;
      const trait = result(e)!.name;
      if (call?.kind !== "CallExpr" || call.callee !== parent || !traits(trait)?.methods.has(parent.property)) return false;
      called.add(trait);
      return true;
    }
    return parent?.kind === "CallExpr" && parent.args.includes(e) && parent.callee.kind === "Identifier" &&
      !!ctx.fns.get(parent.callee.name)?.params[parent.args.indexOf(e)]?.ty.trait;
  };
  const types = new Map<Expr, Ty>();
  const result = (e: Expr): Ty | undefined => types.get(e);
  const annotated: { fn: string; decl: LetDecl }[] = [];
  for (const call of calls) {
    const name = (call.callee as Expr & { kind: "Identifier" }).name;
    const ret = ctx.fns.get(name)!.ret;
    types.set(call, ret);
    const decl = parents.get(call) as Stmt | undefined;
    if (decl?.kind === "LetDecl" && decl.init === call && !decl.pattern && !decl.exported && !decl.using &&
        !(parents.get(decl) === undefined && (library || isConstantDecl(decl, ctx)))) {
      const uses: Expr[] = [];
      let unique = 0;
      // The names of the function around the variable; of the whole program at the top level.
      let scope: object | undefined = decl;
      while (scope && (scope as Stmt).kind !== "FnDecl") scope = parents.get(scope);
      forEachNode(scope ?? program.body, n => {
        if (n.kind === "Identifier" && (n as { name?: string }).name === decl.name) uses.push(n as Expr);
        if ("name" in n && (n as { name?: string }).name === decl.name && n.kind !== "Identifier" && n.kind !== "TypeRef") unique++;
      });
      for (const use of uses) types.set(use, ret);
      const simple = decl.type?.kind === "TypeRef" && decl.type.name === ret.name;
      if (unique === 1 && uses.every(accepts) && (!decl.type || simple)) {
        if (decl.type) annotated.push({ fn: name, decl });
        continue;
      }
    } else if (accepts(call)) continue;
    boxed.add(name);
  }
  return { boxed, annotated, called };
}
