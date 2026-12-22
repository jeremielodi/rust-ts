// Express routers and handlers given by reference, for express.ts:
// `const router = express.Router()` mounted by `app.use("/api", router)`, and the
// functions and controller methods given to the routes (`router.get("/", users.list)`).
// Each becomes a route handler of the application, in the order Express tries them.

import type { ArrowExpr, Block, CallExpr, ClassDecl, Comment, Expr, FnDecl, LetDecl, Program, Stmt, TypeNode } from "../ast.js";
import { fail, forEachExpr, rustName } from "./context.js";
import { ROUTE_METHODS, collectNames, parsePath, type AddRoute, type ExpressImports, type Method } from "./express.js";
import { isCatchAll } from "./expressCatchAll.js";
import type { ExpressScope } from "./expressModules.js";

/** `const router = express.Router();`: its routes, added to the application where it is mounted. */
export interface RouterDecl {
  decl: LetDecl;
  /** `chain`: the middleware given before the handler. */
  routes: { method: Method; path: string; pathPos: number; handler: Expr; chain: Expr[]; stmt: Stmt }[];
  /** `router.use(authenticate)`, before its routes: layers under the mount path. */
  middleware: { chain: Expr[]; pos: number }[];
  mounted?: boolean;
}

/** A function or a method given to a route: `router.get("/", listUsers)`, `router.get("/", users.list)`. */
export interface HandlerRef {
  /** The function, or the method and its class. */
  fn?: FnDecl;
  method?: { decl: ClassDecl; name: string; isStatic: boolean };
  /** `const users = new UsersController();` */
  instance?: LetDecl;
  /** The handlers made from it. */
  handlers: FnDecl[];
}

/** `const router = express.Router();` or `const router = Router();` */
export function findRouters(stmts: Stmt[], imports: ExpressImports, allowed: Set<Expr>): Map<string, RouterDecl> {
  const routers = new Map<string, RouterDecl>();
  for (const s of stmts) {
    if (s.kind !== "LetDecl" || s.init?.kind !== "CallExpr") continue;
    const c = s.init.callee;
    const qualified = c.kind === "MemberExpr" && c.property === "Router" && c.object.kind === "Identifier" && c.object.name === imports.express;
    if (!qualified && !(c.kind === "Identifier" && c.name === imports.router)) continue;
    if (s.mutable || s.pattern || s.init.awaited || s.init.typeArgs) fail("create the router with const router = express.Router();", s.pos);
    if (s.init.args.length) fail("Router options are not supported yet", s.init.pos, "const router = express.Router();");
    if (s.type && (s.type.kind !== "TypeRef" || s.type.args.length ||
        (s.type.name !== imports.router && s.type.name !== imports.express + ".Router")))
      fail("a router has the type Router", s.type.pos);
    allowed.add(c.kind === "MemberExpr" ? c.object : c);
    routers.set(s.name, { decl: s, routes: [], middleware: [] });
  }
  return routers;
}

/** `router.get("/users", handler)`: added to the application where the router is mounted. */
export function collectRouterRoutes(stmts: Stmt[], routers: Map<string, RouterDecl>, allowed: Set<Expr>, removed: Set<Stmt>): void {
  stmts.forEach((s, i) => {
    const call = s.kind === "ExprStmt" && s.expr.kind === "CallExpr" ? s.expr : undefined;
    const member = call?.callee.kind === "MemberExpr" && call.callee.object.kind === "Identifier" ? call.callee : undefined;
    const router = member && routers.get((member.object as { name: string }).name);
    if (!call || !member || !router) return;
    const name = router.decl.name;
    allowed.add(member.object);
    if (i < stmts.indexOf(router.decl)) fail(`\`${name}\` is used before its declaration`, member.pos);
    if (member.property === "use") {
      // router.use(authenticate): it runs for every request that enters the router.
      if (call.args[0]?.kind === "Literal") fail(`paths in ${name}.use are not supported yet`, call.pos, `${name}.use(middleware)`);
      if (call.awaited || !call.args.length) fail(`expected ${name}.use(middleware)`, call.pos);
      if (call.args.some(a => a.kind === "CallExpr" && a.callee.kind === "MemberExpr"))
        fail(`${name}.use is not supported yet with express.json(), cors() or morgan()`, call.pos, "declare them with app.use(...), before the routes");
      if (router.routes.length) fail(`declare ${name}.use before the routes of the router`, call.pos);
      router.middleware.push({ chain: call.args, pos: call.pos });
      removed.add(s);
      return;
    }
    const method = ROUTE_METHODS.find(m => m === member.property) as Method | undefined;
    if (!method) fail(`${name}.${member.property} is not supported yet`, member.pos, `supported: ${name}.get/post/put/patch/delete(path, handler)`);
    const [path, ...chain] = call.args;
    const handler = chain.pop();
    if (!handler || call.awaited || call.typeArgs || path?.kind !== "Literal" || typeof path.value !== "string")
      fail(`expected ${name}.${method}("/path", handler)`, call.pos);
    router.routes.push({ method, path: path.value, pathPos: path.pos, handler, chain, stmt: s });
    removed.add(s);
  });
}

/** `app.use("/api", router)` or `app.use(router)`: adds the router's routes, in their order. False for another app.use. */
export function mountRouter(call: CallExpr, s: Stmt, routerOf: (name: string) => { router: RouterDecl; scope: HandlerScope } | undefined,
  allowed: Set<Expr>, addRoute: AddRoute, layers?: (base: string, chain: Expr[], pos: number, owner?: HandlerScope) => void): boolean {
  const mounted = call.args.at(-1);
  const found = mounted?.kind === "Identifier" ? routerOf(mounted.name) : undefined;
  if (!found) return false;
  const { router, scope } = found;
  const name = (mounted as { name: string }).name;
  // app.use("/api", authenticate, router): middleware before the router.
  const first = call.args[0];
  const prefix = first?.kind === "Literal" ? first : undefined;
  const chain = call.args.slice(prefix ? 1 : 0, -1);
  if (call.awaited || (prefix && typeof prefix.value !== "string") || chain.some(m => m.kind === "Literal"))
    fail(`expected app.use("/path", ${name})`, call.pos);
  const base = prefix ? String(prefix.value) : "/";
  if (parsePath(base, prefix?.pos ?? call.pos).some(segment => segment.startsWith(":")))
    fail("parameters in a mount path are not supported yet", prefix!.pos, "declare the parameter in the routes of the router");
  if (router.mounted) fail(`\`${name}\` is already mounted`, call.pos, "mount each router once");
  if ((chain.length || router.middleware.length) && !layers) fail("middleware of a nested router is not supported yet", call.pos);
  if (chain.length) layers!(base, chain, call.pos);
  for (const m of router.middleware) (scope.at ?? (check => check()))(() => layers!(base, m.chain, m.pos, scope));
  const declared = router.decl.name;
  if (!router.routes.length) (scope.at ?? (check => check()))(() =>
    fail(`\`${declared}\` has no routes`, router.decl.pos, `${declared}.get("/", (req, res) => { ... });`));
  router.mounted = true;
  allowed.add(mounted!);
  router.routes.forEach((r, n) => {
    const path = (scope.at ?? (check => check()))(() => joinPath(base, r.path, r.pathPos));
    const route = addRoute(r.method, path, r.pathPos, r.handler, r.stmt, name, scope as ExpressScope, r.chain, base);
    if (n === 0) {
      const comments = [...router.decl.comments ?? [], ...router.decl.after ?? [], ...s.comments ?? []];
      if (comments.length) route.mountComments = comments;
    }
  });
  s.comments = undefined;
  return true;
}

/** `/api` + `/users` → `/api/users`; `/api` + `/` → `/api`, as Express matches them. */
function joinPath(base: string, path: string, pos: number): string {
  parsePath(path, pos);
  if (isCatchAll(path) && base !== "/") fail(`a catch-all route in a router mounted on ${base} is not supported yet`, pos, 'declare it on the application: app.get("*", handler)');
  if (base === "/") return path;
  return path === "/" ? base : base + path;
}

const HANDLER_SHAPES = "(req, res) => { ... }, a function of this file (listUsers) or a controller method (users.list)";

/** Where handlers are looked up and created: the entry file, or an imported module (expressModules.ts). */
export interface HandlerScope {
  program: Program;
  /** Top-level statements: main's body in the entry file, the module's body otherwise. */
  stmts: Stmt[];
  refs: Map<object, HandlerRef & { pristine: Block }>;
  reserved: Set<string>;
  /** An imported module: its handlers are named after their function or method. */
  module?: boolean;
  /** `import users from "./users"`: the module of an imported name, and the name it exports. */
  imported?(local: string): { scope: HandlerScope; name: string } | undefined;
  /** Runs a check whose errors point into this file. */
  at?<T>(check: () => T): T;
}

interface HandlerTarget {
  arrow: ArrowExpr;
  /** Source name of the handler: `listUsers`, `usersList`. */
  name?: string;
  comments?: Comment[];
  after?: Comment[];
  ref?: HandlerRef;
  /** The file that declares the handler: its route handler goes there. */
  scope: HandlerScope;
}

const within = <T>(scope: HandlerScope, check: () => T): T => scope.at ? scope.at(check) : check();

/**
 * The handler of a route: an arrow written in place, a function declared in the file,
 * or a method of a controller (`users.list` with `const users = new UsersController()`,
 * or a static method). They can also come from an imported module: `import { listUsers }`,
 * `import users from "./users"` with `export default new UsersController()`.
 * Each route gets its own copy of a function given to several routes.
 */
export function handlerOf(e: Expr, scope: HandlerScope): HandlerTarget {
  if (e.kind === "ArrowExpr") return { arrow: e, scope };
  let source: { params: FnDecl["params"]; returnType?: TypeNode; body?: Block; async?: boolean; pos: number; comments?: Comment[]; after?: Comment[] };
  let key: object;
  let name: string;
  let make: () => HandlerRef;
  let where = scope;
  const classOf = (n: string, exported: boolean) => where.program.body.find((s): s is ClassDecl =>
    s.kind === "ClassDecl" && s.name === n && (!exported || s.exported));
  if (e.kind === "Identifier") {
    const local = (n: string) => where.program.body.find((s): s is FnDecl => s.kind === "FnDecl" && s.name === n && s.name !== "main");
    let fn = local(e.name);
    const imported = fn ? undefined : scope.imported?.(e.name);
    if (imported) {
      where = imported.scope;
      fn = within(where, () => {
        const found = local(imported.name);
        if (!found?.exported) fail(`${imported.name} is not an exported function of this module`, found?.pos ?? 0, "export function " + imported.name + "(req: Request, res: Response) { ... }");
        return found;
      });
    }
    if (!fn) fail(`\`${e.name}\` is not a function declared in this file`, e.pos, "a route handler is " + HANDLER_SHAPES);
    const found = fn;
    within(where, () => { if (found.typeParams) fail("a route handler is not generic", found.pos); });
    source = found;
    key = found;
    name = found.name;
    make = () => ({ fn: found, handlers: [] });
    if (!where.refs.has(found)) { where.reserved.delete(found.name); where.reserved.delete(rustName(found.name)); }
  } else if (e.kind === "MemberExpr" && e.object.kind === "Identifier") {
    let object = e.object.name;
    let decl = classOf(object, false);
    let instance: LetDecl | undefined = decl ? undefined : where.stmts.find((s): s is LetDecl => s.kind === "LetDecl" && !s.pattern && s.name === object);
    const imported = decl || instance ? undefined : scope.imported?.(object);
    if (imported) {
      // export default new UsersController(); export const users = new UsersController(); export class UsersController
      where = imported.scope;
      object = imported.name;
      decl = imported.name === "default" ? undefined : classOf(object, true);
      instance = decl ? undefined : where.stmts.find((s): s is LetDecl => s.kind === "LetDecl" && !!s.exported && s.name === object);
    }
    const at = imported ? instance?.pos ?? e.pos : e.pos;
    const create = instance?.init?.kind === "NewExpr" ? instance.init : undefined;
    if (!decl) decl = create && within(where, () => classOf(create.className, false));
    if (!decl || (instance && !create)) {
      const what = imported ? (imported.name === "default" ? "the default export" : `\`${imported.name}\``) : `\`${object}.${e.property}\``;
      fail(imported ? `${what} of the module is not a controller` : `${what} is not a method of a class declared in this file`,
        e.pos, imported ? "export default new UsersController(); or export const users = new UsersController();" : "a route handler is " + HANDLER_SHAPES);
    }
    const cls = decl;
    within(where, () => {
      if (instance && create && (instance.mutable || instance.type || create.args.length || create.typeArgs))
        fail(`create the controller with const ${object === "default" ? "controller" : object} = new ${cls.name}();`, at);
      if (instance && (cls.fields.length || cls.ctor || cls.typeParams))
        fail("a controller given to the routes has only methods", cls.pos, "declare its state at the top level of the file");
    });
    const isStatic = !instance;
    const method = cls.methods.find(m => m.name === e.property && m.isStatic === isStatic);
    if (!method?.body) fail(`${cls.name} has no ${isStatic ? "static " : ""}method ${e.property}`, e.pos);
    within(where, () => forEachExpr(method.body!, x => {
      if (x.kind === "ThisExpr")
        fail("Express calls a route handler without its object: `this` is undefined there", x.pos, "use top-level variables and functions instead");
    }));
    source = method;
    key = method;
    name = where.module ? method.name : object + e.property[0]!.toUpperCase() + e.property.slice(1);
    const owner = instance;
    make = () => ({ method: { decl: cls, name: method.name, isStatic }, instance: owner, handlers: [] });
  } else {
    return fail("a route handler is " + HANDLER_SHAPES, e.pos);
  }
  within(where, () => {
    if (source.returnType) fail("a route handler returns no value", source.returnType.pos, source.async ? ": Promise<void>" : ": void");
  });
  // The first route takes the declaration; the others take copies made before any change.
  let ref = where.refs.get(key);
  const first = !ref;
  if (!ref) {
    ref = { ...make(), pristine: structuredClone(source.body!) };
    where.refs.set(key, ref);
  }
  const body = first ? source.body! : structuredClone(ref.pristine);
  const arrow: ArrowExpr = { kind: "ArrowExpr", params: source.params, body, pos: source.pos, ...(source.async && { async: true }) };
  return { arrow, name, ref, scope: where, ...(first && { comments: source.comments, after: source.after }) };
}

/**
 * The functions and methods given to the routes became handlers: their declarations go,
 * and so do the controller instances and classes left without use. Their comments go
 * to the first handler.
 */
export function removeHandlerSources(program: Program, stmts: Stmt[], removed: Set<Stmt>,
  refs: Map<object, HandlerRef>, handlers: FnDecl[]): void {
  if (!refs.size) return;
  const sources = new Set<object>(refs.keys());
  // Identifiers written anywhere else, with the position of their first use.
  const uses = new Map<string, number>();
  const scan = (body: Block | Stmt[]) => forEachExpr(body, e => {
    if (e.kind === "Identifier" && !uses.has(e.name)) uses.set(e.name, e.pos);
  });
  scan(stmts.filter(s => !removed.has(s)));
  for (const s of program.body) {
    if (s.kind === "FnDecl" && !sources.has(s) && s.name !== "main") scan(s.body);
    if (s.kind === "ClassDecl") for (const m of [...s.methods, ...(s.ctor ? [s.ctor] : [])]) if (m.body && !sources.has(m)) scan(m.body);
  }
  for (const fn of handlers) scan(fn.body);
  const prepend = (fn: FnDecl | undefined, comments: (Comment[] | undefined)[]) => {
    const all = comments.flatMap(c => c ?? []);
    if (fn && all.length) fn.comments = [...all, ...fn.comments ?? []];
  };
  const instances = new Map<LetDecl, FnDecl>();
  const classes = new Map<ClassDecl, FnDecl>();
  for (const ref of refs.values()) {
    if (ref.fn) {
      const at = uses.get(ref.fn.name);
      if (at !== undefined) fail(`\`${ref.fn.name}\` is a route handler: only Express can call it`, at, "move the shared code into another function");
      program.body.splice(program.body.indexOf(ref.fn), 1);
      continue;
    }
    const { decl, name } = ref.method!;
    decl.methods = decl.methods.filter(m => m.name !== name || m.isStatic !== ref.method!.isStatic);
    if (!classes.has(decl)) classes.set(decl, ref.handlers[0]!);
    if (ref.instance && !instances.has(ref.instance)) instances.set(ref.instance, ref.handlers[0]!);
  }
  for (const [instance, first] of instances) {
    if (uses.has(instance.name)) continue;
    removed.add(instance);
    prepend(first, [instance.comments, instance.after]);
  }
  for (const [decl, first] of classes) {
    if (decl.methods.length || decl.fields.length || decl.ctor) continue;
    // main is seen through stmts, whose removed statements still name the handlers (in a module,
    // stmts is the module body itself).
    const others = [...program.body.filter(s => s !== decl && !removed.has(s) && !(s.kind === "FnDecl" && s.name === "main")),
      ...stmts.filter(s => s !== decl && !removed.has(s)), ...handlers];
    if (collectNames(others).has(decl.name)) continue;
    program.body.splice(program.body.indexOf(decl), 1);
    prepend(first, [decl.comments, decl.endComments, decl.after]);
  }
}

/** `Request`, `Response` and `NextFunction` of express, in types: checked by the route handlers. */
export function renameExpressTypes(program: Program, imports: ExpressImports): void {
  const names = new Map<string, string>();
  for (const kind of ["Request", "Response", "NextFunction"] as const) {
    names.set(`${imports.express}.${kind}`, "express:" + kind);
    const local = imports.types?.[kind];
    if (local) names.set(local, "express:" + kind);
  }
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (!node || typeof node !== "object") return;
    const n = node as { kind?: string; name?: string };
    if (n.kind === "TypeRef" && n.name && names.has(n.name)) n.name = names.get(n.name);
    for (const [key, value] of Object.entries(node)) if (key !== "comments" && key !== "after") visit(value);
  };
  visit(program.body);
}
