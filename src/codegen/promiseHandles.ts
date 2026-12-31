// The promises of `new Promise((resolve, reject) => { ... })`, once src/promiseExecutors.ts has
// written its function as statements.
//   const promise = PROMISE<string>()  →  let promise = crate::RustTsPromise::<String>::new();
//   const resolve = RESOLVE(promise)   →  let resolve = promise.resolve();
//   resolve("done")                    →  resolve.call(String::from("done"));
//   reject(new Error("no"))            →  reject.call(crate::RustTsError::new("Error", String::from("no")));
//   await promise.settled()            →  promise.settled().await, a Result; promise.value().await without reject
import { PROMISE, REJECT, RESOLVE } from "../promiseExecutors.js";
import type { CallExpr, Expr } from "../ast.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { catches, propagate } from "./errors.js";
import { ATOM, checkFieldValue, emitExpr, emitOwned, inferType, wrap } from "./expr.js";
import { ERROR, UNIT, renderType, resolveType, ty, type Ty } from "./types.js";

const HANDLE = "crate::RustTsPromise", RESOLVER = "crate::RustTsResolve", REJECTER = "crate::RustTsReject";

type Handle = { kind: "new" | "resolve" | "reject" | "wait"; type: Ty } | { kind: "resolved" | "rejected"; type: Ty };

function handle(e: Expr, ctx: Ctx): Handle | undefined {
  if (e.kind !== "CallExpr") return undefined;
  const c = e.callee;
  if (c.kind === "MemberExpr") {
    if (c.property !== "settled" && c.property !== "value") return undefined;
    const t = inferType(c.object, ctx);
    return t.name === HANDLE ? { kind: "wait", type: t.args[0]! } : undefined;
  }
  if (c.kind !== "Identifier") return undefined;
  if (c.name === PROMISE) return { kind: "new", type: resolveType(e.typeArgs![0]!, ctx.types) };
  if (c.name === RESOLVE || c.name === REJECT) return { kind: c.name === RESOLVE ? "resolve" : "reject", type: inferType(e.args[0]!, ctx).args[0]! };
  const t = ctx.lookup(c.name)?.ty;
  if (t?.name === RESOLVER) return { kind: "resolved", type: t.args[0]! };
  return t?.name === REJECTER ? { kind: "rejected", type: t.args[0]! } : undefined;
}

/** `resolve(x)` and `reject(e)`: the variable is read. */
export function settles(e: Expr, ctx: Ctx): boolean {
  const kind = handle(e, ctx)?.kind;
  return kind === "resolved" || kind === "rejected";
}

/** `await promise.settled()`: reject gives its error to the wait. */
export const promiseRejects = (e: Expr, ctx: Ctx): boolean =>
  e.kind === "CallExpr" && e.callee.kind === "MemberExpr" && e.callee.property === "settled" && handle(e, ctx)?.kind === "wait";

export function promiseHandleSig(e: CallExpr, ctx: Ctx): FnSig | undefined {
  const h = handle(e, ctx);
  if (!h) return undefined;
  switch (h.kind) {
    case "new": return { params: [], ret: ty(HANDLE, h.type) };
    case "resolve": return { params: [{ name: "promise", ty: ty(HANDLE, h.type), mode: "ref" }], ret: ty(RESOLVER, h.type) };
    case "reject": return { params: [{ name: "promise", ty: ty(HANDLE, h.type), mode: "ref" }], ret: ty(REJECTER, h.type) };
    case "wait": return { async: true, params: [], ret: h.type };
    case "resolved": return { params: h.type.name === "()" ? [] : [{ name: "value", ty: h.type, mode: "owned" }], ret: UNIT };
    case "rejected": return { params: [{ name: "error", ty: ERROR, mode: "owned" }], ret: UNIT };
  }
}

export function emitPromiseHandle(e: CallExpr, ctx: Ctx): string | undefined {
  const h = handle(e, ctx);
  if (!h) return undefined;
  const [arg] = e.args, name = () => wrap(e.callee, ctx, ATOM);
  switch (h.kind) {
    case "new": return `${HANDLE}::<${renderType(h.type, ctx.uses)}>::new()`;
    case "resolve": case "reject": return `${wrap(arg!, ctx, ATOM)}.${h.kind}()`;
    case "resolved": {
      if (e.args.length > 1) fail("resolve takes one value", e.pos);
      if (h.type.name === "()") {
        if (arg && !(arg.kind === "Identifier" && arg.name === "None")) fail("this promise has no value", arg.pos, "write its type: new Promise<string>((resolve, reject) => { ... })");
        return `${name()}.call(())`;
      }
      if (!arg && h.type.name !== "Option") fail("resolve takes the value of the promise", e.pos);
      const t = arg && inferType(arg, ctx);
      if (t?.name === HANDLE) fail("resolve of a promise is not supported yet", arg!.pos, "resolve(await other)");
      if (arg) checkFieldValue(arg, h.type.name === "Option" && t!.name !== "Option" ? h.type.args[0]! : h.type, "the value of resolve", ctx);
      return `${name()}.call(${arg ? emitOwned(arg, ctx, h.type) : "None"})`;
    }
    case "rejected": {
      if (!arg || e.args.length !== 1) return fail("reject takes one error", e.pos, 'reject(new Error("..."))');
      if (inferType(arg, ctx).name !== ERROR.name) fail("reject takes an Error", arg.pos, 'reject(new Error("..."))');
      return `${name()}.call(${emitOwned(arg, ctx, ERROR)})`;
    }
    case "wait": {
      if (!ctx.inAsync) fail("await requires an async function", e.pos);
      const code = `${emitExpr(e.callee, ctx)}().await`;
      if (!promiseRejects(e, ctx)) return code;
      return catches(e, ctx) ? propagate(code, e, ctx) : `${code}.unwrap_or_else(|error| error.uncaught())`;
    }
  }
}

/** The part of rust_ts/promise.rs for `new Promise(...)`. */
export function promiseHandleRuntime(rust: string): string | undefined {
  if (!/\bRustTsPromise\b/.test(rust)) return undefined;
  const has = (method: string) => new RegExp(`\\.${method}\\(\\)`).test(rust);
  const setter = (name: string, value: string, from: string, about: string) => `/** ${about} */
pub struct ${name}<T>(std::sync::Arc<std::sync::Mutex<RustTsSettled<T>>>);

impl<T> Clone for ${name}<T> {
    fn clone(&self) -> Self {
        ${name}(self.0.clone())
    }
}

impl<T> ${name}<T> {
    pub fn call(&self, ${from}) {
        rust_ts_settle(&self.0, ${value});
    }
}`;
  return [`/** The state of a promise: only the first call of resolve or reject counts. */
struct RustTsSettled<T> {
    done: bool,
    result: Option<Result<T, super::error::RustTsError>>,
    waker: Option<std::task::Waker>,
}

fn rust_ts_settle<T>(state: &std::sync::Mutex<RustTsSettled<T>>, result: Result<T, super::error::RustTsError>) {
    let mut state = state.lock().unwrap_or_else(|error| error.into_inner());
    if state.done {
        return;
    }
    state.done = true;
    state.result = Some(result);
    if let Some(waker) = state.waker.take() {
        waker.wake();
    }
}`, `/** new Promise((resolve, reject) => { ... }) */
pub struct RustTsPromise<T>(std::sync::Arc<std::sync::Mutex<RustTsSettled<T>>>);

#[allow(dead_code)]
impl<T> RustTsPromise<T> {
    pub fn new() -> Self {
        RustTsPromise(std::sync::Arc::new(std::sync::Mutex::new(RustTsSettled { done: false, result: None, waker: None })))
    }
${has("resolve") ? `
    pub fn resolve(&self) -> RustTsResolve<T> {
        RustTsResolve(self.0.clone())
    }
` : ""}${has("reject") ? `
    pub fn reject(&self) -> RustTsReject<T> {
        RustTsReject(self.0.clone())
    }
` : ""}
    /** Waits for the first call of resolve or reject. */
    pub async fn settled(self) -> Result<T, super::error::RustTsError> {
        std::future::poll_fn(|cx| {
            let mut state = self.0.lock().unwrap_or_else(|error| error.into_inner());
            match state.result.take() {
                Some(result) => std::task::Poll::Ready(result),
                None => {
                    state.waker = Some(cx.waker().clone());
                    std::task::Poll::Pending
                }
            }
        })
        .await
    }

    /** The same for a promise that is never rejected. */
    pub async fn value(self) -> T {
        self.settled().await.unwrap_or_else(|error| error.uncaught())
    }
}`, ...(has("resolve") ? [setter("RustTsResolve", "Ok(value)", "value: T", "resolve(value)")] : []),
    ...(has("reject") ? [setter("RustTsReject", "Err(error)", "error: super::error::RustTsError", "reject(error)")] : [])].join("\n\n");
}
