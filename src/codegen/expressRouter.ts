// Express routers and handlers given by reference, for express.ts:
// `const router = express.Router()` mounted by `app.use("/api", router)`, and the
// functions and controller methods given to the routes (`router.get("/", users.list)`).
// Each becomes a route handler of the application, in the order Express tries them.

import type { ArrowExpr, Block, CallExpr, ClassDecl, Comment, Expr, FnDecl, LetDecl, Program, Stmt, TypeNode } from "../ast.js";
import { fail, forEachExpr, rustName } from "./context.js";
import { ROUTE_METHODS, collectNames, parsePath, type AddRoute, type ExpressImports, type Method } from "./express.js";

/** `const router = express.Router();`: its routes, added to the application where it is mounted. */
export interface RouterDecl {
  decl: LetDecl;
  routes: { method: Method; path: string; pathPos: number; handler: Expr; stmt: Stmt }[];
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
    routers.set(s.name, { decl: s, routes: [] });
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
    if (member.property === "use")
      fail(`${name}.use is not supported yet`, member.pos, "declare the middleware with app.use(...), before the routes");
    const method = ROUTE_METHODS.find(m => m === member.property) as Method | undefined;
    if (!method) fail(`${name}.${member.property} is not supported yet`, member.pos, `supported: ${name}.get/post/put/patch/delete(path, handler)`);
    const [path, handler] = call.args;
    if (call.args.length !== 2 || call.awaited || call.typeArgs || path?.kind !== "Literal" || typeof path.value !== "string")
      fail(`expected ${name}.${method}("/path", handler)`, call.pos);
    router.routes.push({ method, path: path.value, pathPos: path.pos, handler: handler!, stmt: s });
    removed.add(s);
  });
}

/** `app.use("/api", router)` or `app.use(router)`: adds the router's routes, in their order. False for another app.use. */
export function mountRouter(call: CallExpr, s: Stmt, routers: Map<string, RouterDecl>, allowed: Set<Expr>, addRoute: AddRoute): boolean {
  const mounted = call.args.at(-1);
  const router = mounted?.kind === "Identifier" ? routers.get(mounted.name) : undefined;
  if (!router) return false;
  const name = router.decl.name;
  const [prefix] = call.args;
  if (call.args.length > 2 || call.awaited || (call.args.length === 2 && (prefix?.kind !== "Literal" || typeof prefix.value !== "string")))
    fail(`expected app.use("/path", ${name})`, call.pos);
  const base = prefix?.kind === "Literal" ? String(prefix.value) : "/";
  if (parsePath(base, prefix!.pos).some(segment => segment.startsWith(":")))
    fail("parameters in a mount path are not supported yet", prefix!.pos, "declare the parameter in the routes of the router");
  if (router.mounted) fail(`\`${name}\` is already mounted`, call.pos, "mount each router once");
  if (!router.routes.length) fail(`\`${name}\` has no routes`, router.decl.pos, `${name}.get("/", (req, res) => { ... });`);
  router.mounted = true;
  allowed.add(mounted!);
  router.routes.forEach((r, n) => {
    const route = addRoute(r.method, joinPath(base, r.path, r.pathPos), r.pathPos, r.handler, r.stmt, name);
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
  if (base === "/") return path;
  return path === "/" ? base : base + path;
}

const HANDLER_SHAPES = "(req, res) => { ... }, a function of this file (listUsers) or a controller method (users.list)";

interface HandlerTarget {
  arrow: ArrowExpr;
  /** Source name of the handler: `listUsers`, `usersList`. */
  name?: string;
  comments?: Comment[];
  after?: Comment[];
  ref?: HandlerRef;
}

/**
 * The handler of a route: an arrow written in place, a function declared in the file,
 * or a method of a controller (`users.list` with `const users = new UsersController()`,
 * or a static method). Each route gets its own copy of a function given to several routes.
 */
export function handlerOf(e: Expr, program: Program, stmts: Stmt[], refs: Map<object, HandlerRef & { pristine: Block }>,
  reserved: Set<string>): HandlerTarget {
  if (e.kind === "ArrowExpr") return { arrow: e };
  let source: { params: FnDecl["params"]; returnType?: TypeNode; body?: Block; async?: boolean; pos: number; comments?: Comment[]; after?: Comment[] };
  let key: object;
  let name: string;
  let make: () => HandlerRef;
  if (e.kind === "Identifier") {
    const fn = program.body.find((s): s is FnDecl => s.kind === "FnDecl" && s.name === e.name && s.name !== "main");
    if (!fn) fail(`\`${e.name}\` is not a function declared in this file`, e.pos, "a route handler is " + HANDLER_SHAPES);
    if (fn.typeParams) fail("a route handler is not generic", fn.pos);
    source = fn;
    key = fn;
    name = fn.name;
    make = () => ({ fn, handlers: [] });
    if (!refs.has(fn)) { reserved.delete(fn.name); reserved.delete(rustName(fn.name)); }
  } else if (e.kind === "MemberExpr" && e.object.kind === "Identifier") {
    const object = e.object.name;
    const classOf = (n: string) => program.body.find((s): s is ClassDecl => s.kind === "ClassDecl" && s.name === n);
    let decl = classOf(object);
    let instance: LetDecl | undefined;
    if (!decl) {
      instance = stmts.find((s): s is LetDecl => s.kind === "LetDecl" && !s.pattern && s.name === object);
      const create = instance?.init?.kind === "NewExpr" ? instance.init : undefined;
      decl = create && classOf(create.className);
      if (!instance || !create || !decl)
        fail(`\`${object}.${e.property}\` is not a method of a class declared in this file`, e.pos, "a route handler is " + HANDLER_SHAPES);
      if (instance.mutable || instance.type || create.args.length || create.typeArgs)
        fail(`create the controller with const ${object} = new ${decl.name}();`, instance.pos);
      if (decl.fields.length || decl.ctor || decl.typeParams)
        fail("a controller given to the routes has only methods", decl.pos, "declare its state at the top level of the file");
    }
    const isStatic = !instance;
    const cls = decl;
    const method = cls.methods.find(m => m.name === e.property && m.isStatic === isStatic);
    if (!method?.body) fail(`${cls.name} has no ${isStatic ? "static " : ""}method ${e.property}`, e.pos);
    forEachExpr(method.body, x => {
      if (x.kind === "ThisExpr")
        fail("Express calls a route handler without its object: `this` is undefined there", x.pos, "use top-level variables and functions instead");
    });
    source = method;
    key = method;
    name = object + e.property[0]!.toUpperCase() + e.property.slice(1);
    make = () => ({ method: { decl: cls, name: method.name, isStatic }, instance, handlers: [] });
  } else {
    return fail("a route handler is " + HANDLER_SHAPES, e.pos);
  }
  if (source.returnType) fail("a route handler returns no value", source.returnType.pos, source.async ? ": Promise<void>" : ": void");
  // The first route takes the declaration; the others take copies made before any change.
  let ref = refs.get(key);
  const first = !ref;
  if (!ref) {
    ref = { ...make(), pristine: structuredClone(source.body!) };
    refs.set(key, ref);
  }
  const body = first ? source.body! : structuredClone(ref.pristine);
  const arrow: ArrowExpr = { kind: "ArrowExpr", params: source.params, body, pos: source.pos, ...(source.async && { async: true }) };
  return { arrow, name, ref, ...(first && { comments: source.comments, after: source.after }) };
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
    // main is seen through stmts, whose removed statements still name the handlers.
    const others = [...program.body.filter(s => s !== decl && !(s.kind === "FnDecl" && s.name === "main")),
      ...stmts.filter(s => !removed.has(s)), ...handlers];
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
