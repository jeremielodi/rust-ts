// The errors that a route or a middleware throws reach app.use((err, req, res, next) => ...),
// as those given to next(error) do: the body becomes the block of a try statement whose
// catch block is the error handler. The try goes when nothing in it can fail, and an error
// that a try cannot catch yet ends the request as without an error handler (errors.ts).
import type { Block, CallExpr, Expr, FnDecl, InterfaceDecl, Param, Program, Stmt, TryStmt } from "../ast.js";
import { fail, forEachExpr, type Ctx } from "./context.js";
import { redirectRequest } from "./expressRedirect.js";
import { requestOf } from "./expressStatic.js";

/** What a body calls is looked up in the file that holds it. */
export interface ThrownScope {
  program: Program;
  entry: boolean;
  /** Runs a check of the error handlers, written in the file of the application. */
  atHandlers: (check: () => void) => void;
  /** An interface that the file of the application declares or imports. */
  interfaceOf: (name: string) => InterfaceDecl | undefined;
  /** The request may be under the mount path of a router. */
  mounted: boolean;
}

/** Calls on these names never throw. */
const QUIET = new Set(["console", "Math", "Date", "performance"]);
const QUIET_FUNCTIONS = new Set(["String", "Number", "Boolean", "parseInt", "parseFloat", "isNaN", "isFinite", "setTimeout", "clearTimeout", "setInterval", "clearInterval"]);
const QUIET_CLASSES = new Set(["Map", "Set", "Date", "Error", "TypeError", "RangeError", "SyntaxError"]);
const TEXT_METHODS = new Set(["startsWith", "endsWith", "trim", "trimStart", "trimEnd", "toLowerCase", "toUpperCase", "split", "indexOf", "slice", "substring", "charAt", "join", "normalize"]);
const LIST_METHODS = new Set(["includes", "push", "pop", "map", "filter", "find", "findIndex", "some", "every", "forEach", "get", "set", "has", "delete", "keys", "values", "entries", "concat", "reverse", "sort"]);
const CALLING_METHODS = new Set(["map", "filter", "find", "findIndex", "some", "every", "forEach", "sort"]);

/**
 * An error may leave the body. It can be wrong in one direction only: the analysis of the
 * errors then finds nothing, and dropThrownTries takes the try away.
 */
export function mayThrow(body: Block, scope: ThrownScope, quiet: (string | undefined)[], seen = new Set<FnDecl>()): boolean {
  const { program } = scope;
  const modules = (program.imports ?? []).some(imp => /^[./]/.test(imp.source));
  const methods = new Set(program.body.flatMap(s => s.kind === "ClassDecl" || s.kind === "InterfaceDecl" ? s.methods.map(m => m.name) : []));
  const root = (e: Expr): string | undefined => e.kind === "Identifier" ? e.name
    : e.kind === "MemberExpr" ? root(e.object) : e.kind === "CallExpr" ? root(e.callee) : undefined;
  const callThrows = (c: Expr, args: Expr[]): boolean => {
    if (c.kind === "Identifier") {
      if (QUIET_FUNCTIONS.has(c.name) || quiet.includes(c.name)) return false;
      const fn = program.body.find((s): s is FnDecl => s.kind === "FnDecl" && s.name === c.name);
      if (!fn) return true;
      if (seen.has(fn)) return false;
      seen.add(fn);
      return mayThrow(fn.body, scope, [], seen);
    }
    if (c.kind !== "MemberExpr") return true;
    const from = root(c.object);
    if (from !== undefined && (QUIET.has(from) || quiet.includes(from))) return false;
    if (methods.has(c.property)) return true;
    // orders.map(check)
    if (CALLING_METHODS.has(c.property) && args.some(a => a.kind !== "ArrowExpr" && a.kind !== "Literal" && callThrows(a, []))) return true;
    return !(TEXT_METHODS.has(c.property) || (!modules && LIST_METHODS.has(c.property)));
  };
  // A getter: order.total, of a class of the file or of a module.
  const getter = (e: Expr): boolean => e.kind === "MemberExpr" && (methods.has(e.property) || modules) && ![...QUIET, ...quiet].includes(root(e.object));
  let found = false;
  const walk = (node: unknown): void => {
    if (found || !node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(walk);
    const n = node as Expr | Stmt;
    if ((n.kind === "ThrowStmt" && !n.exit) || (n.kind === "CallExpr" && callThrows(n.callee, n.args)) || (n.kind === "NewExpr" && !QUIET_CLASSES.has(n.className)) ||
        (n as { awaited?: boolean }).awaited || n.kind === "ForOfStmt" && (n as { await?: boolean }).await) {
      found = true;
      return;
    }
    if (n.kind === "CallExpr" && n.callee.kind === "MemberExpr") {
      walk(n.callee.object);
      return walk(n.args);
    }
    if (getter(n as Expr)) {
      found = true;
      return;
    }
    for (const [key, value] of Object.entries(n)) if (key !== "comments" && key !== "after" && key !== "endComments") walk(value);
  };
  walk(body.body);
  return found;
}

/** `{ body }` → `{ try { body } catch (param) { handler } }`, in place. */
export function catchThrown(body: Block, param: string, handler: Block, pos: number): void {
  const block: Block = { kind: "Block", body: body.body, pos: body.pos, ...(body.endComments && { endComments: body.endComments }) };
  body.body = [{ kind: "TryStmt", implicit: true, block, param, handler, pos }];
  delete body.endComments;
}

export const isThrownTry = (s: Stmt | undefined): s is TryStmt => s?.kind === "TryStmt" && !!s.implicit;

/** Before the generation: the body of a try that nothing can leave takes its place. */
export function dropThrownTries(program: Program, ctx: Ctx): void {
  let dropped = false;
  const clean = (b: Block): void => {
    b.body = b.body.flatMap(s => {
      visit(s);
      if (!isThrownTry(s) || ctx.errors.fallibleTries.has(s)) return [s];
      dropped = true;
      if (s.block.endComments) b.endComments = [...s.block.endComments, ...b.endComments ?? []];
      return s.block.body;
    });
  };
  const visit = (s: Stmt | undefined): void => {
    switch (s?.kind) {
      case "Block": clean(s); break;
      case "IfStmt": visit(s.then); visit(s.else); break;
      case "LoopStmt": case "ForOfStmt": visit(s.body); break;
      case "SwitchStmt": s.cases.forEach(c => c.body.forEach(visit)); break;
      case "TryStmt": for (const b of [s.block, s.handler, s.finalizer]) if (b) clean(b); break;
    }
  };
  for (const s of program.body) if (s.kind === "FnDecl") {
    dropped = false;
    clean(s.body);
    const route = dropped ? ctx.express?.handlers.get(s) : undefined;
    if (!route) continue;
    // What only the error handler used is not given to the route.
    const used = new Set<string>();
    forEachExpr(s.body, e => {
      // res.redirect, res.sendFile: calls that take the request without naming it.
      const request = e.kind === "CallExpr" ? requestOf(e) ?? redirectRequest(e) : undefined;
      if (request) used.add(request);
      if (e.kind === "Identifier") used.add(e.name);
    });
    route.shared = route.shared.filter(name => used.has(name));
    if (route.incoming && !used.has(route.incoming)) route.incoming = undefined;
    if (route.locals && !used.has(route.locals)) route.locals = undefined;
  }
}

const GLOBALS = new Set([...QUIET, ...QUIET_FUNCTIONS, ...QUIET_CLASSES, "JSON", "process", "Object", "Array", "None", "undefined", "Request", "Response"]);

/** `(err: HttpError, ...)`: the module of the route also knows the fields of the error. */
function bringFields(error: Param, { program, interfaceOf }: ThrownScope): void {
  const name = error.type?.kind === "TypeRef" ? error.type.name : "Error";
  const decl = name === "Error" ? undefined : interfaceOf(name);
  if (!decl || program.body.some(s => "name" in s && s.name === name) || program.imports?.some(imp => imp.bindings.some(b => b.local === name))) return;
  program.body.push({ ...decl, name, exported: false, comments: undefined, endComments: undefined, after: undefined,
    fields: decl.fields.map(f => ({ ...f, comments: undefined })) });
}

/** An error handler runs in the function of the route: in another module, it only sees the globals. */
export function checkHandlerNames(handler: Block, error: Param, own: Set<string>, scope: ThrownScope): void {
  if (scope.entry) return;
  bringFields(error, scope);
  const walk = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(walk);
    const n = node as Expr;
    const name = n.kind === "Identifier" ? n.name : n.kind === "NewExpr" ? n.className : undefined;
    if (name !== undefined && !own.has(name) && !GLOBALS.has(name))
      scope.atHandlers(() => fail(`this error handler uses \`${name}\`, which the routes of imported modules cannot reach yet`, n.pos,
        "write what it does in the handler, or catch the errors in the routes of the module"));
    for (const [key, value] of Object.entries(n)) if (key !== "comments" && key !== "after" && key !== "endComments") walk(value);
  };
  walk(handler.body);
}
