// Express → Axum. `import express from "express"` declares one application, at the
// top level or in main: middleware (`app.use`), routes (`app.get`, `app.post`, ...)
// and a final `app.listen(port)`. Each handler becomes an `async fn` returning an
// ExpressResponse, which the runtime below turns into the same status, headers and
// body as Express. Top-level variables used by handlers become shared statics.

import type { ArrowExpr, Block, CallExpr, Comment, Expr, FnDecl, InterfaceDecl, LetDecl, Program, Stmt, TypeNode } from "../ast.js";
import { fail, forEachExpr, rustName, type Ctx } from "./context.js";
import { collectErrorHandlers, expandNextErrors } from "./expressErrors.js";
import type { ThrownScope } from "./expressThrown.js";
import { ty, type Ty } from "./types.js";
import { WS_CLIENTS_FN, WS_EVENTS, WS_SIZE_FN, declareWsFunctions, type WsEventKind } from "./ws.js";
import { attachSocketIO, type SocketServer } from "./socketIO.js";
import { collectRouterRoutes, findRouters, handlerOf, type HandlerScope, mountRouter, removeHandlerSources, renameExpressTypes } from "./expressRouter.js";
import { ExpressModules, at, declarationBodies, type ExpressScope, type ModuleReader } from "./expressModules.js";
import { dropMiddlewareImports, type RequestSource } from "./expressImports.js";
import { dropUnused, dropUnusedRequest, finishLayers, lowerChain, lowerUse, requestInterface, requestReads, type Layer } from "./expressMiddleware.js";
import { incomingParam, lowerRequestReads } from "./expressRequest.js";
import { lowerSendFile, staticUse, type StaticFiles } from "./expressStatic.js";
import { CATCH_ALL, checkCatchAll, isCatchAll } from "./expressCatchAll.js";
import { urlencodedUse } from "./expressForm.js";
import { cookieParserUse } from "./expressCookieParser.js";
import { helmetUse, type HelmetHeaders } from "./expressHelmet.js";
import { declareRateLimits, refuseRateLimitUses } from "./expressRateLimit.js";
import { declareUploads, finishUpload, lowerUploadReads, refuseUploadLayer, refuseUploadUses, uploadOf } from "./expressMulter.js";
import { fileCallbacks } from "./expressFileDone.js";
import { lowerRedirect } from "./expressRedirect.js";
import { readsEnv } from "./processEnv.js";
import { bodyOptions } from "./expressLimits.js";

export const EXPRESS_APP = ty("express.Application");
export const EXPRESS_RES = ty("crate::ExpressResponse");
export const RESPONSE_METHODS = new Set(["status", "json", "send", "set", "setHeader", "header", "end", "sendFile", "headersSent", "type", "contentType", "attachment", "download", "redirect", "location", "cookie", "clearCookie", "append", "sendStatus"]);
/** Methods that set a header (res.set, res.setHeader): the reply still has to be sent. */
const HEADERS_ONLY = new Set(["set", "setHeader", "header", "headersSent", "type", "contentType", "attachment", "location", "cookie", "clearCookie", "append"]);
const METHODS = ["get", "post", "put", "patch", "delete"] as const;
export type Method = typeof METHODS[number];

export interface ExpressImports {
  express: string;
  /** `import { Router } from "express"`: its local name. */
  router?: string;
  /** Local names of the Request, Response and NextFunction types. */
  types?: Partial<Record<"Request" | "Response" | "NextFunction", string>>;
  cors?: string;
  morgan?: string;
  /** `import helmet from "helmet"`: its local name. */
  helmet?: string;
  /** `import rateLimit from "express-rate-limit"`: its local name. */
  rateLimit?: string;
  /** `import cookieParser from "cookie-parser"`: its local name. */
  cookieParser?: string;
  /** `import multer from "multer"`: its local name. */
  multer?: string;
  /** `import { WebSocketServer, WebSocket } from "ws"`: their local names. */
  ws?: { server?: string; socket?: string; pos: number };
  socketIO?: string;
  socketAdapter?: string;
  pos: number;
}

export interface Middleware {
  kind: "json" | "cors" | "morgan" | "layer" | "static" | "urlencoded" | "helmet" | "cookies";
  /** morgan("dev"), express.urlencoded({ extended: true }). */
  format?: "dev" | "tiny" | "extended" | "simple";
  /** express.json({ limit: "10mb" }): in bytes (expressLimits.ts). */
  limit?: string;
  /** `app.use(authenticate)`: the layer function (expressMiddleware.ts). */
  layer?: string;
  /** `app.use(express.static(root))` (expressStatic.ts). */
  files?: StaticFiles;
  /** `app.use(helmet({ ... }))`: its headers (expressHelmet.ts). */
  helmet?: HelmetHeaders;
  /** `app.use(cookieParser(secret))`: signed cookies can be read and written (expressCookieParser.ts). */
  signed?: boolean;
  comments?: import("../ast.js").Comment[];
}

/**
 * A top-level variable used by route handlers: a static, behind a Mutex when a
 * handler modifies it.
 */
export interface Shared {
  name: string;
  staticName: string;
  decl: LetDecl;
  type: TypeNode;
  /** A `const` also used outside the handlers (`await pool.query(...)` in main): its declaration stays. */
  kept: boolean;
  /** No Mutex: no handler modifies it (known once the handlers are analyzed). */
  readOnly?: boolean;
  /**
   * A Tokio Mutex: an async handler unlocks it during its awaits. Its guard can stay in
   * scope across an await (rustc ignores drop() when checking that a future is Send).
   */
  asyncLock?: boolean;
}

export interface Route {
  method: Method;
  /** Path as written in the source: `/users/:id`. */
  path: string;
  /** Axum path: `/users/{id}`. */
  axumPath: string;
  /** Source identifiers that replace `req.params.<name>`, in path order. */
  params: string[];
  /** Shared variables used by the handler, in declaration order. */
  shared: string[];
  /** Name of the response parameter (`res`), if the handler declares one. */
  res?: string;
  /** The handler reads `req.body`. */
  body: boolean;
  fn: FnDecl;
  /** The router that declares it (`router.get(...)`), mounted by `app.use("/api", router)`. */
  group?: string;
  /** Comments of the router and of its `app.use`, before its first route. */
  mountComments?: Comment[];
  /** The imported module whose Rust module holds the handler (see expressModules.ts). */
  module?: string;
  /** The request set by the layers of the application (`app.use(authenticate)`): its name in the handler. */
  locals?: string;
  /** The incoming request (`req.query`, `req.path`... in the handler or its middleware): its name in the handler. */
  incoming?: string;
  /** The mount path of its router (`app.use("/api", router)`): `req.path` is relative to it. */
  base?: string;
}

/**
 * Lowers a route of the application, its handler given in place or by reference.
 * `owner` is the file that declares the route: the entry file by default.
 */
export type AddRoute = (method: Method, path: string, pathPos: number, handler: Expr, s: Stmt, group?: string, owner?: ExpressScope,
  middleware?: Expr[], base?: string) => Route;

export interface ExpressApp {
  app: string;
  decl: LetDecl;
  routes: Route[];
  handlers: Map<FnDecl, Route>;
  listen?: CallExpr;
  middleware: Middleware[];
  shared: Map<string, Shared>;
  /** Placeholders of `req.body` in `const user: User = req.body;`. */
  bodies: WeakSet<Expr>;
  staticsEmitted?: boolean;
  /** Rust name of the parsed body in the handler being emitted. */
  bodyVar?: string;
  /** `new WebSocketServer({ server })` after `const server = app.listen(...)`. */
  ws?: WsServer;
  socketIO?: SocketServer;
  /** The handlers of an imported module: the path of that module. */
  module?: string;
  /** In the entry file: the applications of the modules that hold handlers, by path. */
  modules?: Map<string, ExpressApp>;
  /** In the entry file: the Rust module of each file, set by modules.ts. */
  moduleNames?: Map<string, string>;
  /** In the entry file: the imported modules that the application reads (routers, controllers). */
  files?: Set<string>;
  /** `interface ExpressRequest`: the fields that middleware sets on the request (expressMiddleware.ts). */
  request?: InterfaceDecl;
  /** The file that declares the augmentation (expressImports.ts). */
  requestSource?: RequestSource;
  /** The statement of the application being read: the error handlers after it get the errors. */
  registration?: number;
  /** It is an app.use(...): its routes may have a mount path. */
  mounted?: boolean;
  /** Runs a check in the file of the application. */
  atEntry?: (check: () => void) => void;
  /** An interface declared or imported there. */
  interfaceOf?: (name: string) => InterfaceDecl | undefined;
  /** The layer functions of `app.use(authenticate)` and `router.use(...)`. */
  layers?: Map<FnDecl, Layer>;
}

/** A WebSocketServer attached to the Express server, and its connection handler. */
export interface WsServer {
  /** `wss` */
  name: string;
  /** `new WebSocketServer({ server, path: "/chat" })`: other upgrade paths are refused. */
  path?: string;
  /** The connection handler, moved into an async function of (ws, shared variables...). */
  fn: FnDecl;
  /** The connection parameter: `ws` in `(ws) => { ... }`. */
  socket: string;
  /** Local name of the WebSocket class, for `WebSocket.OPEN`. */
  socketClass?: string;
  /** The listeners, at the end of the handler's body, in the order of their registration. */
  events: { kind: WsEventKind; arrow: ArrowExpr; stmt: Stmt }[];
  /** Shared variables used by the handler, in declaration order. */
  shared: string[];
  /** Comments of `const wss = new WebSocketServer(...)`. */
  comments?: Comment[];
  after?: Comment[];
}

const SUPPORTED = "supported: app.use(middleware), app.get/post/put/patch/delete(path, ...middleware, handler), app.use(\"/api\", router) and a final app.listen(port)";
const DECLARATIONS = new Set(["FnDecl", "InterfaceDecl", "ClassDecl", "EnumDecl", "UnionDecl", "KindDecl"]);

/**
 * Validates the Express calls and moves each route handler into a function. With a
 * reader, routers and controllers can come from imported modules (expressModules.ts).
 */
export function lowerExpress(program: Program, imports: ExpressImports, ctx: Ctx, reader?: ModuleReader, path = ""): void {
  const express = imports.express;
  let main = program.body.find((s): s is FnDecl => s.kind === "FnDecl" && s.name === "main");
  if (!main) {
    // Node style: the application is written at the top level of the file.
    const moved = program.body.filter(s => !DECLARATIONS.has(s.kind));
    if (!moved.length) fail("create the application: const app = express();", imports.pos);
    const at = program.body.filter(s => DECLARATIONS.has(s.kind) && s.pos < moved[0]!.pos).length;
    program.body = program.body.filter(s => DECLARATIONS.has(s.kind));
    main = { kind: "FnDecl", name: "main", params: [], returnType: undefined, exported: false, pos: moved[0]!.pos,
      body: { kind: "Block", body: moved, pos: moved[0]!.pos } };
    program.body.splice(at, 0, main);
  }
  const stmts = main.body.body;
  const index = stmts.findIndex(s => s.kind === "LetDecl" && s.init?.kind === "CallExpr" &&
    s.init.callee.kind === "Identifier" && s.init.callee.name === express);
  const decl = stmts[index] as LetDecl | undefined;
  if (!decl) fail("create the application: const app = express();", imports.pos);
  const init = decl.init as CallExpr;
  if (decl.mutable || decl.pattern || decl.type || init.args.length || init.typeArgs || init.awaited)
    fail("create the application with const app = express();", decl.pos);
  const app: ExpressApp = { app: decl.name, decl, routes: [], handlers: new Map(), middleware: [],
    shared: new Map(), bodies: new WeakSet() };
  requestInterface(app, program, path, reader);

  const allowed = new Set<Expr>([init.callee]);
  const reserved = topLevelNames(program);
  renameExpressTypes(program, imports);
  // const server = app.listen(...); const wss = new WebSocketServer({ server }); wss.on("connection", ...)
  const sockets = imports.ws ? attachWebSockets(program, main, stmts, app, imports.ws, ctx) : undefined;
  if (imports.socketIO) app.socketIO = attachSocketIO(stmts, app.app, imports.socketIO, reserved, ctx, imports.socketAdapter);
  if (app.socketIO?.adapterPool) main.async = true;
  const routers = findRouters(stmts, imports, allowed);
  const top = new Map<string, LetDecl>();
  for (const s of stmts) if (s.kind === "LetDecl" && !s.pattern && s !== decl && !routers.has(s.name)) top.set(s.name, s);
  const nested = declaredNames(stmts);
  for (const name of top.keys()) nested.delete(name);
  const handlers: FnDecl[] = [];
  const removed = new Set<Stmt>();
  collectErrorHandlers(app, program, stmts, removed);
  const entry: ExpressScope = { path, entry: true, program, stmts, imports, app, routers, top, nested, removed, used: new Map(),
    handlers: [], allowed, consumed: new Set(), refs: new Map(), reserved, imported: local => modules.imported(entry, local),
    origin: local => modules.imported(entry, local, false), importPath: imp => reader!.resolve(path, imp) };
  const used = entry.used;
  const modules = new ExpressModules(reader, app);
  modules.scopes.set(path, entry);
  // const apiLimiter = rateLimit({ ... }): a static (expressRateLimit.ts).
  declareRateLimits(entry, ctx);
  // const upload = multer({ ... }): a static (expressMulter.ts).
  declareUploads(entry, ctx);

  collectRouterRoutes(stmts, routers, allowed, removed);

  const addRoute: AddRoute = (method, path, pathPos, handler, s, group, owner = entry, chain = [], base) => {
    const target = at(owner, () => handlerOf(handler, owner));
    const holder = target.scope as ExpressScope;
    // upload.single("avatar"): the files of the handler (expressMulter.ts).
    at(owner, () => uploadOf(chain, owner, holder, app));
    const route = at(holder, () => lowerRoute(method, path, pathPos, target.arrow, app, holder, target.name, group, check => at(owner, check)));
    if (base && base !== "/") route.base = base;
    const before = at(owner, () => lowerChain(chain, route, target.arrow.params[0]?.name, owner, holder, app));
    finishUpload(route);
    for (const name of route.shared) holder.used.set(name, [...(holder.used.get(name) ?? []), route]);
    route.fn.comments = [...target.comments ?? [], ...s.comments ?? []];
    if (!route.fn.comments.length) route.fn.comments = undefined;
    route.fn.after = target.after;
    target.ref?.handlers.push(route.fn);
    s.comments = undefined;
    // The functions of middleware arrows stay in the file of the route.
    if (owner.entry) handlers.push(...before);
    else owner.handlers.push(...before.map(fn => ({ fn, before: s as object })));
    if (holder.entry) handlers.push(route.fn);
    else holder.handlers.push({ fn: route.fn, before: target.ref?.fn ?? target.ref?.method?.decl ?? s });
    return route;
  };

  app.atEntry = check => at(entry, check);
  app.interfaceOf = name => {
    const find = (p: Program, wanted: string) => p.body.find((s): s is InterfaceDecl => s.kind === "InterfaceDecl" && s.name === wanted);
    for (const imp of program.imports ?? []) {
      const b = reader && /^\./.test(imp.source) ? imp.bindings.find(binding => binding.local === name) : undefined;
      if (b) return find(reader!.read(reader!.resolve(path, imp)).program, b.name);
    }
    return find(program, name);
  };
  stmts.forEach((s, i) => {
    if (removed.has(s)) return;
    app.registration = s.pos;
    const call = s.kind === "ExprStmt" && s.expr.kind === "CallExpr" ? s.expr : undefined;
    const member = call?.callee.kind === "MemberExpr" && call.callee.object.kind === "Identifier" &&
      call.callee.object.name === app.app ? call.callee : undefined;
    if (!call || !member) return;
    allowed.add(member.object);
    app.mounted = member.property === "use";
    if (i < index) fail(`\`${app.app}\` is used before its declaration`, member.pos);
    if (app.listen) fail("app.listen must be the last statement", app.listen.pos);
    // app.use("/api", router), app.use(router): the router's routes, in their order.
    const layers = (base: string, chain: Expr[], pos: number, owner?: HandlerScope) => {
      const fns = lowerUse(base, chain, pos, (owner as ExpressScope | undefined) ?? entry, app, entry);
      handlers.push(...fns);
      app.middleware.push({ kind: "layer", layer: fns.at(-1)!.name, ...(s.comments && { comments: s.comments }) });
      s.comments = undefined;
    };
    // app.use(upload.single("avatar")): multer gives its middleware to the routes (expressMulter.ts).
    if (member.property === "use") refuseUploadLayer(call.args, app);
    // app.use(express.static("public")): a layer in its place among the middleware.
    const files = member.property === "use" ? staticUse(call, imports.express, allowed, app.routes, parsePath) : undefined;
    if (files) {
      files.comments = s.comments;
      s.comments = undefined;
      app.middleware.push(files);
      return;
    }
    // app.use(base, router): the mount path is a string literal.
    const [first] = call.args;
    const last = call.args.at(-1);
    if (member.property === "use" && call.args.length >= 2 && first?.kind === "Identifier" && top.has(first.name) &&
        last?.kind === "Identifier" && (routers.has(last.name) || modules.router(entry, last.name)))
      fail(`expected app.use("/path", ${last.name})`, call.pos);
    if (member.property === "use" && mountRouter(call, s, name => modules.router(entry, name), allowed, addRoute, layers)) {
      removed.add(s);
      return;
    }
    // app.use(authenticate), app.use("/api", authenticate): a layer of the application.
    if (member.property === "use" && isLayer(call, imports)) {
      const [first, ...rest] = call.args;
      const prefixed = first?.kind === "Literal" && typeof first.value === "string";
      if (prefixed) parsePath(String(first.value), first.pos);
      if (call.awaited || (prefixed && !rest.length)) fail("expected app.use(\"/path\", middleware)", call.pos);
      layers(prefixed ? String(first.value) : "/", prefixed ? rest : call.args, call.pos);
      removed.add(s);
      return;
    }
    if (member.property === "use") {
      if (call.args.length !== 1 || call.awaited) fail("expected app.use(middleware)", call.pos);
      if (app.routes.length) fail("declare middleware before the routes", call.pos, "Express only applies it to the routes declared after it");
      const m = cookieParserUse(call.args[0]!, call, imports, allowed) ?? middleware(call.args[0]!, imports, allowed);
      if (app.middleware.some(other => other.kind === m.kind)) fail("this middleware is already used", call.pos);
      app.middleware.push(m);
      if (m.kind === "cookies") {
        if (!m.signed) removed.add(s);
        return;
      }
      m.comments = s.comments;
      s.comments = undefined;
      return;
    }
    if (member.property === "listen") {
      if (i !== stmts.length - 1) fail("app.listen must be the last statement", call.pos, "the server runs until the process stops");
      if (call.awaited || call.typeArgs || !call.args.length || call.args.length > 2 ||
          (call.args[1] && (call.args[1].kind !== "ArrowExpr" || call.args[1].params.length)))
        fail("expected app.listen(port) or app.listen(port, () => { ... })", call.pos);
      app.listen = call;
      return;
    }
    const method = METHODS.find(m => m === member.property);
    if (!method) fail(`app.${member.property} is not supported yet`, member.pos, SUPPORTED);
    const [path, ...chain] = call.args;
    const handler = chain.pop();
    if (!handler || call.awaited || call.typeArgs || path?.kind !== "Literal" || typeof path.value !== "string")
      fail(`expected app.${method}("/path", (req, res) => { ... })`, call.pos);
    addRoute(method, path.value, path.pos, handler, s, undefined, entry, chain);
    call.args = [path];
  });
  if (!app.listen) fail("start the server at the end: app.listen(port);", decl.pos);
  finishLayers(app);
  dropUnused(app, modules.scopes.values());
  dropUnusedRequest(app);
  for (const router of routers.values()) {
    if (!router.mounted) fail(`mount \`${router.decl.name}\` on the application`, router.decl.pos, `app.use("/api", ${router.decl.name});`);
    removed.add(router.decl);
  }
  checkOverlaps(app, (route, check) => at(modules.scopes.get(route.module ?? path) ?? entry, check));
  removeHandlerSources(program, stmts, removed, entry.refs, handlers);
  modules.finish();
  for (let i = stmts.length - 1; i >= 0; i--) if (removed.has(stmts[i]!)) stmts.splice(i, 1);
  if (sockets) {
    const ws = lowerConnection(sockets, reserved, top, nested);
    for (const name of ws.shared) used.set(name, used.get(name) ?? []);
    handlers.push(ws.fn);
    app.ws = ws;
  }

  // Variables of handlers become statics, in declaration order.
  const outside = new Set<string>();
  if (app.socketIO?.adapterPool) outside.add(app.socketIO.adapterPool.name);
  forEachExpr(main.body, e => { if (e.kind === "Identifier") outside.add(e.name); });
  for (const [name, shared] of top) {
    const routes = used.get(name);
    if (!routes) continue;
    if (!shared.init) fail(`initialize \`${name}\`: the route handlers share it`, shared.pos);
    const type = shared.type ?? literalType(shared.init);
    if (!type) fail(`annotate the type of \`${name}\`: the route handlers share it`, shared.pos, `const ${name}: Type = ...;`);
    // A constant (a pg pool...) can also serve main, before app.listen.
    const kept = outside.has(name) && !shared.mutable;
    if (!kept) stmts.splice(stmts.indexOf(shared), 1);
    let staticName = rustName(name).replace(/^r#/, "").toUpperCase();
    // const DAY_MS = ...: the handlers read it by its name, which the static cannot take.
    if (staticName === rustName(name)) staticName += "_STATIC";
    app.shared.set(name, { name, staticName, decl: shared, type, kept });
  }
  for (const route of [...app.routes, ...(app.ws ? [app.ws] : [])]) {
    route.shared.sort((a, b) => top.get(a)!.pos - top.get(b)!.pos);
    for (const p of route.fn.params) if (p.type?.kind === "TypeRef" && p.type.name === "_shared") p.type = app.shared.get(p.name)!.type;
  }

  // Every other use of the application, of an import or of a shared variable is unsupported.
  const names = new Set([imports.cors, imports.morgan, imports.helmet, imports.cookieParser, imports.rateLimit, imports.router].filter((n): n is string => !!n));
  forEachExpr(main.body, e => {
    if (e.kind !== "Identifier" || allowed.has(e)) return;
    if (e.name === app.app) fail(`\`${app.app}\` can only declare middleware and routes, then listen`, e.pos, SUPPORTED);
    if (routers.has(e.name))
      fail(`\`${e.name}\` can only declare routes, then be mounted`, e.pos, `${e.name}.get("/users", handler); app.use("/api", ${e.name});`);
    if (e.name === imports.router) fail("Router() can only create a router: const router = Router();", e.pos);
    if (e.name === express) fail("express can only create the application and express.json()", e.pos);
    if (names.has(e.name)) fail(`${e.name}() can only be used in app.use(...)`, e.pos);
    if (app.shared.has(e.name) && !app.shared.get(e.name)!.kept)
      fail(`\`${e.name}\` is shared by the route handlers: only they can use it`, e.pos, "initialize it in its declaration, or declare it with const");
  });
  refuseRateLimitUses([main, ...handlers], app);
  refuseUploadUses([main, ...handlers, ...program.body.filter((s): s is FnDecl => s.kind === "FnDecl" && s !== main && !app.handlers.has(s))], app);
  for (const s of program.body) {
    if (s !== main && s.kind === "FnDecl" && !app.handlers.has(s)) forEachExpr(s.body, e => {
      if (e.kind === "Identifier" && (e.name === express || names.has(e.name)))
        fail("the Express application is declared at the top level or in main", e.pos);
    });
  }
  // Imports resolved by the application lose their bindings: their modules stay imported.
  modules.dropConsumed(entry, declarationBodies(program.body));
  for (const scope of modules.scopes.values()) if (!scope.entry) modules.dropConsumed(scope, declarationBodies(scope.program.body));
  if (app.socketIO) handlers.push(...app.socketIO.functions);
  program.body.splice(program.body.indexOf(main), 0, ...handlers);
  // Imported middleware that only the routes named.
  for (const scope of modules.scopes.values()) dropMiddlewareImports(scope, declarationBodies(scope.program.body));
  app.modules = modules.apps();
  app.files = new Set([...modules.scopes.keys()].filter(p => p !== path));
  ctx.express = app;
}

/** `app.use(authenticate)`: not express.json(), cors(), morgan() or helmet() alone. */
function isLayer(call: CallExpr, imports: ExpressImports): boolean {
  const [only] = call.args;
  return call.args.length !== 1 || (only?.kind === "Identifier" && only.name !== imports.helmet && only.name !== imports.cookieParser) || only?.kind === "ArrowExpr" || only?.kind === "Literal" ||
    (only?.kind === "CallExpr" && only.callee.kind === "Identifier" && only.callee.name !== imports.cors && only.callee.name !== imports.morgan &&
      only.callee.name !== imports.helmet && only.callee.name !== imports.cookieParser);
}

function middleware(arg: Expr, imports: ExpressImports, allowed: Set<Expr>): Middleware {
  const form = urlencodedUse(arg, imports, allowed);
  if (form) return form;
  const security = helmetUse(arg, imports, allowed);
  if (security) return security;
  if (arg.kind === "CallExpr" && !arg.awaited && !arg.typeArgs) {
    const c = arg.callee;
    if (c.kind === "MemberExpr" && c.property === "json" && c.object.kind === "Identifier" && c.object.name === imports.express) {
      const { limit } = bodyOptions(arg, "express.json");
      allowed.add(c.object);
      return { kind: "json", ...(limit && { limit }) };
    }
    if (c.kind === "Identifier" && c.name === imports.cors) {
      if (arg.args.length) fail("cors() options are not supported yet", arg.pos);
      allowed.add(c);
      return { kind: "cors" };
    }
    if (c.kind === "Identifier" && c.name === imports.morgan) {
      const format = arg.args[0];
      if (arg.args.length !== 1 || format?.kind !== "Literal" || (format.value !== "dev" && format.value !== "tiny"))
        fail('supported morgan formats: morgan("dev") and morgan("tiny")', arg.pos);
      allowed.add(c);
      return { kind: "morgan", format: format.value };
    }
  }
  return fail("this Express middleware is not supported yet", arg.pos,
    'supported: app.use(express.json()), app.use(cors()) and app.use(morgan("dev"))');
}

/**
 * `holder` is the file whose module gets the handler; `atPath` runs the checks of the
 * path in the file that declares the route.
 */
function lowerRoute(method: Method, path: string, pos: number, arrow: ArrowExpr, app: ExpressApp, holder: ExpressScope,
  named?: string, group?: string, atPath: <T>(check: () => T) => T = check => check()): Route {
  const { reserved, top, nested } = holder;
  const segments = atPath(() => parsePath(path, pos));
  const names = segments.filter(isParam).map(s => s.slice(1));
  atPath(() => {
    if (new Set(names).size !== names.length) fail("a route parameter appears twice", pos);
    checkRoute(method, segments, path, pos, app);
  });
  const body: Block = arrow.body.kind === "Block" ? arrow.body
    : { kind: "Block", body: [{ kind: "ExprStmt", expr: arrow.body, pos: arrow.body.pos }], pos: arrow.pos };
  const forwards = arrow.params.length < 4 && expandNextErrors(body, arrow.params, app, app.registration ?? pos, thrownScope(holder, app, !!app.mounted), true);
  if (arrow.params.length > 2 && !forwards)
    fail("next() is not supported yet: a route handler takes (req, res)", arrow.params[2]!.pos);
  arrow.params.forEach((p, i) => {
    if (p.optional || p.defaultValue) fail("route handler parameters have no default value", p.pos);
    const expected = i === 0 ? "Request" : i === 1 ? "Response" : "NextFunction";
    if (p.type && (p.type.kind !== "TypeRef" || p.type.name !== "express:" + expected))
      fail(`expected ${p.name}: ${expected}`, p.type.pos, 'import { type Request, type Response } from "express";');
    if (p.type?.kind === "TypeRef" && p.type.args.length)
      fail(`type arguments of ${expected} are not supported yet`, p.type.pos, `${p.name}: ${expected}`);
  });
  const [reqParam, resParam] = arrow.params;

  const taken = new Set<string>([...reserved, ...collectNames(body)]);
  const fresh = (base: string) => {
    let id = base;
    for (let n = 2; taken.has(id) || taken.has(rustName(id)); n++) id = base + n;
    taken.add(id);
    return id;
  };
  const identifiers = new Map<string, string>();
  for (const name of names) {
    let id = name;
    for (let n = 2; taken.has(id) || taken.has(rustName(id)); n++) id = `${name}Param${n > 2 ? n - 1 : ""}`;
    taken.add(id);
    identifiers.set(name, id);
  }

  const req = reqParam?.name;
  const res = resParam?.name;
  // const user: User = req.body; → decoded from the JSON body (express.json()).
  let readsBody = false;
  forEachStmt(body.body, s => {
    if (s.kind === "LetDecl" && s.init?.kind === "MemberExpr" && s.init.property === "body" &&
        s.init.object.kind === "Identifier" && s.init.object.name === req) {
      if (s.restBody) s.type ??= typeRef("json:value", s.pos);
      if (!s.type) fail("req.body needs an explicit type", s.pos, `const ${s.name || "user"}: User = req.body;`);
      const placeholder: CallExpr = { kind: "CallExpr", callee: { kind: "Identifier", name: "req.body", pos: s.init.pos }, args: [], pos: s.init.pos };
      app.bodies.add(placeholder);
      s.init = placeholder;
      readsBody = true;
    }
  });
  // req.file, req.files: the files of the route's multer middleware, which also fills req.body.
  const uploads = lowerUploadReads(body, req, fresh, readsBody);
  if (readsBody && !uploads && !app.middleware.some(m => m.kind === "json" || m.kind === "urlencoded"))
    fail("req.body needs app.use(express.json()) before the routes", pos);

  // req.query.search, req.get("X-Id"), req.path: reads of the incoming request.
  let incoming: string | undefined;
  lowerRequestReads(body, req, () => incoming ??= fresh("incoming"), app.middleware);
  lowerSendFile(body, res, () => incoming ??= fresh("incoming"));
  lowerRedirect(body, res, () => incoming ??= fresh("incoming"));

  // req.user: a field of the Express augmentation, set by middleware.
  const fields = requestReads(body, req, app.request);
  const local = declaredNames(body.body);
  for (const p of arrow.params) local.add(p.name);
  const callees = new Set<Expr>();
  forEachExpr(body, e => {
    if (e.kind === "CallExpr") callees.add(e.callee);
    if (e.kind === "ArrowExpr") for (const p of e.params) local.add(p.name);
  });
  const shared = new Set<string>();
  forEachExpr(body, e => {
    if (req && e.kind === "MemberExpr" && e.object.kind === "MemberExpr" && e.object.property === "params" &&
        e.object.object.kind === "Identifier" && e.object.object.name === req) {
      const id = identifiers.get(e.property);
      if (!id) fail(`\`${e.property}\` is not a parameter of ${path}`, e.pos, names.length ? "parameters: " + names.join(", ") : undefined);
      Object.assign(e, { kind: "Identifier", name: id, object: undefined, property: undefined });
      return;
    }
    if (req && e.kind === "MemberExpr" && e.property === "body" && e.object.kind === "Identifier" && e.object.name === req)
      fail("read req.body in a declaration with its type", e.pos, "const user: User = req.body;");
    if (res && e.kind === "MemberExpr" && e.object.kind === "Identifier" && e.object.name === res) {
      if (!RESPONSE_METHODS.has(e.property))
        fail(`res.${e.property} is not supported yet`, e.pos, "supported: res.status(code), res.json(value), res.send(text), res.set(name, value), res.setHeader(name, value) and res.end(body)");
      if (!callees.has(e)) fail(`call res.${e.property}(...)`, e.pos);
      return;
    }
    if (e.kind === "AssignExpr" && e.op === "=" && e.target.kind === "Identifier" && top.has(e.target.name) && !local.has(e.target.name) &&
        top.get(e.target.name)!.init?.kind === "ArrayExpr")
      fail(`\`${e.target.name}\` is shared by the route handlers: modify it in place`, e.pos, `${e.target.name}.push(...), ${e.target.name}.splice(...)`);
    if (e.kind !== "Identifier") return;
    if (e.name === req && !fields.has(e)) fail("only req.params.<name> and req.body are supported", e.pos);
    if (e.name === res && !isResponseReceiver(e, body))
      fail("the response can only be used to send a reply", e.pos, "res.status(code), res.json(value), res.send(text)");
    if (local.has(e.name)) return;
    if (top.has(e.name)) shared.add(e.name);
    else if (nested.has(e.name))
      fail(`a route handler cannot use \`${e.name}\`, declared in a nested block`, e.pos, "declare it at the top level, or inside the handler");
  });
  body.body = body.body.flatMap(s => splitReturns(s, res));
  if (res) for (const { body: done } of fileCallbacks(body, res)) (done as Block).body = (done as Block).body.flatMap(s => splitReturns(s, res));

  const fnName = named ? uniqueName(rustName(named).replace(/^r#/, ""), reserved) : handlerName(method, segments, reserved);
  reserved.add(fnName);
  const params = names.map(name => ({ name: identifiers.get(name)!, type: typeRef("string", pos), pos }));
  for (const name of shared) params.push({ name, type: typeRef("_shared", pos), pos });
  if (res) params.push({ name: res, type: typeRef("express.Response", resParam!.pos), pos: resParam!.pos });
  if (incoming) params.push(incomingParam(incoming, pos));
  const fn: FnDecl = { kind: "FnDecl", name: fnName, async: !!(arrow as { async?: boolean }).async, params,
    returnType: undefined, body, exported: false, pos: arrow.pos };
  const route: Route = { method, path, axumPath: axumPath(segments, app), params: names.map(n => identifiers.get(n)!),
    shared: [...shared], res, body: readsBody, fn, ...(group && { group }), ...(holder.app.module && { module: holder.app.module }),
    ...(incoming && { incoming }) };
  app.routes.push(route);
  holder.app.handlers.set(fn, route);
  if (holder.app !== app) holder.app.routes.push(route);
  return route;
}

/** Where the calls of a handler are looked up (expressThrown.ts). */
export const thrownScope = (holder: ExpressScope, app: ExpressApp, mounted: boolean): ThrownScope =>
  ({ mounted, program: holder.program, entry: holder.entry, atHandlers: check => app.atEntry!(check), interfaceOf: name => app.interfaceOf?.(name) });

function typeRef(name: string, pos: number): TypeNode {
  return { kind: "TypeRef", name, args: [], pos };
}

/** `let count = 0;` → int: the type of a shared variable initialized by a literal or a pg pool. */
export function literalType(e: Expr): TypeNode | undefined {
  if (e.kind === "NewExpr" && e.className === "pg:Pool") return typeRef("pg:Pool", e.pos);
  // const ID = /^\d+$/: a RegExp (regex.ts).
  // const page = Handlebars.compile(source), lowered by handlebars.ts.
  if (e.kind === "CallExpr" && e.callee.kind === "Identifier" && e.callee.name === "hb:compile") return typeRef("HandlebarsTemplateDelegate", e.pos);
  if (e.kind === "RegexExpr" || (e.kind === "NewExpr" && e.className === "RegExp")) return typeRef("RegExp", e.pos);
  // const PRICE = new Intl.NumberFormat(...) (numberLocales.ts).
  if (e.kind === "NewExpr" && e.className === "Intl.NumberFormat") return typeRef("Intl.NumberFormat", e.pos);
  // const NAME = process.env.NAME || "api", const DEBUG = process.env.DEBUG === "1" (processEnv.ts).
  if (e.kind === "BinaryExpr" && readsEnv(e.left)) {
    if (e.op === "||" || e.op === "??") return literalType(e.right);
    if (["===", "!==", "==", "!="].includes(e.op)) return typeRef("boolean", e.pos);
  }
  const value = e.kind === "UnaryExpr" && e.op === "-" ? e.operand : e;
  if (value.kind !== "Literal") return;
  if (value.litKind === "string") return typeRef("string", e.pos);
  if (value.litKind === "boolean") return typeRef("boolean", e.pos);
  return typeRef(/[.eE]/.test(String((value as { raw?: string }).raw ?? value.value)) ? "double" : "int", e.pos);
}

/** `res.json(...)`, `res.status(404).send(...)`: the identifier is the receiver of a response call. */
export function isResponseReceiver(id: Expr, body: Block): boolean {
  let found = false;
  forEachExpr(body, e => {
    if (e.kind === "MemberExpr" && e.object === id && RESPONSE_METHODS.has(e.property)) found = true;
  });
  return found;
}

/** `return res.json(x);` → `res.json(x); return;` (Express code often returns the reply). */
function splitReturns(s: Stmt, res: string | undefined): Stmt[] {
  const one = (st: Stmt): Stmt => {
    const out = splitReturns(st, res);
    return out.length === 1 ? out[0]! : { kind: "Block", body: out, pos: st.pos };
  };
  switch (s.kind) {
    case "ReturnStmt": {
      if (!s.value) return [s];
      if (!res || !sendsReply(s.value, res))
        fail("a route handler returns no value", s.value.pos, "send the reply with res.json(...) or res.send(...), then return;");
      return [{ kind: "ExprStmt", expr: s.value, pos: s.pos, comments: s.comments },
        { kind: "ReturnStmt", value: undefined, pos: s.pos, after: s.after }];
    }
    case "Block": s.body = s.body.flatMap(st => splitReturns(st, res)); return [s];
    case "IfStmt": s.then = one(s.then); if (s.else) s.else = one(s.else); return [s];
    case "LoopStmt": case "ForOfStmt": s.body = one(s.body); return [s];
    case "SwitchStmt": for (const c of s.cases) c.body = c.body.flatMap(st => splitReturns(st, res)); return [s];
    case "TryStmt":
      for (const b of [s.block, s.handler, s.finalizer]) if (b) splitReturns(b, res);
      return [s];
    default: return [s];
  }
}

export function sendsReply(e: Expr, res: string): boolean {
  if (e.kind !== "CallExpr" || e.callee.kind !== "MemberExpr" || HEADERS_ONLY.has(e.callee.property)) return false;
  return onResponse(e, res);
}

/** `res.status(404).set(...).send(...)`: a chain of response calls on `res`. */
function onResponse(e: Expr, res: string): boolean {
  if (e.kind !== "CallExpr" || e.callee.kind !== "MemberExpr" || !RESPONSE_METHODS.has(e.callee.property)) return false;
  const object = e.callee.object;
  return (object.kind === "Identifier" && object.name === res) || onResponse(object, res);
}

// ---------- paths ----------

const isParam = (segment: string) => segment.startsWith(":");
const sameSegment = (a: string, b: string) => isParam(a) === isParam(b) && (isParam(a) || a.toLowerCase() === b.toLowerCase());

export function parsePath(path: string, pos: number): string[] {
  if (isCatchAll(path)) return ["*"];
  if (!path.startsWith("/")) fail("a route path starts with /", pos);
  if (path === "/") return [];
  if (path.endsWith("/")) fail("remove the trailing / of the route path", pos);
  return path.slice(1).split("/").map(segment => {
    if (isParam(segment)) {
      if (!/^:[A-Za-z_][A-Za-z0-9_]*$/.test(segment))
        fail(`unsupported route parameter \`${segment}\``, pos, "use :name, made of letters, digits and _");
      return segment;
    }
    if (!segment) fail("a route path has no empty segment", pos);
    if (!/^[A-Za-z0-9._~!$&'@,;=-]+$/.test(segment))
      fail(`unsupported route path segment \`${segment}\``, pos, "patterns (*, ?, +, parentheses) are not supported yet");
    return segment;
  });
}

/** Express tries routes in order: a route matched by an earlier one never runs. */
function checkRoute(method: Method, segments: string[], path: string, pos: number, app: ExpressApp): void {
  checkCatchAll(method, path, pos, app.routes);
  for (const earlier of app.routes) {
    const before = parsePath(earlier.path, 0);
    if (before.length !== segments.length) continue;
    const same = before.every((s, i) => sameSegment(s, segments[i]!));
    if (same && before.some((s, i) => !isParam(s) && s !== segments[i]))
      fail(`write ${path} exactly like ${earlier.path}`, pos, "Axum routes are case-sensitive");
    const covers = before.every((s, i) => isParam(s) || (!isParam(segments[i]!) && s.toLowerCase() === segments[i]!.toLowerCase()));
    if (earlier.method === method && covers)
      fail(`route ${method.toUpperCase()} ${path} is unreachable: ${earlier.path} is declared before it and matches the same paths`, pos,
        "declare the more specific route first");
  }
}

/**
 * Axum picks the most specific path, then its method; Express picks the first route
 * matching both. They agree when the specific path handles every method of the general one.
 */
function checkOverlaps(app: ExpressApp, at: (route: Route, check: () => void) => void): void {
  const shapes = new Map<string, { segments: string[]; methods: Set<Method>; route: Route }>();
  for (const route of app.routes) {
    const shape = shapes.get(route.axumPath);
    // A mounted router answers OPTIONS with its own methods only.
    if (shape && shape.route.group !== route.group) {
      const where = (r: Route) => r.group ? "in " + r.group : "on the application";
      at(route, () => fail(`${route.path} is declared ${where(shape.route)} and ${where(route)}`, route.fn.pos, "declare the routes of a path in the same router"));
    }
    if (shape) shape.methods.add(route.method);
    else shapes.set(route.axumPath, { segments: parsePath(route.path, 0), methods: new Set([route.method]), route });
  }
  const list = [...shapes.values()];
  for (const a of list) for (const b of list) {
    if (a === b || a.segments.length !== b.segments.length || isCatchAll(a.route.path) || isCatchAll(b.route.path)) continue;
    const pairs = a.segments.map((s, i) => [s, b.segments[i]!] as const);
    if (!pairs.every(([x, y]) => isParam(x) || isParam(y) || x.toLowerCase() === y.toLowerCase())) continue;
    const aSpecific = pairs.every(([x, y]) => !isParam(x) || isParam(y));
    const bSpecific = pairs.every(([x, y]) => !isParam(y) || isParam(x));
    if (!aSpecific && !bSpecific)
      at(a.route, () => fail(`routes ${a.route.path} and ${b.route.path} match the same paths in different ways`, a.route.fn.pos, "make one of them more specific"));
    if (!aSpecific) continue;
    for (const m of b.methods) {
      if (!a.methods.has(m)) at(a.route, () =>
        fail(`${m.toUpperCase()} ${a.route.path} would run the ${b.route.path} handler in Express, but not in Axum`, a.route.fn.pos,
          `declare app.${m}("${a.route.path}", ...) too, or rename one of the paths`));
    }
  }
}

/** Parameters at the same position share one Axum name: handlers extract them by position. */
function axumPath(segments: string[], app: ExpressApp): string {
  if (!segments.length) return "/";
  if (segments[0] === "*") return CATCH_ALL;
  const key = (s: string[], i: number) => s.slice(0, i).map(p => isParam(p) ? ":" : p.toLowerCase()).join("/");
  const known = new Map<string, string>();
  for (const route of app.routes) {
    const other = parsePath(route.path, 0);
    const axum = route.axumPath.slice(1).split("/");
    other.forEach((s, i) => { if (isParam(s)) known.set(key(other, i), axum[i]!.slice(1, -1)); });
  }
  return "/" + segments.map((s, i) => isParam(s) ? `{${known.get(key(segments, i)) ?? s.slice(1)}}` : s).join("/");
}

function handlerName(method: Method, segments: string[], reserved: Set<string>): string {
  const words = segments.map(s => s === "*" ? "all" : rustName(s.replace(/^:/, "")).replace(/^r#/, "").replace(/[^A-Za-z0-9_]/g, "_"));
  return uniqueName((method + "_" + (words.join("_") || "root")).replace(/_+/g, "_").replace(/_$/, ""), reserved);
}

function uniqueName(base: string, reserved: Set<string>): string {
  let name = base;
  for (let n = 2; reserved.has(name); n++) name = `${base}_${n}`;
  return name;
}

/** `GET,HEAD,POST`: the Allow list Express sends for OPTIONS, in route order. */
export function allowList(routes: Route[]): string {
  const methods: string[] = [];
  for (const r of routes) for (const m of r.method === "get" ? ["GET", "HEAD"] : [r.method.toUpperCase()])
    if (!methods.includes(m)) methods.push(m);
  return methods.join(",");
}

// ---------- names ----------

export function topLevelNames(program: Program): Set<string> {
  const names = new Set<string>(["main"]);
  for (const s of program.body) {
    if ("name" in s && typeof s.name === "string") { names.add(s.name); names.add(rustName(s.name)); }
  }
  for (const imp of program.imports ?? []) for (const b of imp.bindings) { names.add(b.local); names.add(rustName(b.local)); }
  return names;
}

/** Every `name` written in a subtree: identifiers, declarations, fields, bindings. */
export function collectNames(node: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(node)) for (const item of node) collectNames(item, out);
  else if (node && typeof node === "object") {
    for (const [key, value] of Object.entries(node)) {
      if (key === "name" && typeof value === "string") out.add(value);
      else if (key !== "comments" && key !== "after" && key !== "endComments") collectNames(value, out);
    }
  }
  return out;
}

/** Visits statements, nested blocks included (not nested functions). */
export function forEachStmt(stmts: Stmt[], visit: (s: Stmt) => void): void {
  const walk = (s: Stmt | undefined): void => {
    if (!s) return;
    visit(s);
    switch (s.kind) {
      case "Block": s.body.forEach(walk); break;
      case "IfStmt": walk(s.then); walk(s.else); break;
      case "LoopStmt": walk(s.init); walk(s.body); break;
      case "ForOfStmt": walk(s.body); break;
      case "SwitchStmt": s.cases.forEach(c => c.body.forEach(walk)); break;
      case "TryStmt": walk(s.block); walk(s.handler); walk(s.finalizer); break;
      default: break;
    }
  };
  stmts.forEach(walk);
}

/** Variables declared by statements (nested blocks included, nested functions excluded). */
export function declaredNames(stmts: Stmt[]): Set<string> {
  const out = new Set<string>();
  forEachStmt(stmts, s => {
    if (s.kind === "LetDecl") {
      if (s.pattern) collectNames(s.pattern, out); else out.add(s.name);
    } else if (s.kind === "ForOfStmt") {
      const loop = s as { pattern?: unknown; name?: unknown };
      collectNames(loop.pattern, out);
      if (typeof loop.name === "string") out.add(loop.name);
    } else if (s.kind === "TryStmt" && s.param) out.add(s.param);
  });
  return out;
}

// ---------- WebSockets ----------

interface Sockets {
  name: string;
  path?: string;
  handler: ArrowExpr;
  socketClass?: string;
  /** The `wss.on("connection", ...)` statement. */
  stmt: Stmt;
  comments?: Comment[];
  after?: Comment[];
}

const WS_SHAPE = "const server = app.listen(port); const wss = new WebSocketServer({ server }); wss.on(\"connection\", (ws) => { ... });";

/**
 * `const server = app.listen(...)`, then `new WebSocketServer({ server })` and its
 * connection handler: the last statements of the application. `wss.clients` becomes
 * a call of the runtime, in every function of the file.
 */
function attachWebSockets(program: Program, main: FnDecl, stmts: Stmt[], app: ExpressApp,
  ws: NonNullable<ExpressImports["ws"]>, ctx: Ctx): Sockets | undefined {
  renameWsTypes(program, ws);
  if (!ws.server) {
    forEachExpr(main.body, e => {
      if (e.kind === "NewExpr" && e.className === "WebSocket") fail("WebSocket clients are not supported yet", e.pos);
    });
    return undefined;
  }
  const at = stmts.findIndex(s => s.kind === "LetDecl" && !!s.init && isListenCall(s.init, app.app));
  const listen = stmts[at] as LetDecl | undefined;
  if (!listen) fail("attach the WebSocketServer to the server that app.listen returns", ws.pos, WS_SHAPE);
  if (listen.mutable || listen.pattern || listen.type) fail("declare the server with const server = app.listen(...)", listen.pos);
  const server = listen.name;
  stmts[at] = { kind: "ExprStmt", expr: listen.init!, pos: listen.pos, comments: listen.comments, after: listen.after };
  const [decl, on, extra] = stmts.splice(at + 1);
  const create = decl?.kind === "LetDecl" && decl.init?.kind === "NewExpr" && decl.init.className === ws.server ? decl.init : undefined;
  if (!create) fail(`after app.listen, create the WebSocket server: const wss = new ${ws.server}({ ${server} });`, decl?.pos ?? listen.pos, "the server runs until the process stops");
  const wssDecl = decl as LetDecl;
  if (wssDecl.mutable || wssDecl.pattern || wssDecl.type || create.typeArgs) fail(`declare it with const wss = new ${ws.server}({ ${server} });`, wssDecl.pos);
  const [options] = create.args;
  if (create.args.length !== 1 || options?.kind !== "ObjectExpr") fail(`expected new ${ws.server}({ ${server} })`, create.pos);
  let attached = false;
  let path: string | undefined;
  for (const f of options.fields) {
    if (f.name === "server" && f.value.kind === "Identifier" && f.value.name === server) attached = true;
    else if (f.name === "path" && f.value.kind === "Literal" && typeof f.value.value === "string") {
      path = f.value.value;
      if (!path.startsWith("/")) fail("a WebSocket path starts with /", f.value.pos);
    } else fail(`WebSocketServer option \`${f.name}\` is not supported yet`, f.pos, "supported: { server, path: \"/path\" }");
  }
  if (!attached) fail(`attach it to the Express server: new ${ws.server}({ server: ${server} })`, options.pos);
  const name = wssDecl.name;
  const call = on?.kind === "ExprStmt" && on.expr.kind === "CallExpr" ? on.expr : undefined;
  const callee = call?.callee;
  const [event, handler] = call?.args ?? [];
  if (!call || callee?.kind !== "MemberExpr" || callee.object.kind !== "Identifier" || callee.object.name !== name ||
      callee.property !== "on" || call.args.length !== 2 || event?.kind !== "Literal" || event.value !== "connection" || call.awaited)
    fail(`handle the connections: ${name}.on("connection", (ws) => { ... });`, on?.pos ?? wssDecl.pos);
  if (handler?.kind !== "ArrowExpr")
    fail("a connection handler is an arrow function written in place", handler?.pos ?? call.pos, `${name}.on("connection", (ws) => { ... })`);
  if (extra) fail(`${name}.on("connection", ...) must be the last statement`, extra.pos, "the server runs until the process stops");

  // wss.clients.size, wss.clients.forEach(...), for (const client of wss.clients): runtime calls.
  declareWsFunctions(ctx);
  const rewrite = (e: Expr) => {
    if (e.kind === "MemberExpr" && e.object.kind === "MemberExpr" && e.object.property === "clients" &&
        e.object.object.kind === "Identifier" && e.object.object.name === name && e.property === "size") {
      Object.assign(e, { kind: "CallExpr", callee: { kind: "Identifier", name: WS_SIZE_FN, pos: e.pos }, args: [], object: undefined, property: undefined });
    } else if (e.kind === "MemberExpr" && e.object.kind === "Identifier" && e.object.name === name) {
      if (e.property !== "clients") fail(`${name}.${e.property} is not supported yet`, e.pos, `supported: ${name}.clients, ${name}.clients.size`);
      Object.assign(e, { kind: "CallExpr", callee: { kind: "Identifier", name: WS_CLIENTS_FN, pos: e.pos }, args: [], object: undefined, property: undefined });
    } else if (e.kind === "Identifier" && (e.name === name || e.name === server)) {
      fail(e.name === server ? `\`${server}\` can only create the WebSocket server` : `${name} can only list its clients: ${name}.clients`, e.pos);
    } else if (e.kind === "Identifier" && e.name === ws.server) {
      fail(`use ${ws.server} only in new ${ws.server}({ ${server} })`, e.pos);
    }
  };
  const bodies: Stmt[][] = [stmts, [handler.body.kind === "Block" ? handler.body : { kind: "ExprStmt", expr: handler.body, pos: handler.pos }]];
  for (const s of program.body) if (s.kind === "FnDecl" && s !== main) bodies.push(s.body.body);
  for (const body of bodies) forEachExpr(body, rewrite);
  return { name, path, handler, socketClass: ws.socket, stmt: on!, comments: wssDecl.comments, after: wssDecl.after };
}

function isListenCall(e: Expr, app: string): boolean {
  return e.kind === "CallExpr" && e.callee.kind === "MemberExpr" && e.callee.property === "listen" &&
    e.callee.object.kind === "Identifier" && e.callee.object.name === app;
}

/** `WebSocket` in types → the connection type; `WebSocket.RawData` → Buffer (ws gives a Buffer by default). */
function renameWsTypes(program: Program, ws: NonNullable<ExpressImports["ws"]>): void {
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (!node || typeof node !== "object") return;
    const n = node as { kind?: string; name?: string; pos?: number; args?: unknown[] };
    if (n.kind === "TypeRef" && ws.socket && n.name === ws.socket) n.name = "ws:WebSocket";
    else if (n.kind === "TypeRef" && ws.socket && n.name === ws.socket + ".RawData") n.name = "Buffer";
    else if (n.kind === "TypeRef" && ws.server && n.name === ws.server) fail(`${ws.server} values are not supported: use the server declared in main`, n.pos ?? ws.pos);
    for (const [key, value] of Object.entries(node)) if (key !== "comments" && key !== "after") visit(value);
  };
  visit(program.body);
}

const LISTENER_METHODS = new Set(["on", "once", "off", "addListener", "removeListener", "addEventListener", "removeEventListener", "removeAllListeners"]);

/** `wss.on("connection", (ws) => { ... })` → `async fn ws_connection(ws: WsClient, events: WsEvents)`. */
function lowerConnection(sockets: Sockets, reserved: Set<string>, top: Map<string, LetDecl>, nested: Set<string>): WsServer {
  const arrow = sockets.handler;
  const [param] = arrow.params;
  if (!param) fail("the connection handler takes the connection: (ws) => { ... }", arrow.pos);
  if (arrow.params.length > 1) fail("the upgrade request of a connection is not supported yet: the handler takes (ws)", arrow.params[1]!.pos);
  if (param.optional || param.defaultValue) fail("the connection parameter has no default value", param.pos);
  if (param.type && (param.type.kind !== "TypeRef" || param.type.name !== "ws:WebSocket")) fail("the connection is a WebSocket", param.type.pos);
  const socket = param.name;
  const body: Block = arrow.body.kind === "Block" ? arrow.body
    : { kind: "Block", body: [{ kind: "ExprStmt", expr: arrow.body, pos: arrow.body.pos }], pos: arrow.pos };

  // ws.on(event, listener) at the top of the handler: Node runs the handler whole, then the events.
  const events: WsServer["events"] = [];
  const prologue: Stmt[] = [];
  const registered = new Set<Expr>();
  for (const s of body.body) {
    const call = s.kind === "ExprStmt" && s.expr.kind === "CallExpr" ? s.expr : undefined;
    const callee = call?.callee.kind === "MemberExpr" && call.callee.object.kind === "Identifier" && call.callee.object.name === socket ? call.callee : undefined;
    if (!call || !callee || callee.property !== "on") { prologue.push(s); continue; }
    const [event, listener] = call.args;
    if (call.args.length !== 2 || event?.kind !== "Literal" || typeof event.value !== "string")
      fail(`expected ${socket}.on("message", (data, isBinary) => { ... })`, call.pos);
    const kind = event.value as WsEventKind;
    const spec = Object.hasOwn(WS_EVENTS, kind) ? WS_EVENTS[kind] : undefined;
    if (!spec) fail(`the ${event.value} event is not supported yet`, event.pos, "supported events: message, close and error");
    if (events.some(other => other.kind === kind)) fail(`a ${kind} listener is already registered`, call.pos, "handle the event in one listener");
    if (listener?.kind !== "ArrowExpr") fail("a listener is an arrow function written in place", listener?.pos ?? call.pos);
    if (listener.async) fail("async callbacks are not supported yet", listener.pos, "a WebSocket listener cannot be async");
    if (listener.params.length > spec.params.length)
      fail(`a ${kind} listener takes (${spec.params.map(p => p.name).join(", ")})`, listener.params[spec.params.length]!.pos);
    listener.params.forEach((p, i) => {
      const expected = spec.params[i]!;
      if (p.optional || p.defaultValue) fail("listener parameters have no default value", p.pos);
      if (p.type && (p.type.kind !== "TypeRef" || !expected.types.includes(p.type.name)))
        fail(`expected ${p.name}: ${expected.name}`, p.type.pos);
      p.type = typeRef(expected.types[0]!, p.pos);
    });
    if (listener.body.kind === "Block") forEachStmt(listener.body.body, st => {
      if (st.kind === "ReturnStmt" && st.value) fail("a WebSocket listener returns no value", st.value.pos);
    });
    registered.add(callee);
    events.push({ kind, arrow: listener, stmt: s });
  }
  forEachStmt(prologue, st => {
    if (st.kind === "ReturnStmt") fail("`return` in a connection handler is not supported yet", st.pos, "use if/else, and register the listeners at the top level of the handler");
  });
  forEachExpr(body, e => {
    if (e.kind === "MemberExpr" && LISTENER_METHODS.has(e.property) && !registered.has(e) &&
        e.object.kind === "Identifier" && e.object.name === socket)
      fail(e.property === "on" ? "register the listeners at the top level of the connection handler" : `${socket}.${e.property} is not supported yet`,
        e.pos, `${socket}.on("message", (data) => { ... })`);
  });

  // Variables of the handler and of its listeners; the other top-level ones are shared.
  const local = declaredNames(body.body);
  local.add(socket);
  forEachExpr(body, e => {
    if (e.kind === "ArrowExpr") {
      for (const p of e.params) local.add(p.name);
      if (e.body.kind === "Block") for (const n of declaredNames(e.body.body)) local.add(n);
    }
  });
  const shared = new Set<string>();
  forEachExpr(body, e => {
    if (e.kind === "AssignExpr" && e.op === "=" && e.target.kind === "Identifier" && top.has(e.target.name) && !local.has(e.target.name) &&
        top.get(e.target.name)!.init?.kind === "ArrayExpr")
      fail(`\`${e.target.name}\` is shared by the handlers: modify it in place`, e.pos, `${e.target.name}.push(...), ${e.target.name}.splice(...)`);
    if (e.kind !== "Identifier" || local.has(e.name)) return;
    if (top.has(e.name)) shared.add(e.name);
    else if (nested.has(e.name))
      fail(`a connection handler cannot use \`${e.name}\`, declared in a nested block`, e.pos, "declare it at the top level, or inside the handler");
  });
  body.body = [...prologue, ...events.map(e => e.stmt)];

  let fnName = "ws_connection";
  for (let n = 2; reserved.has(fnName); n++) fnName = `ws_connection_${n}`;
  reserved.add(fnName);
  const params = [{ name: socket, type: typeRef("ws:WebSocket", param.pos), pos: param.pos }];
  for (const name of shared) params.push({ name, type: typeRef("_shared", arrow.pos), pos: arrow.pos });
  const fn: FnDecl = { kind: "FnDecl", name: fnName, async: true, params, returnType: undefined, body, exported: false,
    pos: arrow.pos, comments: sockets.stmt.comments };
  sockets.stmt.comments = undefined;
  return { name: sockets.name, path: sockets.path, fn, socket, socketClass: sockets.socketClass, events,
    shared: [...shared], comments: sockets.comments, after: sockets.after };
}

export function isExpressCall(e: Expr, ctx: Ctx, ...properties: string[]): e is CallExpr {
  return e.kind === "CallExpr" && e.callee.kind === "MemberExpr" && properties.includes(e.callee.property) &&
    e.callee.object.kind === "Identifier" && e.callee.object.name === ctx.express?.app;
}

export const ROUTE_METHODS: readonly string[] = METHODS;

export function isResponse(t: Ty): boolean {
  return t.name === EXPRESS_RES.name;
}

// ---------- runtime ----------

// Express 4 behavior: X-Powered-By on every response, text/html for send(),
// JSON.stringify output for json(), finalhandler error pages (as with
// NODE_ENV=production), body-parser's JSON rules, cors() and morgan defaults.
export const expressRuntime = `
#[allow(dead_code)]
pub struct ExpressResponse {
    status: i32,
    /// The headers set by the handler, lowercase, in the order they were first set.
    headers: Vec<(String, String)>,
    body: Option<axum::body::Body>,
    error: Option<axum::http::StatusCode>,
}

#[allow(dead_code)]
impl ExpressResponse {
    pub fn new() -> Self {
        Self { status: 200, headers: Vec::new(), body: None, error: None }
    }

    /// The error page Express sends when a request cannot reach the handler.
    pub fn error(status: u16) -> Self {
        Self { error: axum::http::StatusCode::from_u16(status).ok(), ..Self::new() }
    }

    pub fn internal_error(&mut self) {
        // A reply already sent stays.
        if self.body.is_none() {
            self.error = Some(axum::http::StatusCode::INTERNAL_SERVER_ERROR);
        }
    }

    /// res.headersSent: a reply was given.
    pub fn headers_sent(&self) -> bool {
        self.body.is_some()
    }

    pub fn status(&mut self, code: i32) -> &mut Self {
        if self.body.is_none() {
            self.status = code;
        }
        self
    }

    /// res.setHeader(name, value): the value as given.
    pub fn set_header(&mut self, name: &str, value: &str) -> &mut Self {
        if self.body.is_some() {
            eprintln!("Error [ERR_HTTP_HEADERS_SENT]: Cannot set headers after they are sent to the client");
            return self;
        }
        // Node.js sends header text as Latin-1 and refuses control characters.
        if value.chars().any(|c| (c < ' ' && c != '\\t') || c == '\\x7f' || c > '\\u{ff}') {
            eprintln!("TypeError [ERR_INVALID_CHAR]: Invalid character in header content [\\"{name}\\"]");
            self.error = Some(axum::http::StatusCode::INTERNAL_SERVER_ERROR);
            return self;
        }
        let name = name.to_ascii_lowercase();
        match self.headers.iter_mut().find(|(n, _)| *n == name) {
            Some(header) => header.1 = value.to_owned(),
            None => self.headers.push((name, value.to_owned())),
        }
        self
    }

    /// res.set(name, value): a text Content-Type gets \`; charset=utf-8\`, as with Express.
    pub fn set(&mut self, name: &str, value: &str) -> &mut Self {
        let has_charset = value.split(';').skip(1).any(|param| param.split('=').next().is_some_and(|key| key.trim().eq_ignore_ascii_case("charset")));
        let media = value.split(';').next().unwrap_or("");
        if name.eq_ignore_ascii_case("content-type") && !has_charset
            && (media.starts_with("text/") || media.starts_with("application/javascript") || media.starts_with("application/json")) {
            return self.set_header(name, &format!("{value}; charset=utf-8"));
        }
        self.set_header(name, value)
    }

    fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(n, _)| n == name).map(|(_, value)| value.as_str())
    }

    pub fn send(&mut self, text: &str) {
        let content_type = express_charset(self.header("content-type").unwrap_or("text/html"));
        self.reply(&content_type, text.as_bytes().to_vec());
    }

    /// res.send(buffer): application/octet-stream unless the type was set.
    pub fn send_bytes(&mut self, bytes: &[u8]) {
        let content_type = self.header("content-type").unwrap_or("application/octet-stream").to_owned();
        self.reply(&content_type, bytes.to_vec());
    }

    pub fn json<T: serde::Serialize + ?Sized>(&mut self, value: &T) {
        let mut out = Vec::with_capacity(128);
        let mut serializer = serde_json::Serializer::with_formatter(&mut out, ExpressJsonFormatter);
        value.serialize(&mut serializer).expect("JSON value");
        let content_type = express_charset(self.header("content-type").unwrap_or("application/json"));
        self.reply(&content_type, out);
    }

    /// res.end(): the body as is, with the headers set before.
    pub fn end(&mut self, bytes: &[u8]) {
        if self.body.is_some() {
            // Node.js ignores a second res.end() without body.
            if !bytes.is_empty() {
                eprintln!("Error [ERR_STREAM_WRITE_AFTER_END]: write after end");
            }
            return;
        }
        self.body = Some(bytes.to_vec().into());
    }

    pub fn reply(&mut self, content_type: &str, body: Vec<u8>) {
        if self.body.is_some() {
            eprintln!("Error [ERR_HTTP_HEADERS_SENT]: Cannot set headers after they are sent to the client");
            return;
        }
        self.set_header("content-type", content_type);
        self.body = Some(body.into());
    }
}

/// The Content-Type of res.send: its charset parameter becomes utf-8, the parameters
/// sorted by name as the content-type package formats them.
fn express_charset(content_type: &str) -> String {
    match content_type {
        "text/html" => return "text/html; charset=utf-8".to_owned(),
        "application/json" => return "application/json; charset=utf-8".to_owned(),
        _ => {}
    }
    let mut parts = content_type.split(';');
    let media = parts.next().unwrap_or("").trim().to_ascii_lowercase();
    let mut params: Vec<(String, String)> = parts
        .filter_map(|param| param.split_once('='))
        .map(|(key, value)| (key.trim().to_ascii_lowercase(), value.trim().trim_matches('"').to_owned()))
        .filter(|(key, _)| key != "charset")
        .collect();
    params.push(("charset".to_owned(), "utf-8".to_owned()));
    params.sort_by(|a, b| a.0.cmp(&b.0));
    let token = |value: &str| !value.is_empty() && value.bytes().all(|b| b.is_ascii_alphanumeric() || b"!#$%&'*+.^_\`|~-".contains(&b));
    params.iter().fold(media, |out, (key, value)| {
        if token(value) { format!("{out}; {key}={value}") } else { format!("{out}; {key}=\\"{}\\"", value.replace('\\\\', "\\\\\\\\").replace('"', "\\\\\\"")) }
    })
}

impl axum::response::IntoResponse for ExpressResponse {
    fn into_response(self) -> axum::response::Response {
        use axum::http::{HeaderName, HeaderValue, StatusCode};
        if let Some(status) = self.error {
            return express_error_page(status, status.canonical_reason().unwrap_or(""));
        }
        let Some(body) = self.body else {
            eprintln!("error: the route handler sent no response");
            return express_error_page(StatusCode::INTERNAL_SERVER_ERROR, "Internal Server Error");
        };
        let Some(status) = u16::try_from(self.status).ok().and_then(|code| StatusCode::from_u16(code).ok()) else {
            eprintln!("RangeError [ERR_HTTP_INVALID_STATUS_CODE]: Invalid status code: {}", self.status);
            return express_error_page(StatusCode::INTERNAL_SERVER_ERROR, "Internal Server Error");
        };
        // Express strips the body and its type from 204 and 304 replies.
        let empty = status == StatusCode::NO_CONTENT || status == StatusCode::NOT_MODIFIED;
        let mut response = axum::response::Response::new(if empty { axum::body::Body::empty() } else { body });
        *response.status_mut() = status;
        let headers = response.headers_mut();
        headers.insert("x-powered-by", HeaderValue::from_static("Express"));
        for (name, value) in self.headers {
            if empty && matches!(name.as_str(), "content-type" | "content-length" | "transfer-encoding") {
                continue;
            }
            let bytes: Vec<u8> = value.chars().map(|c| c as u8).collect();
            if let (Ok(name), Ok(value)) = (HeaderName::from_bytes(name.as_bytes()), HeaderValue::from_bytes(&bytes)) {
                headers.insert(name, value);
            }
        }
        response
    }
}

/// JSON.stringify number format: \`2\` rather than \`2.0\`, \`1e+21\` rather than \`1e21\`.
pub struct ExpressJsonFormatter;

impl serde_json::ser::Formatter for ExpressJsonFormatter {
    fn write_f64<W: ?Sized + std::io::Write>(&mut self, writer: &mut W, value: f64) -> std::io::Result<()> {
        let abs = value.abs();
        // The usual numbers: an integer without a decimal part, or the shortest decimal form.
        if value.fract() == 0.0 && abs < 1e15 {
            return self.write_i64(writer, value as i64);
        }
        if (1e-4..1e15).contains(&abs) {
            return serde_json::ser::CompactFormatter.write_f64(writer, value);
        }
        let text = if value == 0.0 {
            "0".to_owned()
        } else if abs >= 1e21 || abs < 1e-6 {
            let exponent = format!("{value:e}");
            match exponent.split_once('e') {
                Some((mantissa, power)) if !power.starts_with('-') => format!("{mantissa}e+{power}"),
                _ => exponent,
            }
        } else {
            format!("{value}")
        };
        writer.write_all(text.as_bytes())
    }

    fn write_f32<W: ?Sized + std::io::Write>(&mut self, writer: &mut W, value: f32) -> std::io::Result<()> {
        self.write_f64(writer, f64::from(value))
    }
}

/// finalhandler's HTML page.
pub fn express_error_page(status: axum::http::StatusCode, message: &str) -> axum::response::Response {
    use axum::response::IntoResponse;
    let message = message.replace('&', "&amp;").replace('\\'', "&#39;").replace('"', "&quot;").replace('<', "&lt;").replace('>', "&gt;");
    let body = format!("<!DOCTYPE html>\\n<html lang=\\"en\\">\\n<head>\\n<meta charset=\\"utf-8\\">\\n<title>Error</title>\\n</head>\\n<body>\\n<pre>{message}</pre>\\n</body>\\n</html>\\n");
    let headers = [
        ("x-powered-by", "Express"),
        ("content-security-policy", "default-src 'none'"),
        ("x-content-type-options", "nosniff"),
        ("content-type", "text/html; charset=utf-8"),
    ];
    (status, headers, body).into_response()
}

/// "Cannot GET /path", with the path encoded like encodeurl.
pub async fn express_not_found(method: axum::http::Method, uri: axum::http::Uri) -> axum::response::Response {
    let mut path = String::new();
    let bytes = uri.path().as_bytes();
    for (i, &byte) in bytes.iter().enumerate() {
        let encoded = byte == b'%'
            && !(i + 2 < bytes.len() && bytes[i + 1].is_ascii_hexdigit() && bytes[i + 2].is_ascii_hexdigit());
        let allowed = matches!(byte, 0x21 | 0x23..=0x3B | 0x3D | 0x3F..=0x5F | 0x61..=0x7A | 0x7C | 0x7E);
        if allowed && !encoded {
            path.push(byte as char);
        } else {
            path.push_str(&format!("%{byte:02X}"));
        }
    }
    express_error_page(axum::http::StatusCode::NOT_FOUND, &format!("Cannot {method} {path}"))
}

/// A path's methods, as listed in its Allow header. Each other method gets the 404
/// page (listing them all keeps Axum from adding its own 405 Allow header).
#[allow(dead_code)]
pub fn express_route(router: axum::routing::MethodRouter, allow: &'static str) -> axum::routing::MethodRouter {
    use axum::response::IntoResponse;
    use axum::routing::MethodFilter;
    let methods: Vec<&str> = allow.split(',').collect();
    let mut router = router;
    for (name, filter) in [
        ("GET", MethodFilter::GET),
        ("HEAD", MethodFilter::HEAD),
        ("POST", MethodFilter::POST),
        ("PUT", MethodFilter::PUT),
        ("PATCH", MethodFilter::PATCH),
        ("DELETE", MethodFilter::DELETE),
        ("TRACE", MethodFilter::TRACE),
        ("CONNECT", MethodFilter::CONNECT),
    ] {
        if !methods.contains(&name) {
            router = router.on(filter, express_not_found);
        }
    }
    router
        .options(move || async move {
            let headers = [("x-powered-by", "Express"), ("allow", allow), ("content-type", "text/html; charset=utf-8")];
            (headers, allow).into_response()
        })
        .fallback(express_not_found)
        .layer(axum::middleware::from_fn(express_caught))
}

/// req.body: the JSON value parsed by express_json, \`{}\` when there was none.
#[derive(Clone)]
#[allow(dead_code)]
pub struct ExpressBody(serde_json::Value);

#[allow(dead_code)]
impl ExpressBody {
    pub fn decode<T: serde::de::DeserializeOwned>(&self) -> Option<T> {
        T::deserialize(&self.0).ok()
    }
}

impl<S: Send + Sync> axum::extract::FromRequestParts<S> for ExpressBody {
    type Rejection = std::convert::Infallible;

    async fn from_request_parts(parts: &mut axum::http::request::Parts, _state: &S) -> Result<Self, Self::Rejection> {
        Ok(parts.extensions.remove::<ExpressBody>().unwrap_or(ExpressBody(serde_json::Value::Object(Default::default()))))
    }
}

/// express.json(): body-parser's defaults (application/json, 100kb, strict).
#[allow(dead_code)]
pub async fn express_json(request: axum::extract::Request, next: axum::middleware::Next) -> axum::response::Response {
    express_json_up_to(request, next, 102_400).await
}

/// express.json({ limit }): in bytes, 413 for a larger body.
#[allow(dead_code)]
pub async fn express_json_up_to(request: axum::extract::Request, next: axum::middleware::Next, limit: usize) -> axum::response::Response {
    use axum::http::{header, StatusCode};
    let (mut parts, body) = request.into_parts();
    let headers = &parts.headers;
    let has_body = headers.contains_key(header::TRANSFER_ENCODING) || headers.contains_key(header::CONTENT_LENGTH);
    let content_type = headers.get(header::CONTENT_TYPE).and_then(|value| value.to_str().ok()).unwrap_or("");
    let mut fields = content_type.split(';');
    let is_json = fields.next().is_some_and(|essence| essence.trim().eq_ignore_ascii_case("application/json"));
    let mut value = serde_json::Value::Object(Default::default());
    if has_body && is_json {
        let fail = |status: StatusCode| express_error_page(status, status.canonical_reason().unwrap_or(""));
        let charset = fields
            .filter_map(|field| field.split_once('='))
            .find(|(name, _)| name.trim().eq_ignore_ascii_case("charset"))
            .map(|(_, value)| value.trim().trim_matches('"').to_ascii_lowercase())
            .unwrap_or_else(|| "utf-8".to_owned());
        let encoding = headers.get(header::CONTENT_ENCODING).and_then(|value| value.to_str().ok()).unwrap_or("identity");
        if !charset.starts_with("utf-") || !encoding.eq_ignore_ascii_case("identity") {
            return fail(StatusCode::UNSUPPORTED_MEDIA_TYPE);
        }
        let Ok(bytes) = axum::body::to_bytes(body, limit).await else {
            return fail(StatusCode::PAYLOAD_TOO_LARGE);
        };
        let text = String::from_utf8_lossy(&bytes);
        let text = text.strip_prefix('\\u{feff}').unwrap_or(&text);
        if !text.is_empty() {
            let first = text.trim_start_matches([' ', '\\t', '\\n', '\\r']).chars().next();
            if first != Some('{') && first != Some('[') {
                return fail(StatusCode::BAD_REQUEST);
            }
            match serde_json::from_str(text) {
                Ok(parsed) => value = parsed,
                Err(_) => return fail(StatusCode::BAD_REQUEST),
            }
        }
        parts.extensions.insert(ExpressBody(value));
        return next.run(axum::extract::Request::from_parts(parts, axum::body::Body::empty())).await;
    }
    // express.urlencoded() may have parsed the body before.
    if parts.extensions.get::<ExpressBody>().is_none() {
        parts.extensions.insert(ExpressBody(value));
    }
    next.run(axum::extract::Request::from_parts(parts, body)).await
}

/// cors(): any origin; preflight requests get 204 with the default methods.
#[allow(dead_code)]
pub async fn express_cors(request: axum::extract::Request, next: axum::middleware::Next) -> axum::response::Response {
    use axum::http::{HeaderValue, Method, StatusCode};
    use axum::response::IntoResponse;
    if request.method() == Method::OPTIONS {
        let mut response = StatusCode::NO_CONTENT.into_response();
        let headers = response.headers_mut();
        headers.insert("x-powered-by", HeaderValue::from_static("Express"));
        headers.insert("access-control-allow-origin", HeaderValue::from_static("*"));
        headers.insert("access-control-allow-methods", HeaderValue::from_static("GET,HEAD,PUT,PATCH,POST,DELETE"));
        headers.insert("vary", HeaderValue::from_static("Access-Control-Request-Headers"));
        if let Some(requested) = request.headers().get("access-control-request-headers").filter(|value| !value.is_empty()) {
            headers.insert("access-control-allow-headers", requested.clone());
        }
        headers.insert("content-length", HeaderValue::from_static("0"));
        return response;
    }
    let mut response = next.run(request).await;
    response.headers_mut().insert("access-control-allow-origin", HeaderValue::from_static("*"));
    response
}

#[allow(dead_code)]
pub async fn express_morgan_dev(request: axum::extract::Request, next: axum::middleware::Next) -> axum::response::Response {
    express_morgan(request, next, true).await
}

#[allow(dead_code)]
pub async fn express_morgan_tiny(request: axum::extract::Request, next: axum::middleware::Next) -> axum::response::Response {
    express_morgan(request, next, false).await
}

/// morgan("dev") and morgan("tiny"): one line on stdout per response.
#[allow(dead_code)]
pub async fn express_morgan(request: axum::extract::Request, next: axum::middleware::Next, dev: bool) -> axum::response::Response {
    let start = std::time::Instant::now();
    let method = request.method().clone();
    let preflight = method == axum::http::Method::OPTIONS;
    let url = request.uri().path_and_query().map_or("/", |path| path.as_str()).to_owned();
    let response = next.run(request).await;
    let ms = start.elapsed().as_secs_f64() * 1000.0;
    let status = response.status().as_u16();
    // Axum adds content-length after the middleware: read the body size. Node drops
    // the length of 204 and 304 replies, except the one cors() sets.
    let header = response.headers().get("content-length").and_then(|value| value.to_str().ok()).map(str::to_owned);
    let length = match header.or_else(|| axum::body::HttpBody::size_hint(response.body()).exact().map(|n| n.to_string())) {
        Some(_) if (status == 204 || status == 304) && !preflight => "-".to_owned(),
        Some(length) => length,
        None => "-".to_owned(),
    };
    if !dev {
        println!("{method} {url} {status} {length} - {ms:.3} ms");
    } else if std::env::var_os("NO_COLOR").is_some_and(|value| !value.is_empty()) {
        println!("{method} {url} {status} {ms:.3} ms - {length}");
    } else {
        let color = match status {
            500.. => 31,
            400.. => 33,
            300.. => 36,
            200.. => 32,
            _ => 0,
        };
        println!("\\x1b[0m{method} {url} \\x1b[{color}m{status}\\x1b[0m {ms:.3} ms - {length}\\x1b[0m");
    }
    response
}

#[allow(dead_code)]
pub fn express_listen(app: axum::Router, port: impl Into<f64>, ready: impl FnOnce()) {
    let runtime = tokio::runtime::Builder::new_multi_thread().enable_all().build().expect("Tokio runtime");
    runtime.block_on(express_serve(app, port, ready));
}

pub async fn express_serve(app: axum::Router, port: impl Into<f64>, ready: impl FnOnce()) {
    let port: f64 = port.into();
    if port.fract() != 0.0 || !(0.0..65536.0).contains(&port) {
        eprintln!("RangeError [ERR_SOCKET_BAD_PORT]: options.port should be >= 0 and < 65536. Received {port}.");
        std::process::exit(1);
    }
    let port = port as u16;
    let listener = tokio::net::TcpListener::bind(("0.0.0.0", port)).await.unwrap_or_else(|error| {
        eprintln!("error: cannot listen on port {port}: {error}");
        std::process::exit(1)
    });
    express_end_on_error();
    let app = app.layer(axum::middleware::from_fn(express_caught));
    ready();
    // The address of the client: req.ip, the key of the rate limiters.
    if let Err(error) = axum::serve(listener, app.into_make_service_with_connect_info::<std::net::SocketAddr>()).await {
        eprintln!("error: {error}");
        std::process::exit(1);
    }
}
`;
