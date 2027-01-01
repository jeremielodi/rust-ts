// Express error handlers are continuations, not Axum request layers. Expand only
// explicit next(error) sites. A surrounding try/catch still handles ordinary throws.
import type { ArrowExpr, Block, CallExpr, Expr, FnDecl, Param, Program, Stmt, ThrowStmt } from "../ast.js";
import { ERROR_TYPES } from "./types.js";
import { fail, forEachExpr } from "./context.js";
import { collectNames, declaredNames, forEachStmt, type ExpressApp } from "./express.js";
import { WHOLE_PATH } from "./expressRequest.js";
import { fileCallbacks } from "./expressFileDone.js";
import { catchThrown, checkHandlerNames, mayThrow, type ThrownScope } from "./expressThrown.js";

type Handler = { params: Param[]; body: Block; pos: number };
const handlers = new WeakMap<ExpressApp, Handler[]>();
export function errorHandlerAfter(app: ExpressApp, registration: number): number {
  return handlers.get(app)?.find(h => h.pos > registration)?.pos ?? -1;
}

function asBlock(fn: ArrowExpr | FnDecl): Block {
  return fn.body.kind === "Block" ? fn.body :
    { kind: "Block", body: [{ kind: "ExprStmt", expr: fn.body, pos: fn.pos }], pos: fn.pos };
}

export function collectErrorHandlers(app: ExpressApp, program: Program, stmts: Stmt[], removed: Set<Stmt>) {
  const list: Handler[] = [];
  const consumed = new Set<FnDecl>();
  for (const s of stmts) {
    if (s.kind !== "ExprStmt" || s.expr.kind !== "CallExpr") continue;
    const call = s.expr, callee = call.callee;
    if (callee.kind !== "MemberExpr" || callee.property !== "use" || callee.object.kind !== "Identifier" ||
        callee.object.name !== app.app || call.args.length !== 1) continue;
    const arg = call.args[0]!;
    const local = arg.kind === "Identifier" ? stmts.find(d =>
      d.kind === "LetDecl" && !d.mutable && d.name === arg.name && d.init?.kind === "ArrowExpr") : undefined;
    const fn = arg.kind === "ArrowExpr" ? arg :
      local?.kind === "LetDecl" && local.init?.kind === "ArrowExpr" ? local.init :
      arg.kind === "Identifier" ? program.body.find((d): d is FnDecl => d.kind === "FnDecl" && d.name === arg.name) : undefined;
    if (!fn || fn.params.length !== 4) continue;
    if (call.pos < app.decl.pos || call.awaited || fn.async || (fn.kind === "FnDecl" && fn.typeParams?.length))
      fail("register synchronous error middleware after creating the application", call.pos);
    // (err: HttpError, ...): an interface that extends Error, declared here or imported (errorFields.ts).
    const first = fn.params[0]!.type;
    const fields = first?.kind === "TypeRef" && (program.body.some(d => d.kind === "InterfaceDecl" && d.error && d.name === first.name) ||
      program.imports?.some(imp => imp.bindings.some(b => b.local === first.name)));
    const expected = [fields ? first.name : "Error", "express:Request", "express:Response", "express:NextFunction"];
    fn.params.forEach((p, i) => {
      if (p.pattern || p.defaultValue || p.optional || p.rest || (p.type &&
          (p.type.kind !== "TypeRef" || p.type.name !== expected[i])))
        fail("expected error middleware (err: Error, req: Request, res: Response, next: NextFunction)", p.pos);
    });
    list.push({ params: fn.params, body: asBlock(fn), pos: call.pos });
    if (fn.kind === "FnDecl") consumed.add(fn);
    if (local) {
      if (local.pos > call.pos) fail("declare the error handler before registering it", call.pos);
      removed.add(local);
    }
    removed.add(s);
  }
  if (list.length) handlers.set(app, list);
  if (consumed.size) program.body = program.body.filter(s => s.kind !== "FnDecl" || !consumed.has(s));
}

/** `res.headersSent` → `res.headersSent()`, a method of ExpressResponse. */
function readHeadersSent(body: Block, res: string): void {
  const found: Expr[] = [];
  const callees = new Set<Expr>();
  forEachExpr(body, e => {
    if (e.kind === "CallExpr") callees.add(e.callee);
    if (e.kind === "MemberExpr" && e.property === "headersSent" && e.object.kind === "Identifier" && e.object.name === res) found.push(e);
  });
  for (const e of found) if (!callees.has(e)) Object.assign(e, { kind: "CallExpr", callee: { ...e }, args: [], object: undefined, property: undefined });
}

function arrowNames(body: Block): string[] {
  const names: string[] = [];
  forEachExpr(body, e => { if (e.kind === "ArrowExpr") names.push(...e.params.map(p => p.name)); });
  return names;
}

function thrown(arg: Expr, pos: number): ThrowStmt {
  // next(fail(404, "no order")), next(e as Error): the error that the expression gives.
  if (arg.kind === "Identifier" || arg.kind === "CallExpr" || arg.kind === "CastExpr") return { kind: "ThrowStmt", name: "", rethrow: true, message: arg, pos };
  if (arg.kind !== "NewExpr" || !ERROR_TYPES.has(arg.className) || arg.args.length > 1 || arg.typeArgs)
    fail("next(error) expects an Error variable or new Error(message)", pos);
  return { kind: "ThrowStmt", name: arg.className, pos,
    message: arg.args[0] ?? { kind: "Literal", litKind: "string", value: "", raw: '""', pos } };
}

// The synthetic reply goes through the same ownership and early-return passes as res.end().
export const unhandledErrors = new WeakSet<CallExpr>();
/** next(err) in the callback of a file (expressFileDone.ts). */
export const passedErrors = new WeakSet<CallExpr>();
function fallback(res: string, pos: number): Block {
  const value: CallExpr = { kind: "CallExpr", pos, args: [], callee: {
    kind: "MemberExpr", object: { kind: "Identifier", name: res, pos }, property: "end", pos,
  }};
  unhandledErrors.add(value);
  return { kind: "Block", body: [{ kind: "ReturnStmt", value, pos }], pos };
}

export function expandNextErrors(body: Block, params: Param[], app: ExpressApp, registration: number, scope: ThrownScope, terminal = false): boolean {
  const next = params[2]?.name;
  if (params.length < 2) return false;
  readHeadersSent(body, params[1]!.name);
  const req = params[0]!.name, res = params[1]!.name;
  const chain = (handlers.get(app) ?? []).filter(h => h.pos > registration);
  const names = new Set([...collectNames(body), ...params.map(p => p.name)]);
  for (const h of chain) for (const name of collectNames(h.body)) names.add(name);
  let id = 0;
  const fresh = () => {
    let name: string;
    do name = "__expressError" + ++id; while (names.has(name));
    names.add(name);
    return name;
  };
  let changed = false;
  /** The catch block for the errors that reach the handler `index`: its body, or the 500 page. */
  function handle(index: number, param: string, pos: number): Block {
    const target = chain[index];
    if (!target) return fallback(res, pos);
    const handler = structuredClone(target.body);
    const [err, request, response, pass] = target.params;
    checkHandlerNames(handler, err!, new Set([...target.params.map(p => p.name), ...declaredNames(handler.body), ...arrowNames(handler)]), scope);
    readHeadersSent(handler, response!.name);
    const passName = fresh();
    const rename = new Map([[err!.name, param], [request!.name, req], [response!.name, res], [pass!.name, passName]]);
    // The mount path of the router is gone when the application gets the error.
    if (scope.mounted) forEachExpr(handler, x => {
      if (x.kind !== "MemberExpr" || x.object.kind !== "Identifier" || x.object.name !== request!.name) return;
      if (x.property === "path") x.property = WHOLE_PATH;
      if (x.property === "url") x.property = "originalUrl";
    });
    forEachExpr(handler, x => {
      if (x.kind === "Identifier") x.name = rename.get(x.name) ?? x.name;
    });
    // An error of the handler goes to the next one.
    const throws = mayThrow(handler, scope, [req, res, passName]);
    forward(handler, passName, index + 1);
    const last = handler.body.at(-1);
    if (last?.kind !== "ReturnStmt" && last?.kind !== "ThrowStmt" && last?.kind !== "TryStmt")
      handler.body.push({ kind: "ReturnStmt", value: undefined, pos });
    if (throws) {
      const again = fresh();
      catchThrown(handler, again, handle(index + 1, again, pos), pos);
    }
    return handler;
  }
  function forward(block: Block, callback: string, index: number, fileError?: string) {
    const sites: { site: Stmt; call: CallExpr }[] = [];
    forEachStmt(block.body, s => {
      const e = s.kind === "ExprStmt" ? s.expr : s.kind === "ReturnStmt" ? s.value : undefined;
      if (e?.kind !== "CallExpr" || e.callee.kind !== "Identifier" || e.callee.name !== callback) return;
      if (!e.args.length && !index && !terminal) return;
      if (e.args.length !== 1 || e.awaited || e.typeArgs)
        fail("next(error) expects exactly one error here", e.pos);
      sites.push({ site: s, call: e });
    });
    for (const { site, call: e } of sites) {
      const pos = e.pos;
      const arg = e.args[0]!;
      // The error of a file, without an error handler: its page has the status of the error.
      if (fileError && !chain.length && arg.kind === "Identifier" && arg.name === fileError) {
        const pass: CallExpr = { kind: "CallExpr", pos, args: [arg], callee: { kind: "MemberExpr", object: { kind: "Identifier", name: res, pos }, property: "end", pos } };
        passedErrors.add(pass);
        Object.assign(site, { kind: "ReturnStmt", value: pass, pos }, { expr: undefined });
        changed = true;
        continue;
      }
      const error = thrown(e.args[0]!, pos);
      const param = fresh();
      const handler = handle(index, param, pos);
      const attempt: Stmt = { kind: "TryStmt", pos, block: { kind: "Block", body: [error], pos }, param, handler };
      Object.assign(site, attempt, { expr: undefined, value: undefined });
      changed = true;
    }
  }
  const throws = chain.length > 0 && mayThrow(body, scope, [req, res, next]);
  if (next) {
    forward(body, next, 0);
    for (const done of fileCallbacks(body, res)) forward(done.body as Block, next, 0, done.params[0]?.name);
  }
  if (throws) {
    const param = fresh();
    catchThrown(body, param, handle(0, param, body.pos), body.pos);
  }
  if (terminal && changed) forEachExpr(body, e => {
    if (e.kind === "Identifier" && e.name === next) fail("a final route handler can only call next(error)", e.pos);
  });
  return changed;
}
