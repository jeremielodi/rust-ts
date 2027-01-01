// `const two = (n: int): string => ...;` at the top level, called from a function.
//
// A Rust closure lives in main, where a function cannot reach it: the arrow becomes a function,
// `fn two(n: i32) -> String`. An arrow that only main uses stays a closure, which can read the
// variables around it.
import type { ArrowExpr, FnDecl, LetDecl, Program, Stmt, TypeNode } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { callbackType } from "./expr.js";
import { freeReads, isLibrary } from "./moduleConstants.js";
import { isKnown } from "./types.js";

/** The functions whose result was not written: its type comes from the body. */
const inferred = new WeakMap<FnDecl, ArrowExpr>();

type Arrow = LetDecl & { init: ArrowExpr };
const isArrow = (s: Stmt): s is Arrow => s.kind === "LetDecl" && !s.mutable && !s.pattern && !s.type && s.init?.kind === "ArrowExpr" &&
  s.init.params.every(p => p.type || p.defaultValue || p.rest) && !s.init.params.some(p => isExpress(p.type));

/** Route handlers and layers are lowered by the Express modules. */
const isExpress = (t: TypeNode | undefined): boolean => t?.kind === "TypeRef" && ["Request", "Response", "NextFunction"].includes(t.name.split(".").at(-1)!);

const isVoid = (t: TypeNode | undefined): boolean => t?.kind === "TypeRef" && t.name === "void";

export function toFunction(s: LetDecl & { init: ArrowExpr }): FnDecl {
  const arrow = s.init;
  const body: FnDecl["body"] = arrow.body.kind === "Block" ? arrow.body
    : { kind: "Block", pos: arrow.pos, body: [isVoid(arrow.returnType) ? { kind: "ExprStmt", expr: arrow.body, pos: arrow.body.pos } : { kind: "ReturnStmt", value: arrow.body, pos: arrow.body.pos }] };
  const fn: FnDecl = { kind: "FnDecl", name: s.name, params: arrow.params, returnType: arrow.returnType, body, exported: !!s.exported, pos: s.pos,
    ...(arrow.async && { async: true }), ...(s.comments && { comments: s.comments }), ...(s.after && { after: s.after }) };
  if (!arrow.returnType) inferred.set(fn, arrow);
  return fn;
}

/** Before the declarations are collected: the arrows that functions call become functions. */
export function liftArrows(program: Program, ctx: Ctx): void {
  if (!program.body.some(isArrow)) return;
  // An arrow that becomes a function can call another one.
  for (let changed = true; changed;) {
    changed = false;
    const read = freeReads(program);
    program.body.forEach((s, i) => {
      if (!isArrow(s) || !(s.exported || s.init.lifted || isLibrary(ctx) || read.has(s.name))) return;
      program.body[i] = toFunction(s);
      changed = true;
    });
  }
}

/** The results that the source does not write, once the types and the functions are known. */
export function inferArrowResults(program: Program, ctx: Ctx): void {
  let waiting = program.body.filter((s): s is FnDecl => s.kind === "FnDecl" && inferred.has(s));
  while (waiting.length) {
    const names = new Set(waiting.map(fn => fn.name));
    const next = waiting.filter(fn => {
      const arrow = inferred.get(fn)!;
      // The result of a function whose own result is still unknown.
      let blocked = false;
      const walk = (n: unknown): void => {
        if (blocked || !n || typeof n !== "object") return;
        if (Array.isArray(n)) return n.forEach(walk);
        const x = n as { kind?: string; name?: string };
        if (x.kind === "Identifier" && names.has(x.name!)) blocked = true;
        else Object.values(n).forEach(walk);
      };
      walk(arrow.body);
      if (blocked) return true;
      const sig = ctx.fns.get(fn.name)!;
      // The signature has the types: an optional `s?: string` is an Option there.
      const t = arrow.async ? undefined : callbackType({ ...arrow, params: arrow.params.map(p => ({ ...p, type: undefined })) }, sig.params.map(p => p.ty), ctx, true);
      if (!t || !isKnown(t)) annotate(fn);
      sig.ret = t;
      const only = fn.body.body[0];
      if (t.name === "()" && arrow.body.kind !== "Block" && only?.kind === "ReturnStmt")
        fn.body.body[0] = { kind: "ExprStmt", expr: only.value!, pos: only.pos };
      return false;
    });
    if (next.length === waiting.length) annotate(next[0]!);
    waiting = next;
  }
}

function annotate(fn: FnDecl): never {
  return fail(`write the type of the result of \`${fn.name}\``, fn.pos, `const ${fn.name} = (...): Type => ...;`);
}

/**
 * `const fail = (status: int, message: string): HttpError => ...;` in the file of a server: the
 * routes that call it run on several threads. It becomes a function before the Express modules
 * read the constants of the file as shared state.
 */
export function liftServerArrows(program: Program): void {
  const called = new Set<string>();
  const walk = (n: unknown, nested: boolean): void => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(x => walk(x, nested));
    const x = n as { kind?: string; callee?: { kind?: string; name?: string } };
    if (nested && x.kind === "CallExpr" && x.callee?.kind === "Identifier") called.add(x.callee.name!);
    const inside = nested || x.kind === "ArrowExpr" || x.kind === "FnDecl" || x.kind === "ClassDecl";
    Object.values(n).forEach(value => walk(value, inside));
  };
  walk(program.body, false);
  program.body.forEach((s, i) => { if (isArrow(s) && called.has(s.name)) program.body[i] = toFunction(s); });
}
