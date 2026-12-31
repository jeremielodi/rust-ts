// P8-9n: the errors of the calls of a Promise.all reach a try/catch, or the caller.
//
//   try { const [a, b] = await Promise.all([f(1), g()]); } catch (e) { ... }
//     →  let (a, b) = match crate::rust_ts_try_join2(f(1), async { Ok(g().await) }).await {
//            Ok(value) => value,
//            Err(error) => break 'try_1 error,
//        };
//   await Promise.all(items.map(async (item) => { ... }))
//     →  crate::rust_ts_try_join_all(items.iter().map(|item| async move { ... Ok(v) }).collect::<Vec<_>>()).await?
//
// Every call runs to its end, as in Node.js, and the first error that happened is given to the
// catch. The difference with Node.js: the catch starts once the other calls are done, because
// they borrow the variables of the function (Node.js starts it at once, and they go on behind it).
//
// Where no try can receive the errors, promises.ts writes the joins without a Result.
import type { ArrowExpr, CallExpr, Expr } from "../ast.js";
import { givenTo } from "./callbackParams.js";
import { fail, type Ctx } from "./context.js";
import { catches, leaves, propagate } from "./errors.js";
import { futureErrors } from "./joinedCalls.js";

/** The arrow of `Promise.all(items.map(async ...))` returns its errors to the join. */
export const joinedFails = (arrow: ArrowExpr, ctx: Ctx): boolean => {
  const sig = arrow.async ? givenTo(arrow) : undefined;
  return !!sig && ctx.errors.results.has(sig);
};

/** `f(x).await` is the code of the call, which waits for nothing else: `f(x)` is its future, outside an async block. */
export function isWholeCall(value: Expr, code: string, end = ".await"): boolean {
  if (value.kind !== "CallExpr" || !value.awaited || !code.endsWith(end) || code.includes("\n")) return false;
  return !/\.await|\?|^(?:match|if|loop)\b/.test(code.slice(0, -end.length));
}

/** `f(x).await?` as the whole result of a future: `f(x)` is this future. */
const whole = (value: Expr, code: string): string | undefined =>
  isWholeCall(value, code, ".await?") ? code.slice(0, -".await?".length) : undefined;

/** The future of an arrow whose body is one expression: `x => f(x)` gives `f(x)`. */
export const failingFuture = (value: Expr, code: string): string => whole(value, code) ?? `async move { ${okOf(code)} }`;

const okOf = (code: string): string => `Ok(${code})`;
const indent = (code: string): string => code.split("\n").map(l => l && "    " + l).join("\n");

/**
 * `f(check(n))`, where the error of check goes to the try: the arguments are evaluated before
 * the calls start, outside the futures, since the error leaves the function (undefined: no such argument).
 */
function throwingArgument(call: CallExpr, code: string, ctx: Ctx, end: string): string | undefined {
  const parts = [...call.args, ...(call.callee.kind === "MemberExpr" ? [call.callee.object] : [])];
  const thrown = parts.find(part => leaves(part, ctx));
  if (!thrown) return undefined;
  if (!code.endsWith(end) || /^(?:match|if|loop|\{)/.test(code)) fail("this argument of a call in Promise.all cannot throw towards a try or the caller yet", thrown.pos,
    "compute it before: const x = check(n); await Promise.all([f(x), g()]);");
  return code.slice(0, -end.length);
}

/** `Promise.all([f(), g()])`. `future`: the future of a call that cannot fail (promises.ts). */
export function emitJoin(calls: CallExpr[], emit: (call: CallExpr) => string, future: (code: string) => string, ctx: Ctx): string {
  const parts = calls.map(call => ({ call, ...(catches(call, ctx) ? futureErrors(call, () => emit(call)) : { code: emit(call), fails: false }) }));
  const failing = parts.find(part => part.fails)?.call;
  const futures = parts.map(({ call, code, fails }) => {
    const started = throwingArgument(call, code, ctx, fails ? ".await?" : ".await");
    if (!failing) return started ?? future(code);
    if (started) return fails ? started : `crate::rust_ts_try_ok(${started})`;
    return (fails ? whole(call, code) : undefined) ?? (code.includes("\n") ? `async {\n${indent(okOf(code))}\n}` : `async { ${okOf(code)} }`);
  });
  if (!failing) return `crate::rust_ts_join${calls.length}(${futures.join(", ")}).await`;
  return propagate(`crate::rust_ts_try_join${calls.length}(${futures.join(", ")}).await`, failing, ctx);
}

/** Rust support code: the joins of calls that return a Result. */
export function promiseErrorRuntime(rust: string): string[] {
  const parts: string[] = [];
  if (/\brust_ts_try_join_all\b/.test(rust)) parts.push(`/**
 * Promise.all of an array whose calls can fail: all of them run to their end, then the
 * first error that happened is returned.
 */
pub async fn rust_ts_try_join_all<T, F>(futures: Vec<F>) -> Result<Vec<T>, crate::RustTsError>
where
    F: std::future::Future<Output = Result<T, crate::RustTsError>>,
{
    let mut pending: Vec<Option<std::pin::Pin<Box<F>>>> = futures.into_iter().map(|f| Some(Box::pin(f))).collect();
    let mut results: Vec<Option<T>> = pending.iter().map(|_| None).collect();
    let mut error = None;
    std::future::poll_fn(|cx| {
        let mut done = true;
        for (slot, result) in pending.iter_mut().zip(results.iter_mut()) {
            if let Some(future) = slot {
                match future.as_mut().poll(cx) {
                    std::task::Poll::Ready(value) => {
                        *slot = None;
                        match value {
                            Ok(value) => *result = Some(value),
                            Err(e) => error = error.take().or(Some(e)),
                        }
                    }
                    std::task::Poll::Pending => done = false,
                }
            }
        }
        if done { std::task::Poll::Ready(()) } else { std::task::Poll::Pending }
    })
    .await;
    match error {
        Some(error) => Err(error),
        None => Ok(results.into_iter().map(|result| result.expect("every future is done")).collect()),
    }
}`);
  if (/\brust_ts_try_ok\b/.test(rust)) parts.push(`/** A call that cannot fail, beside others that can. */
pub async fn rust_ts_try_ok<F: std::future::Future>(future: F) -> Result<F::Output, crate::RustTsError> {
    Ok(future.await)
}`);
  const arities = [...new Set([...rust.matchAll(/\brust_ts_try_join(\d+)\b/g)].map(m => Number(m[1])))].sort((a, b) => a - b);
  return [...parts, ...arities.map(joinResults)];
}

/** Promise.all of n calls that can fail. A slot holds Some(None) once its call has failed. */
function joinResults(n: number): string {
  const i = [...Array(n).keys()];
  const tuple = (xs: string[]) => n === 1 ? `(${xs[0]},)` : `(${xs.join(", ")})`;
  return `/** Promise.all of ${n} call${n === 1 ? "" : "s"} that can fail: all run to their end, then the first error that happened is returned. */
pub async fn rust_ts_try_join${n}<${i.map(k => `T${k}, F${k}`).join(", ")}>(${i.map(k => `f${k}: F${k}`).join(", ")}) -> Result<${tuple(i.map(k => `T${k}`))}, crate::RustTsError>
where
${i.map(k => `    F${k}: std::future::Future<Output = Result<T${k}, crate::RustTsError>>,`).join("\n")}
{
    let mut error = None;
${i.map(k => `    let mut f${k} = std::pin::pin!(f${k});\n    let mut r${k} = None;`).join("\n")}
    std::future::poll_fn(|cx| {
${i.map(k => `        if r${k}.is_none() {
            if let std::task::Poll::Ready(value) = f${k}.as_mut().poll(cx) {
                r${k} = Some(value.map_err(|e| error = error.take().or(Some(e))).ok());
            }
        }`).join("\n")}
        if ${i.map(k => `r${k}.is_some()`).join(" && ")} { std::task::Poll::Ready(()) } else { std::task::Poll::Pending }
    })
    .await;
    match error {
        Some(error) => Err(error),
        None => Ok(${tuple(i.map(k => `r${k}.flatten().expect("the future is done")`))}),
    }
}`;
}
