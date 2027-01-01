// Express route middleware, for express.ts: `app.get("/me", authenticate, requireRole("admin"), handler)`.
// Each middleware becomes a function of (factory arguments..., req, res) returning a
// bool: true where it calls next(), false where it stops (after a reply). The route
// handler calls them in order before its own statements, on a request whose fields
// (`req.user`) come from the Express augmentation:
//
//   declare global { namespace Express { interface Request { user?: User } } }
//
// which becomes the struct ExpressRequest, every field optional.

import type { ArrowExpr, Block, CallExpr, Expr, FnDecl, InterfaceDecl, Param, Program, Stmt, TypeNode } from "../ast.js";
import { fail, forEachExpr, rustName } from "./context.js";
import { RESPONSE_METHODS, collectNames, declaredNames, isResponseReceiver, sendsReply, thrownScope,
  type ExpressApp, type Route } from "./express.js";
import { at, type ExpressScope, type ModuleReader } from "./expressModules.js";
import { callable, findAugmentation } from "./expressImports.js";
import { CompileError } from "../diagnostics.js";
import { incomingParam, lowerRequestReads } from "./expressRequest.js";
import { refuseHelmetChain } from "./expressHelmet.js";
import { lowerRedirect } from "./expressRedirect.js";
import { isRateLimitStep, rateLimitStep } from "./expressRateLimit.js";
import { uploadStep } from "./expressMulter.js";
import { setsHeaders } from "./expressCarry.js";
import { lowerStoreNext } from "./asyncLocal.js";
import { errorHandlerAfter, expandNextErrors } from "./expressErrors.js";
import { isThrownTry } from "./expressThrown.js";

const SHAPES = "a function (req, res, next), an arrow written in place, or a factory called with literal arguments: requireRole(\"admin\")";
const AUGMENTATION = "declare global { namespace Express { interface Request { user?: User } } }";
/** Properties of Express's own Request: the augmentation cannot redeclare them yet. */
const BUILTIN = new Set(["params", "body", "query", "headers", "path", "method", "url", "originalUrl", "baseUrl", "ip", "cookies", "app", "res"]);

/** A middleware once lowered: the function the handlers call. */
interface Lowered {
  fn: FnDecl;
  errorTarget?: number;
  /** Made by a factory (`requireRole("admin")`): the number of its parameters, before req and res. */
  factory?: number;
  req: boolean;
  res: boolean;
  /** It reads the incoming request (`req.path`, `req.get("X-Id")`), its first parameter after the factory's. */
  incoming: boolean;
  /** The file that declares it. */
  scope: ExpressScope;
}

/** The lowered middleware of each application, by source (function, factory or arrow). */
const lowered = new WeakMap<ExpressApp, Map<object, Lowered>>();
/** The applications whose handlers create an ExpressRequest. */
const requests = new WeakSet<ExpressApp>();

/** Removes the ExpressRequest of an application that never creates one (rustc would warn). */
export function dropUnusedRequest(app: ExpressApp): void {
  const source = app.requestSource;
  if (!source || requests.has(app)) return;
  source.program.body.splice(source.program.body.indexOf(source.decl), 1);
  app.request = undefined;
  app.requestSource = undefined;
}

/**
 * `interface ExpressRequest` from the augmentation, in the entry file or in a module that
 * it imports (expressImports.ts), checked.
 */
export function requestInterface(app: ExpressApp, program: Program, path: string, reader: ModuleReader | undefined): void {
  const source = findAugmentation(program, path, reader);
  if (!source) return;
  const { decl } = source;
  const check = () => {
    const other = source.program.body.find(s => s !== decl && "name" in s && s.name === decl.name);
    if (other) fail(`\`${decl.name}\` is the name of the Express request: rename this declaration`, other.pos);
    for (const f of decl.fields) {
      if (BUILTIN.has(f.name)) fail(`\`${f.name}\` is a property of Express's Request`, f.pos, "choose another field name");
    }
  };
  try {
    check();
  } catch (error) {
    if (error instanceof CompileError && !source.entry) error.location ??= { file: source.path, source: reader!.read(source.path).source };
    throw error;
  }
  app.request = decl;
  app.requestSource = source;
}

/** A program without imports: the augmentation has no application. */
export function requireApplication(program: Program): void {
  const augmentation = program.body.find(s => s.kind === "InterfaceDecl" && s.expressRequest);
  if (augmentation) fail("the Request augmentation needs an Express application", augmentation.pos, 'import express from "express";');
}

/** `req.user`, `req.user!.id`: the identifiers `req` that read a field of the augmentation. */
export function requestReads(node: Block | Stmt[], req: string | undefined, request: InterfaceDecl | undefined): Set<Expr> {
  const out = new Set<Expr>();
  if (!req || !request) return out;
  const fields = new Set(request.fields.map(f => f.name));
  forEachExpr(node, e => {
    if (e.kind === "MemberExpr" && e.object.kind === "Identifier" && e.object.name === req && fields.has(e.property)) out.add(e.object);
  });
  return out;
}

/**
 * `app.use("/api", authenticate)`, `router.use(authenticate)`: an Axum layer that runs
 * the middleware for every request under its path, unknown paths included, as Express.
 */
export interface Layer {
  /** The mount path: "/" for every request. */
  path: string;
  /** The request and the response of the layer function, when its middleware use them. */
  req?: string;
  /** The incoming request, when its middleware read it (`req.path`, `req.get(...)`). */
  incoming?: string;
  res?: string;
  /** Its middleware set headers before next(): the reply keeps them (expressCarry.ts). */
  carry?: boolean;
}

/** The handler prologue `let req: ExpressRequest = {};` of each route, for finishLayers. */
const prologues = new WeakMap<Route, Stmt>();

interface Step {
  lowered: Lowered;
  /** Its name in the file of the handler or of the layer that calls it. */
  callee: string;
  args: Expr[];
  pos: number;
}

/** Resolves and lowers the middleware of a chain; `created` gets the functions made from arrows. */
function lowerSteps(chain: Expr[], owner: ExpressScope, holder: ExpressScope, app: ExpressApp, base: string, created: FnDecl[]): Step[] {
  let cache = lowered.get(app);
  if (!cache) lowered.set(app, cache = new Map());
  return chain.map((m, i) => {
    refuseHelmetChain(m, owner.imports);
    // apiLimiter, rateLimit({ ... }): a step of the runtime (expressRateLimit.ts).
    const limiter = rateLimitStep(m, owner, holder, app);
    if (limiter) return { lowered: { fn: limiter.fn, req: false, res: true, incoming: true, scope: owner }, args: [], pos: m.pos, callee: limiter.callee };
    // upload.single("avatar"): the step fills the files of the handler (expressMulter.ts).
    const upload = uploadStep(m, app);
    if (upload) return { lowered: { fn: upload.fn, req: false, res: true, incoming: false, scope: owner }, args: upload.args, pos: m.pos, callee: upload.callee };
    const { source, args, scope, local } = resolve(m, owner, cache!);
    let found = cache!.get(source);
    if (found?.errorTarget !== undefined && found.errorTarget !== errorHandlerAfter(app, app.registration ?? m.pos))
      fail("this middleware would forward errors to different handlers", m.pos,
        "register the error handlers after all routes using this middleware");
    if (!found) {
      found = at(scope, () => lowerMiddleware(source, base + (chain.length > 1 ? `_middleware${i + 1}` : "_middleware"), scope, app, app.registration ?? m.pos));
      cache!.set(source, found);
      if (source.kind === "ArrowExpr") created.push(found.fn);
    }
    // import { authenticate } from "./auth": the import goes if the routes were its only use.
    if (local) (owner.middlewareImports ??= new Set()).add(local);
    const count = found.factory ?? 0;
    if (args.length !== count) fail(`${found.fn.name} expects ${count} argument${count === 1 ? "" : "s"}`, m.pos);
    return { lowered: found, args, pos: m.pos, callee: callable(found.fn, found.scope, holder) };
  });
}

/** An imported module uses ExpressRequest: the augmentation cannot be in the entry file, which they cannot import. */
function requestInModule(app: ExpressApp, scope: ExpressScope, pos: number): void {
  if (scope.entry || !app.requestSource?.entry) return;
  at(scope, () => fail("imported modules use the request: declare the Request augmentation in a module", pos,
    'move declare global { ... } into a module such as types.ts, imported with import "./types";'));
}

/** `if (!authenticate(req, res)) { return; }` for each step. Returns whether one is async. */
function callSteps(steps: Step[], incoming: string | undefined, req: string | undefined, res: string | undefined, out: Stmt[]): boolean {
  let async = false;
  for (const step of steps) {
    const { fn } = step.lowered;
    const args: Expr[] = [...step.args];
    if (step.lowered.incoming) args.push({ kind: "Identifier", name: incoming!, pos: step.pos });
    if (step.lowered.req) args.push({ kind: "Identifier", name: req!, pos: step.pos });
    if (step.lowered.res) args.push({ kind: "Identifier", name: res!, pos: step.pos });
    const call: CallExpr = { kind: "CallExpr", callee: { kind: "Identifier", name: step.callee, pos: step.pos }, args, pos: step.pos,
      ...(fn.async && { awaited: true }) };
    out.push({ kind: "IfStmt", test: { kind: "UnaryExpr", op: "!", operand: call, pos: step.pos },
      then: { kind: "Block", body: [{ kind: "ReturnStmt", value: undefined, pos: step.pos }], pos: step.pos }, else: undefined, pos: step.pos });
    if (fn.async) async = true;
  }
  return async;
}

/**
 * Lowers the middleware of a route and calls them at the start of its handler:
 * `if (!authenticate(req, res)) { return; }`. Returns the functions made from arrows
 * written in place, to declare before the handler.
 */
export function lowerChain(chain: Expr[], route: Route, reqName: string | undefined, owner: ExpressScope, holder: ExpressScope,
  app: ExpressApp): FnDecl[] {
  const request = app.request;
  const body = route.fn.body;
  const reads = requestReads(body, reqName, request);
  if (!chain.length && !reads.size) return [];
  const created: FnDecl[] = [];
  const steps = lowerSteps(chain, owner, holder, app, route.fn.name, created);

  // The names of the request and the response in the handler.
  const taken = new Set<string>([...owner.reserved, ...collectNames(body), ...route.fn.params.map(p => p.name)]);
  const fresh = (base: string) => {
    let name = base;
    for (let n = 2; taken.has(name) || taken.has(rustName(name)); n++) name = base + n;
    taken.add(name);
    return name;
  };
  const needsReq = reads.size > 0 || steps.some(s => s.lowered.req);
  if (needsReq) requestInModule(app, holder, reads.size ? [...reads][0]!.pos : chain[0]!.pos);
  const req = needsReq ? reqName && !route.params.includes(reqName) ? reqName : fresh("req") : undefined;
  if (steps.some(s => s.lowered.res) && !route.res) {
    route.res = fresh("res");
    route.fn.params.push({ name: route.res, type: typeRef("express.Response", route.fn.pos), pos: route.fn.pos });
  }
  const pos = route.fn.pos;
  const prologue: Stmt[] = [];
  if (req) {
    requests.add(app);
    const decl: Stmt = { kind: "LetDecl", name: req, type: typeRef(request!.name, pos), mutable: true, pos,
      init: { kind: "ObjectExpr", fields: [], pos } };
    prologues.set(route, decl);
    prologue.push(decl);
  }
  if (steps.some(s => s.lowered.incoming) && !route.incoming) {
    route.incoming = fresh("incoming");
    route.fn.params.push(incomingParam(route.incoming, pos));
  }
  if (callSteps(steps, route.incoming, req, route.res, prologue)) route.fn.async = true;
  body.body.unshift(...prologue);
  return created;
}

/**
 * `app.use(authenticate)`, `app.use("/api", authenticate, router)` and the `router.use`
 * of a router mounted on `path`: a layer function, declared with the handlers, and the
 * functions made from arrows written in place, before it.
 */
export function lowerUse(path: string, chain: Expr[], pos: number, owner: ExpressScope, app: ExpressApp, entry: ExpressScope): FnDecl[] {
  const covered = app.routes.find(r => under(r.path, path));
  if (covered) fail("declare the middleware before the routes it applies to", pos,
    `Express only applies it to the routes declared after it; ${covered.path} is declared before`);
  for (const m of chain) {
    const c = m.kind === "CallExpr" ? m.callee : undefined;
    if (c?.kind === "MemberExpr" && c.object.kind === "Identifier" && c.object.name === owner.imports.express ||
        c?.kind === "Identifier" && (c.name === owner.imports.cors || c.name === owner.imports.morgan))
      fail("give express.json(), cors() and morgan() alone to app.use, before the routes", m.pos);
  }
  const reserved = entry.reserved;
  const prefix = path === "/" ? "app" : path.slice(1).replace(/[^A-Za-z0-9]+/g, "_");
  const created: FnDecl[] = [];
  const steps = lowerSteps(chain, owner, entry, app, prefix, created);
  // An arrow written in the router.use of a module stays there: the layer imports it.
  if (!owner.entry) owner.handlers.push(...created.map(fn => ({ fn, before: owner.program.body[0]! })));
  const base = (steps.length === 1 ? steps[0]!.lowered.fn.name : prefix) + "_layer";
  let name = base;
  for (let n = 2; reserved.has(name) || reserved.has(rustName(name)); n++) name = base + n;
  reserved.add(name);
  const layer: Layer = { path };
  const params: Param[] = [];
  if (steps.some(s => s.lowered.incoming)) {
    layer.incoming = "incoming";
    params.push(incomingParam("incoming", pos));
  }
  if (steps.some(s => s.lowered.req)) {
    requests.add(app);
    app.request!.requestDefault = true;
    layer.req = "req";
    params.push({ name: "req", type: typeRef(app.request!.name, pos), pos });
  }
  if (steps.some(s => s.lowered.res)) {
    layer.res = "res";
    params.push({ name: "res", type: typeRef("express.Response", pos), pos });
  }
  if (steps.some(s => s.lowered.res && (isRateLimitStep(s.lowered.fn) || setsHeaders(s.lowered.fn)))) layer.carry = true;
  const body: Stmt[] = [];
  const async = callSteps(steps, layer.incoming, layer.req, layer.res, body);
  const fn: FnDecl = { kind: "FnDecl", name, params, returnType: undefined, body: { kind: "Block", body, pos }, exported: false, pos,
    ...(async && { async: true }) };
  (app.layers ??= new Map()).set(fn, layer);
  return [...(owner.entry ? created : []), fn];
}

/**
 * Once the routes are lowered: with layers that set the fields of the request, each
 * handler takes its request from them (`ExpressLocals(req): ExpressLocals<ExpressRequest>`).
 */
export function finishLayers(app: ExpressApp): void {
  if (![...app.layers?.values() ?? []].some(l => l.req)) return;
  for (const route of app.routes) {
    const decl = prologues.get(route);
    if (!decl || decl.kind !== "LetDecl") continue;
    const body = route.fn.body.body;
    body.splice(body.indexOf(decl), 1);
    route.fn.params.push({ name: decl.name, type: decl.type, pos: decl.pos });
    route.locals = decl.name;
  }
}

/** Express mount paths: `/api` covers `/api` and `/api/...`, whatever the case. */
function under(path: string, mount: string): boolean {
  if (mount === "/") return true;
  const p = path.toLowerCase();
  const m = mount.toLowerCase();
  return p === m || p.startsWith(m + "/");
}

/** The source of a middleware argument, and the arguments of its factory. */
function resolve(m: Expr, owner: ExpressScope, cache: Map<object, Lowered>):
  { source: FnDecl | ArrowExpr; args: Expr[]; scope: ExpressScope; local?: string } {
  if (m.kind === "ArrowExpr") return { source: m, args: [], scope: owner };
  const name = m.kind === "Identifier" ? m.name : m.kind === "CallExpr" && m.callee.kind === "Identifier" ? m.callee.name : undefined;
  let scope = owner;
  let fn = name !== undefined ? owner.program.body.find((s): s is FnDecl => s.kind === "FnDecl" && s.name === name) : undefined;
  // import { authenticate } from "./middleware/auth": an exported function of a module.
  const origin = !fn && name !== undefined ? owner.origin?.(name) : undefined;
  if (origin) {
    scope = origin.scope;
    fn = scope.program.body.find((s): s is FnDecl => s.kind === "FnDecl" && s.exported && s.name === origin.name);
  }
  if (!fn || (m.kind === "CallExpr" && (m.awaited || m.typeArgs)))
    return fail("this Express middleware is not supported yet", m.pos, SHAPES);
  const local = origin ? name : undefined;
  if (local && scope.entry) fail("this Express middleware is not supported yet", m.pos, SHAPES);
  const factory = cache.has(fn) ? cache.get(fn)!.factory !== undefined : isFactory(fn);
  if (m.kind === "Identifier") {
    if (factory) fail(`\`${name}\` makes a middleware: call it`, m.pos, `${name}(...)`);
    return { source: fn, args: [], scope, local };
  }
  const args = (m as CallExpr).args;
  if (!factory) fail(`\`${name}\` is not a middleware factory`, m.pos, "a factory returns the middleware: return (req, res, next) => { ... };");
  for (const a of args) {
    const value = a.kind === "UnaryExpr" && a.op === "-" ? a.operand : a;
    if (value.kind !== "Literal") fail("the arguments of a middleware factory are literals yet", a.pos, `${fn.name}("admin")`);
  }
  return { source: fn, args, scope, local };
}

/** `function requireRole(role: string) { return (req, res, next) => { ... }; }` */
function isFactory(fn: FnDecl): boolean {
  const only = fn.body.body.length === 1 ? fn.body.body[0] : undefined;
  return only?.kind === "ReturnStmt" && only.value?.kind === "ArrowExpr";
}

/** Turns a middleware into a function returning true where it calls next(). */
function lowerMiddleware(source: FnDecl | ArrowExpr, base: string, owner: ExpressScope, app: ExpressApp, registration: number): Lowered {
  let factory: Param[] = [];
  let arrow: { params: Param[]; body: Expr | Block; async?: boolean; pos: number } = source;
  const fromFactory = source.kind === "FnDecl" && isFactory(source);
  if (fromFactory) {
    if (source.async) fail("a middleware factory returns its middleware: remove async", source.pos);
    factory = source.params;
    for (const p of factory) {
      if (p.optional || p.defaultValue) fail("the parameters of a middleware factory have no default value yet", p.pos);
      if (!p.type) fail(`annotate the type of \`${p.name}\``, p.pos);
    }
    arrow = ((source as FnDecl).body.body[0] as { value: ArrowExpr }).value;
  }
  if (source.kind === "FnDecl" && source.typeParams?.length) fail("a middleware has no type parameters", source.pos);
  if (arrow.params.length > 3) fail("a middleware takes (req, res, next)", arrow.params[3]!.pos);
  const expected = ["Request", "Response", "NextFunction"];
  arrow.params.forEach((p, i) => {
    if (p.optional || p.defaultValue) fail("middleware parameters have no default value", p.pos);
    if (p.type && (p.type.kind !== "TypeRef" || p.type.name !== "express:" + expected[i]))
      fail(`expected ${p.name}: ${expected[i]}`, p.type.pos, 'import { type Request, type Response, type NextFunction } from "express";');
    if (factory.some(f => f.name === p.name)) fail(`\`${p.name}\` is also a parameter of the factory`, p.pos);
  });
  const [reqParam, resParam, nextParam] = arrow.params;
  const req = reqParam?.name;
  const res = resParam?.name;
  const next = nextParam?.name;
  const body: Block = arrow.body.kind === "Block" ? arrow.body
    : { kind: "Block", body: [{ kind: "ExprStmt", expr: arrow.body, pos: arrow.body.pos }], pos: arrow.pos };
  if (next) lowerStoreNext(body, next);
  const written = collectNames(body);
  const forwards = expandNextErrors(body, arrow.params, app, registration, thrownScope(owner, app, true)) || isThrownTry(body.body[0]);

  // req.path, req.get("Authorization"): reads of the incoming request.
  const names = new Set([...collectNames(body), ...factory.map(p => p.name), ...arrow.params.map(p => p.name)]);
  let incoming: string | undefined;
  const request = (): string => {
    if (incoming) return incoming;
    incoming = "incoming";
    for (let n = 2; names.has(incoming) || names.has(rustName(incoming)); n++) incoming = "incoming" + n;
    return incoming;
  };
  lowerRequestReads(body, req, request, app.middleware);
  lowerRedirect(body, res, request);

  // What the middleware can use: the fields of the request, the reply, next().
  const reads = requestReads(body, req, app.request);
  const local = declaredNames(body.body);
  for (const p of [...factory, ...arrow.params]) local.add(p.name);
  forEachExpr(body, e => { if (e.kind === "ArrowExpr") for (const p of e.params) local.add(p.name); });
  const nextCalls = new Set<Expr>();
  forEachExpr(body, e => {
    if (e.kind === "CallExpr" && e.callee.kind === "Identifier" && e.callee.name === next) {
      if (e.args.length) fail("use next(error) as a statement or return next(error)", e.pos);
      nextCalls.add(e.callee);
    }
  });
  let usesReq = false;
  let usesRes = false;
  forEachExpr(body, e => {
    if (res && e.kind === "MemberExpr" && e.object.kind === "Identifier" && e.object.name === res && !RESPONSE_METHODS.has(e.property))
      fail(`res.${e.property} is not supported yet`, e.pos, "supported: res.status(code), res.json(value), res.send(text), res.set(name, value), res.setHeader(name, value) and res.end(body)");
    if (e.kind !== "Identifier") return;
    if (e.name === req) {
      if (!reads.has(e)) fail(app.request ? "a middleware only reads and sets the fields of the Request augmentation yet"
        : "declare the fields that middleware sets on the request", e.pos, app.request ? `fields: ${app.request.fields.map(f => f.name).join(", ")}` : AUGMENTATION);
      usesReq = true;
    } else if (e.name === res) {
      if (!isResponseReceiver(e, body)) fail("the response can only be used to send a reply", e.pos, "res.status(code), res.json(value), res.send(text)");
      usesRes = true;
    } else if (e.name === next) {
      if (!nextCalls.has(e)) fail("call next() to run the rest of the route", e.pos, "next(); or return next();");
    } else if (!local.has(e.name) && (owner.top.has(e.name) || owner.nested.has(e.name))) {
      if (!written.has(e.name)) fail(`the error handler gets the errors of a middleware: it cannot use \`${e.name}\` yet`, e.pos,
        "shared variables are only supported in route handlers");
      fail(`a middleware cannot use \`${e.name}\` yet`, e.pos, "shared variables are only supported in route handlers");
    }
  });
  if (usesReq) requestInModule(app, owner, reqParam!.pos);
  if (!next && !usesRes) fail("this middleware neither replies nor calls next()", arrow.pos, "add next: (req, res, next) => { ...; next(); }");

  body.body = finish(body.body, next, res, true);
  if (!ends(body.body)) body.body.push(returns(false, body.pos));

  const params: Param[] = [...factory];
  if (incoming) params.push(incomingParam(incoming, arrow.pos));
  if (usesReq) params.push({ name: req!, type: typeRef(app.request!.name, reqParam!.pos), pos: reqParam!.pos });
  if (usesRes) params.push({ name: res!, type: typeRef("express.Response", resParam!.pos), pos: resParam!.pos });
  const isAsync = !!arrow.async;
  let fn: FnDecl;
  if (source.kind === "FnDecl") {
    // The function (or the factory) becomes the middleware, where it is declared.
    fn = Object.assign(source, { params, body, returnType: typeRef("boolean", source.pos), async: isAsync || undefined });
    if (!fn.async) delete fn.async;
  } else {
    let name = base;
    for (let n = 2; owner.reserved.has(name); n++) name = base + n;
    owner.reserved.add(name);
    fn = { kind: "FnDecl", name, params, body, returnType: typeRef("boolean", source.pos), exported: false, pos: source.pos,
      ...(isAsync && { async: true }), comments: source.comments };
    source.comments = undefined;
  }
  return { fn, ...(fromFactory && { factory: factory.length }), req: usesReq, res: usesRes, incoming: !!incoming, scope: owner,
    ...(forwards && { errorTarget: errorHandlerAfter(app, registration) }) };
}

/**
 * `return next();` and a final `next();` → `return true;`; `return;` → `return false;`;
 * `return res.json(...);` → `res.json(...); return false;`. `tail`: nothing runs after `stmts`.
 */
function finish(stmts: Stmt[], next: string | undefined, res: string | undefined, tail: boolean): Stmt[] {
  const out: Stmt[] = [];
  for (let i = 0; i < stmts.length; i++) {
    const s = stmts[i]!;
    const last = tail && i === stmts.length - 1;
    if (!isNext(s, next)) {
      out.push(...rewrite(s, next, res, last));
      continue;
    }
    // next(); return; → return true;
    const following = stmts[i + 1];
    const merged = following?.kind === "ReturnStmt" && !following.value ? following : undefined;
    if (!merged && !last) fail("call next() at the end of the middleware", s.pos, "return next();");
    out.push({ ...returns(true, s.pos), comments: s.comments, after: merged?.after ?? s.after });
    if (merged) i++;
  }
  return out;
}

function rewrite(s: Stmt, next: string | undefined, res: string | undefined, tail: boolean): Stmt[] {
  const one = (st: Stmt, inTail: boolean): Stmt => {
    const out = finish([st], next, res, inTail);
    return out.length === 1 ? out[0]! : { kind: "Block", body: out, pos: st.pos };
  };
  switch (s.kind) {
    case "ReturnStmt": {
      if (!s.value) return [{ ...returns(false, s.pos), comments: s.comments, after: s.after }];
      if (s.value.kind === "CallExpr" && s.value.callee.kind === "Identifier" && s.value.callee.name === next)
        return [{ ...returns(true, s.pos), comments: s.comments, after: s.after }];
      if (!res || !sendsReply(s.value, res))
        fail("a middleware returns no value", s.value.pos, "send a reply with res.json(...), then return; or call next()");
      return [{ kind: "ExprStmt", expr: s.value, pos: s.pos, comments: s.comments }, { ...returns(false, s.pos), after: s.after }];
    }
    case "Block": s.body = finish(s.body, next, res, tail); return [s];
    case "IfStmt": s.then = one(s.then, tail); if (s.else) s.else = one(s.else, tail); return [s];
    case "LoopStmt": case "ForOfStmt": s.body = one(s.body, false); return [s];
    case "SwitchStmt": for (const c of s.cases) c.body = finish(c.body, next, res, false); return [s];
    case "TryStmt":
      for (const b of [s.block, s.handler, s.finalizer]) if (b) b.body = finish(b.body, next, res, tail && isThrownTry(s));
      return [s];
    default: return [s];
  }
}

function isNext(s: Stmt, next: string | undefined): boolean {
  return !!next && s.kind === "ExprStmt" && s.expr.kind === "CallExpr" && s.expr.callee.kind === "Identifier" && s.expr.callee.name === next;
}

/** The statements always return (or throw): nothing to add after them. */
function ends(stmts: Stmt[]): boolean {
  const last = stmts.at(-1);
  if (!last) return false;
  if (last.kind === "ReturnStmt" || last.kind === "ThrowStmt") return true;
  if (last.kind === "Block") return ends(last.body);
  if (last.kind === "TryStmt" && last.handler) return ends(last.block.body) && ends(last.handler.body);
  if (last.kind === "IfStmt") return !!last.else && ends([last.then]) && ends([last.else]);
  return false;
}

function returns(value: boolean, pos: number): Stmt {
  return { kind: "ReturnStmt", value: { kind: "Literal", litKind: "boolean", value, raw: String(value), pos }, pos };
}

function typeRef(name: string, pos: number): TypeNode {
  return { kind: "TypeRef", name, args: [], pos };
}

/** Runtime of the layers (rust_ts/express.rs), for the programs that use them. */
export function layersRuntime(rust: string): string {
  const locals = /\bExpressLocals\b/.test(rust) ? `

/// The request filled by the layers of app.use, taken by a route handler (empty without them).
pub struct ExpressLocals<T>(pub T);

impl<T: Default + Clone + Send + Sync + 'static, S: Send + Sync> axum::extract::FromRequestParts<S> for ExpressLocals<T> {
    type Rejection = std::convert::Infallible;

    async fn from_request_parts(parts: &mut axum::http::request::Parts, _state: &S) -> Result<Self, Self::Rejection> {
        Ok(Self(parts.extensions.remove::<T>().unwrap_or_default()))
    }
}` : "";
  // A layer of app.use("/api", limiter) checks its path without filling the request.
  const under = /\bexpress_under\b/.test(rust) ? `

/// Express mount paths: \`/api\` covers \`/api\`, \`/api/\` and \`/api/...\`, whatever the case.
pub fn express_under(path: &str, mount: &str) -> bool {
    path.len() >= mount.len()
        && path.as_bytes()[..mount.len()].eq_ignore_ascii_case(mount.as_bytes())
        && matches!(path.as_bytes().get(mount.len()), None | Some(b'/'))
}` : "";
  return locals + under;
}

/**
 * After the routes: the middleware that no route uses (`export function requireAdmin(req,
 * res, next)` of a module), recognized by their `next: NextFunction`. Only Express can call
 * a middleware: they go, as unused handlers do.
 */
export function dropUnused(app: ExpressApp, scopes: Iterable<ExpressScope>): void {
  const cache = lowered.get(app);
  const takesNext = (params: Param[]) => params[2]?.type?.kind === "TypeRef" && params[2].type.name === "express:NextFunction";
  for (const scope of scopes) {
    const body = scope.program.body;
    for (let i = body.length - 1; i >= 0; i--) {
      const s = body[i]!;
      if (s.kind !== "FnDecl" || cache?.has(s)) continue;
      const arrow = isFactory(s) ? (s.body.body[0] as { value: ArrowExpr }).value : undefined;
      if (takesNext(arrow ? arrow.params : s.params)) body.splice(i, 1);
    }
  }
}
