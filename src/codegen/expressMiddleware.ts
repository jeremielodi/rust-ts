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
import { RESPONSE_METHODS, collectNames, declaredNames, isResponseReceiver, sendsReply,
  type ExpressApp, type Route } from "./express.js";
import { at, type ExpressScope } from "./expressModules.js";

const SHAPES = "a function (req, res, next), an arrow written in place, or a factory called with literal arguments: requireRole(\"admin\")";
const AUGMENTATION = "declare global { namespace Express { interface Request { user?: User } } }";
/** Properties of Express's own Request: the augmentation cannot redeclare them yet. */
const BUILTIN = new Set(["params", "body", "query", "headers", "path", "method", "url", "originalUrl", "baseUrl", "ip", "cookies", "app", "res"]);

/** A middleware once lowered: the function the handlers call. */
interface Lowered {
  fn: FnDecl;
  /** Made by a factory (`requireRole("admin")`): the number of its parameters, before req and res. */
  factory?: number;
  req: boolean;
  res: boolean;
}

/** The lowered middleware of each application, by source (function, factory or arrow). */
const lowered = new WeakMap<ExpressApp, Map<object, Lowered>>();
/** The applications whose handlers create an ExpressRequest. */
const requests = new WeakSet<ExpressApp>();

/** Removes the ExpressRequest of an application that never creates one (rustc would warn). */
export function dropUnusedRequest(program: Program, app: ExpressApp): void {
  if (!app.request || requests.has(app)) return;
  program.body.splice(program.body.indexOf(app.request), 1);
  app.request = undefined;
}

/** `interface ExpressRequest` from the augmentation, checked; undefined without one. */
export function requestInterface(program: Program): InterfaceDecl | undefined {
  const all = program.body.filter((s): s is InterfaceDecl => s.kind === "InterfaceDecl" && !!s.expressRequest);
  if (all.length > 1) fail("declare the Request augmentation once", all[1]!.pos);
  const decl = all[0];
  if (!decl) return;
  const other = program.body.find(s => s !== decl && "name" in s && s.name === decl.name);
  if (other) fail(`\`${decl.name}\` is the name of the Express request: rename this declaration`, other.pos);
  for (const f of decl.fields) {
    if (BUILTIN.has(f.name)) fail(`\`${f.name}\` is a property of Express's Request`, f.pos, "choose another field name");
  }
  return decl;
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
  res?: string;
}

/** The handler prologue `let req: ExpressRequest = {};` of each route, for finishLayers. */
const prologues = new WeakMap<Route, Stmt>();

interface Step {
  lowered: Lowered;
  args: Expr[];
  pos: number;
}

/** Resolves and lowers the middleware of a chain; `created` gets the functions made from arrows. */
function lowerSteps(chain: Expr[], owner: ExpressScope, app: ExpressApp, base: string, created: FnDecl[]): Step[] {
  let cache = lowered.get(app);
  if (!cache) lowered.set(app, cache = new Map());
  return chain.map((m, i) => {
    const { source, args } = resolve(m, owner.program, cache!);
    let found = cache!.get(source);
    if (!found) {
      found = lowerMiddleware(source, base + (chain.length > 1 ? `_middleware${i + 1}` : "_middleware"), owner, app);
      cache!.set(source, found);
      if (source.kind === "ArrowExpr") created.push(found.fn);
    }
    const count = found.factory ?? 0;
    if (args.length !== count) fail(`${found.fn.name} expects ${count} argument${count === 1 ? "" : "s"}`, m.pos);
    return { lowered: found, args, pos: m.pos };
  });
}

/** `if (!authenticate(req, res)) { return; }` for each step. Returns whether one is async. */
function callSteps(steps: Step[], req: string | undefined, res: string | undefined, out: Stmt[]): boolean {
  let async = false;
  for (const step of steps) {
    const { fn } = step.lowered;
    const args: Expr[] = [...step.args];
    if (step.lowered.req) args.push({ kind: "Identifier", name: req!, pos: step.pos });
    if (step.lowered.res) args.push({ kind: "Identifier", name: res!, pos: step.pos });
    const call: CallExpr = { kind: "CallExpr", callee: { kind: "Identifier", name: fn.name, pos: step.pos }, args, pos: step.pos,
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
  if (!owner.entry || !holder.entry) {
    if (chain.length) fail("middleware with a router or a handler of another module is not supported yet", chain[0]!.pos,
      "declare the route and its handler in the file of the application");
    if (reads.size) at(holder, () =>
      fail("the fields of the request are only read in the file of the application yet", [...reads][0]!.pos));
    return [];
  }
  const created: FnDecl[] = [];
  const steps = lowerSteps(chain, owner, app, route.fn.name, created);

  // The names of the request and the response in the handler.
  const taken = new Set<string>([...owner.reserved, ...collectNames(body), ...route.fn.params.map(p => p.name)]);
  const fresh = (base: string) => {
    let name = base;
    for (let n = 2; taken.has(name) || taken.has(rustName(name)); n++) name = base + n;
    taken.add(name);
    return name;
  };
  const needsReq = reads.size > 0 || steps.some(s => s.lowered.req);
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
  if (callSteps(steps, req, route.res, prologue)) route.fn.async = true;
  body.body.unshift(...prologue);
  return created;
}

/**
 * `app.use(authenticate)`, `app.use("/api", authenticate, router)` and the `router.use`
 * of a router mounted on `path`: a layer function, declared with the handlers, and the
 * functions made from arrows written in place, before it.
 */
export function lowerUse(path: string, chain: Expr[], pos: number, owner: ExpressScope, app: ExpressApp): FnDecl[] {
  if (!owner.entry) fail("router.use is not supported yet in an imported module", pos, "declare the middleware with app.use in the file of the application");
  const covered = app.routes.find(r => under(r.path, path));
  if (covered) fail("declare the middleware before the routes it applies to", pos,
    `Express only applies it to the routes declared after it; ${covered.path} is declared before`);
  for (const m of chain) {
    const c = m.kind === "CallExpr" ? m.callee : undefined;
    if (c?.kind === "MemberExpr" && c.object.kind === "Identifier" && c.object.name === owner.imports.express ||
        c?.kind === "Identifier" && (c.name === owner.imports.cors || c.name === owner.imports.morgan))
      fail("give express.json(), cors() and morgan() alone to app.use, before the routes", m.pos);
  }
  const reserved = owner.reserved;
  const prefix = path === "/" ? "app" : path.slice(1).replace(/[^A-Za-z0-9]+/g, "_");
  const created: FnDecl[] = [];
  const steps = lowerSteps(chain, owner, app, prefix, created);
  const base = (steps.length === 1 ? steps[0]!.lowered.fn.name : prefix) + "_layer";
  let name = base;
  for (let n = 2; reserved.has(name) || reserved.has(rustName(name)); n++) name = base + n;
  reserved.add(name);
  const layer: Layer = { path };
  const params: Param[] = [];
  if (steps.some(s => s.lowered.req)) {
    requests.add(app);
    layer.req = "req";
    params.push({ name: "req", type: typeRef(app.request!.name, pos), pos });
  }
  if (steps.some(s => s.lowered.res)) {
    layer.res = "res";
    params.push({ name: "res", type: typeRef("express.Response", pos), pos });
  }
  const body: Stmt[] = [];
  const async = callSteps(steps, layer.req, layer.res, body);
  const fn: FnDecl = { kind: "FnDecl", name, params, returnType: undefined, body: { kind: "Block", body, pos }, exported: false, pos,
    ...(async && { async: true }) };
  (app.layers ??= new Map()).set(fn, layer);
  return [...created, fn];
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
function resolve(m: Expr, program: Program, cache: Map<object, Lowered>): { source: FnDecl | ArrowExpr; args: Expr[] } {
  if (m.kind === "ArrowExpr") return { source: m, args: [] };
  const name = m.kind === "Identifier" ? m.name : m.kind === "CallExpr" && m.callee.kind === "Identifier" ? m.callee.name : undefined;
  const fn = name !== undefined ? program.body.find((s): s is FnDecl => s.kind === "FnDecl" && s.name === name) : undefined;
  if (!fn || (m.kind === "CallExpr" && (m.awaited || m.typeArgs)))
    return fail("this Express middleware is not supported yet", m.pos, SHAPES);
  const factory = cache.has(fn) ? cache.get(fn)!.factory !== undefined : isFactory(fn);
  if (m.kind === "Identifier") {
    if (factory) fail(`\`${fn.name}\` makes a middleware: call it`, m.pos, `${fn.name}(...)`);
    return { source: fn, args: [] };
  }
  const args = (m as CallExpr).args;
  if (!factory) fail(`\`${fn.name}\` is not a middleware factory`, m.pos, "a factory returns the middleware: return (req, res, next) => { ... };");
  for (const a of args) {
    const value = a.kind === "UnaryExpr" && a.op === "-" ? a.operand : a;
    if (value.kind !== "Literal") fail("the arguments of a middleware factory are literals yet", a.pos, `${fn.name}("admin")`);
  }
  return { source: fn, args };
}

/** `function requireRole(role: string) { return (req, res, next) => { ... }; }` */
function isFactory(fn: FnDecl): boolean {
  const only = fn.body.body.length === 1 ? fn.body.body[0] : undefined;
  return only?.kind === "ReturnStmt" && only.value?.kind === "ArrowExpr";
}

/** Turns a middleware into a function returning true where it calls next(). */
function lowerMiddleware(source: FnDecl | ArrowExpr, base: string, owner: ExpressScope, app: ExpressApp): Lowered {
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

  // What the middleware can use: the fields of the request, the reply, next().
  const reads = requestReads(body, req, app.request);
  const local = declaredNames(body.body);
  for (const p of [...factory, ...arrow.params]) local.add(p.name);
  forEachExpr(body, e => { if (e.kind === "ArrowExpr") for (const p of e.params) local.add(p.name); });
  const nextCalls = new Set<Expr>();
  forEachExpr(body, e => {
    if (e.kind === "CallExpr" && e.callee.kind === "Identifier" && e.callee.name === next) {
      if (e.args.length) fail("next(error) is not supported yet", e.pos, "send the error reply: return res.status(500).json({ error: ... });");
      nextCalls.add(e.callee);
    }
  });
  let usesReq = false;
  let usesRes = false;
  forEachExpr(body, e => {
    if (res && e.kind === "MemberExpr" && e.object.kind === "Identifier" && e.object.name === res && !RESPONSE_METHODS.has(e.property))
      fail(`res.${e.property} is not supported yet`, e.pos, "supported: res.status(code), res.json(value) and res.send(text)");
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
      fail(`a middleware cannot use \`${e.name}\` yet`, e.pos, "shared variables are only supported in route handlers");
    }
  });
  if (!next && !usesRes) fail("this middleware neither replies nor calls next()", arrow.pos, "add next: (req, res, next) => { ...; next(); }");

  body.body = finish(body.body, next, res, true);
  if (!ends(body.body)) body.body.push(returns(false, body.pos));

  const params: Param[] = [...factory];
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
  return { fn, ...(fromFactory && { factory: factory.length }), req: usesReq, res: usesRes };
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
      for (const b of [s.block, s.handler, s.finalizer]) if (b) b.body = finish(b.body, next, res, false);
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
  if (!/\b(ExpressLocals|express_under)\b/.test(rust)) return "";
  return `

/// The request filled by the layers of app.use, taken by a route handler (empty without them).
pub struct ExpressLocals<T>(pub T);

impl<T: Default + Clone + Send + Sync + 'static, S: Send + Sync> axum::extract::FromRequestParts<S> for ExpressLocals<T> {
    type Rejection = std::convert::Infallible;

    async fn from_request_parts(parts: &mut axum::http::request::Parts, _state: &S) -> Result<Self, Self::Rejection> {
        Ok(Self(parts.extensions.remove::<T>().unwrap_or_default()))
    }
}

/// Express mount paths: \`/api\` covers \`/api\`, \`/api/\` and \`/api/...\`, whatever the case.
pub fn express_under(path: &str, mount: &str) -> bool {
    path.len() >= mount.len()
        && path.as_bytes()[..mount.len()].eq_ignore_ascii_case(mount.as_bytes())
        && matches!(path.as_bytes().get(mount.len()), None | Some(b'/'))
}`;
}
