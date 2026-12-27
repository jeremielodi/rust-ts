// AsyncLocalStorage. Scope the request future itself: it may move between
// Tokio workers. Only a snapshot leaves the RefCell, never a borrow across await.
import type { Block, CallExpr, Expr, ImportDecl, Program } from "../ast.js";
import { fail, rustName, type Ctx, type FnSig } from "./context.js";
import { callbackType, checkFieldValue, emitOwned } from "./expr.js";
import { requireBound } from "./generics.js";
import { isCopy, renderType, resolveType, ty, UNIT } from "./types.js";

export function lowerAsyncStores(program: Program, imp: ImportDecl, ctx: Ctx): void {
  const constructors = new Set<string>();
  for (const b of imp.bindings) {
    if (b.name !== "AsyncLocalStorage" || b.typeOnly) fail("import { AsyncLocalStorage } from 'node:async_hooks'", b.pos);
    constructors.add(b.local);
  }
  program.body = program.body.filter(s => {
    if (s.kind !== "LetDecl" || s.init?.kind !== "NewExpr" || !constructors.has(s.init.className)) return true;
    if (s.mutable || s.pattern || s.init.args.length || s.init.typeArgs?.length !== 1)
      fail("declare a module constant with new AsyncLocalStorage<T>()", s.pos);
    const key = "RUST_TS_STORE_" + ctx.asyncStores.size + "_" + rustName(s.name).replace(/^r#/, "").toUpperCase();
    ctx.asyncStores.set(s.name, { key, type: s.init.typeArgs[0]!, exported: s.exported });
    return false;
  });
  lowerStoreCalls(program, ctx);
}

export function lowerStoreCalls(program: Program, ctx: Ctx): void {
  function visit(node: unknown): void {
    if (!node || typeof node !== "object") return;
    const e = node as Expr;
    if (e.kind === "CallExpr" && e.callee.kind === "MemberExpr") {
      const c = e.callee;
      if (c.object.kind === "Identifier" && ctx.asyncStores.has(c.object.name)) {
        if (c.property !== "getStore" && c.property !== "run")
          fail("unsupported AsyncLocalStorage method " + c.property, c.pos, "use run or getStore");
        e.callee = { kind: "Identifier", name: "als:" + c.property + ":" + c.object.name, pos: c.pos };
      }
    }
    if (e.kind === "Identifier" && ctx.asyncStores.has(e.name))
      fail("use " + e.name + " only with run or getStore", e.pos);
    for (const value of Object.values(node)) visit(value);
  }
  visit(program.body);
}

// Express calls next synchronously. Native middleware returns a boolean before
// the downstream future runs, so put the store in the surrounding request scope.
export function lowerStoreNext(body: Block, next: string): void {
  const last = body.body.at(-1);
  const call = last?.kind === "ExprStmt" ? last.expr : last?.kind === "ReturnStmt" ? last.value : undefined;
  if (!last || call?.kind !== "CallExpr" || call.args.length !== 2) return;
  const c = call.callee;
  // Express lowers middleware before the module loader binds local imports.
  // Resolve the receiver of an imported store when its signature is checked.
  const name = c.kind === "Identifier" && c.name.startsWith("als:run:") ? c.name.slice(8)
    : c.kind === "MemberExpr" && c.property === "run" && c.object.kind === "Identifier" ? c.object.name : undefined;
  if (!name) return;
  let target = call.args[1]!;
  if (target.kind === "ArrowExpr" && !target.params.length && !target.async) {
    const b = target.body;
    const stmt = b.kind === "Block" && b.body.length === 1 ? b.body[0] : undefined;
    const expr = b.kind !== "Block" ? b : stmt?.kind === "ExprStmt" ? stmt.expr : stmt?.kind === "ReturnStmt" ? stmt.value : undefined;
    if (expr?.kind !== "CallExpr" || expr.args.length) return;
    target = expr.callee;
  }
  if (target.kind !== "Identifier" || target.name !== next) return;
  const pos = call.pos;
  call.callee = { kind: "Identifier", name: "als:next:" + name, pos };
  call.args.pop();
  body.body.splice(-1, 1, { kind: "ExprStmt", expr: call, pos, comments: last.comments },
    { kind: "ExprStmt", expr: { kind: "CallExpr", callee: target, args: [], pos }, pos, after: last.after });
}

function storage(call: CallExpr, ctx: Ctx) {
  if (call.callee.kind !== "Identifier" || !call.callee.name.startsWith("als:")) return;
  const [, method, name] = call.callee.name.split(":");
  const store = ctx.asyncStores.get(name!);
  if (!store) return fail("unknown async storage " + name, call.pos);
  if (ctx.lookup(name!)) fail("shadowed AsyncLocalStorage binding " + name, call.pos);
  const type = resolveType(store.type, ctx.types);
  if (method === "next") ctx.requestStoreKeys.add(store.key);
  return { method, type, key: store.key };
}

export function asyncStoreSig(e: CallExpr, ctx: Ctx): FnSig | undefined {
  const store = storage(e, ctx);
  if (!store) return;
  if (store.method === "getStore") return { params: [], ret: ty("Option", store.type) };
  const params = [{ name: "store", ty: store.type, mode: "owned" as const }];
  if (store.method === "next") return { params, ret: UNIT };
  const cb = e.args[1];
  if (cb?.kind !== "ArrowExpr" || cb.params.length || e.args.length !== 2)
    fail("expected storage.run(value, () => ...) or storage.run(value, next) at the end of middleware", e.pos);
  return { params, ret: callbackType(cb, [], ctx, true), async: !!cb.async };
}

export function emitAsyncStore(e: CallExpr, ctx: Ctx): string | undefined {
  const store = storage(e, ctx);
  if (!store) return;
  const { key, type, method } = store;
  const sig = asyncStoreSig(e, ctx)!;
  if (sig.async && (!ctx.inAsync || !e.awaited)) fail("await storage.run with an async callback", e.pos);
  if (!sig.async && e.awaited) fail("this storage call is synchronous", e.pos);
  if (method === "getStore") {
    if (e.args.length) fail("getStore takes no arguments", e.pos);
    if (!isCopy(type)) requireBound(type, "Clone", ctx);
    return key + ".try_with(|slot| slot.borrow().clone()).ok().flatten()";
  }
  const value = e.args[0]!;
  checkFieldValue(value, type, "AsyncLocalStorage.run", ctx);
  const input = emitOwned(value, ctx, type);
  if (method === "next") return "{ let value = " + input + "; " + key + ".with(|slot| *slot.borrow_mut() = Some(value)) }";
  const cb = e.args[1]!;
  if (cb.kind !== "ArrowExpr") return fail("expected a storage callback", e.pos);
  const old = ctx.inAsync;
  ctx.inAsync = !!cb.async;
  let body: string;
  try {
    body = cb.body.kind === "Block" ? ctx.emitArmBlock!(cb.body, sig.ret).join("\n") : emitOwned(cb.body, ctx, sig.ret);
  } finally {
    ctx.inAsync = old;
  }
  const slot = "std::cell::RefCell::new(Some(" + input + "))";
  return cb.async ? key + ".scope(" + slot + ", async { " + body + " }).await"
    : key + ".sync_scope(" + slot + ", || { " + body + " })";
}

export function emitStoreStatics(ctx: Ctx): string[] {
  const lines = ["tokio::task_local! {"];
  let work = "work";
  for (const store of ctx.asyncStores.values()) {
    if (store.imported) continue;
    const t = resolveType(store.type, ctx.types);
    const type = renderType(t, ctx.uses);
    lines.push("    " + (store.exported ? "pub(crate) " : "") + "static " + store.key + ": std::cell::RefCell<Option<" + type + ">>;");
    if (ctx.captureTimerStores) {
      requireBound(t, "Clone", ctx);
      const snapshot = store.key + ".try_with(|slot| slot.borrow().clone()).ok().flatten()";
      work = store.key + ".scope(std::cell::RefCell::new(" + snapshot + "), " + work + ")";
    }
  }
  if (lines.length === 1) return [];
  ctx.features.add("rt");
  lines.push("}");
  // Capture synchronously before tokio::spawn, even for callbacks that run
  // after run() has returned. Keep private store types inside their module.
  if (ctx.captureTimerStores) lines.push("", captureFunction("rust_ts_local_stores", work));
  return lines;
}

export function captureFunction(name: string, work: string): string {
  return "pub(crate) fn " + name + "<F: std::future::Future>(work: F) -> impl std::future::Future<Output = F::Output> {\n    " + work + "\n}";
}

export function requestScope(ctx: Ctx): string | undefined {
  let future = "next.run(request)";
  for (const key of ctx.requestStoreKeys) future = key + ".scope(std::cell::RefCell::new(None), " + future + ")";
  if (!ctx.requestStoreKeys.size) return;
  return "axum::middleware::from_fn(|request: axum::extract::Request, next: axum::middleware::Next| async move { " + future + ".await })";
}
