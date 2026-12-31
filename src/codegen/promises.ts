// Promise.all and waits (the parsing: src/promises.ts).
// The promises of Promise.all run together on the current task, as on the event loop of
// Node.js: their waits (a query, a fetch, a timer) overlap, on one thread.
//   const [a, b] = await Promise.all([f(), g()])
//     → let (a, b) = crate::rust_ts_join2(async { f().await }, async { g().await }).await;
//   await Promise.all(items.map(async (item) => ...))
//     → crate::rust_ts_join_all(items.iter().map(|item| async move { ... }).collect::<Vec<_>>()).await
//   await new Promise(r => setTimeout(r, ms))
//     → tokio::time::sleep(std::time::Duration::from_millis(ms as u64)).await
// The joins are written in rust_ts/promise.rs, without a dependency.
import type { CallExpr, Expr, Stmt } from "../ast.js";
import { SLEEP } from "../promises.js";
import { propagate } from "./errors.js";
import { fail, forEachExpr, type Ctx, type FnSig } from "./context.js";
import { UNARY, emitExpr, inferType, wrap } from "./expr.js";
import { promiseHandleRuntime } from "./promiseHandles.js";
import { emitJoin, joinedFails, promiseErrorRuntime } from "./promiseErrors.js";
import { F64, UNIT, isCopy, isFloat, isInt, ty } from "./types.js";

export const isPromiseAll = (e: CallExpr, ctx: Ctx): boolean =>
  e.callee.kind === "MemberExpr" && e.callee.property === "all" && e.callee.object.kind === "Identifier" &&
  e.callee.object.name === "Promise" && !ctx.lookup("Promise");

/** The calls awaited together by `Promise.all([...])`, or the `map` of `Promise.all(items.map(...))`. */
function promiseArgument(e: CallExpr): { calls: CallExpr[] } | { map: CallExpr } {
  const [arg] = e.args;
  const hint = "const [a, b] = await Promise.all([f(), g()]); or await Promise.all(items.map(async (item) => ...))";
  if (!arg || e.args.length !== 1) fail("Promise.all expects one array", e.pos, hint);
  if (arg.kind === "ArrayExpr") {
    const calls = arg.items.map(item => item.value.kind === "CallExpr" ? item.value
      : fail("Promise.all expects calls of async functions", item.value.pos, "a promise kept in a variable cannot be awaited later yet: call the function in the array"));
    if (!calls.length) fail("Promise.all of an empty array", arg.pos);
    return { calls };
  }
  if (arg.kind === "CallExpr" && arg.callee.kind === "MemberExpr" && arg.callee.property === "map" && arg.args[0]?.kind === "ArrowExpr" && arg.args[0].async)
    return { map: arg };
  return fail("Promise.all expects an array of calls or items.map(async (item) => ...)", arg.pos, hint);
}

/** The signature of `Promise.all(...)` and of a wait. */
export function promiseSig(e: CallExpr, ctx: Ctx): FnSig | undefined {
  if (e.callee.kind === "Identifier" && e.callee.name === SLEEP) return { async: true, params: [], ret: UNIT };
  if (!isPromiseAll(e, ctx)) return undefined;
  const arg = promiseArgument(e);
  const ret = "calls" in arg ? ty("Tuple", ...arg.calls.map(c => inferType(c, ctx))) : inferType(arg.map, ctx);
  return { async: true, params: [], ret };
}

/** The local variables that an async arrow reads from outside: they are lent to each future. */
function captured(body: Expr | Stmt[], params: Set<string>, ctx: Ctx): string[] {
  const names = new Set<string>();
  const declared = new Set<string>();
  const stmts: Stmt[] = Array.isArray(body) ? body : [{ kind: "ExprStmt", expr: body, pos: body.pos }];
  forEachExpr(stmts, e => { if (e.kind === "Identifier") names.add(e.name); });
  forEachStmt(stmts, s => { if (s.kind === "LetDecl") declared.add(s.name); });
  return [...names].filter(name => {
    if (params.has(name) || declared.has(name)) return false;
    const v = ctx.lookup(name);
    return !!v && !v.mode && !isCopy(v.ty) && v.ty.name !== "Fn" && /^[a-z_][a-z0-9_]*$/.test(v.rustName);
  });
}

function forEachStmt(stmts: Stmt[], visit: (s: Stmt) => void): void {
  for (const s of stmts) {
    visit(s);
    for (const value of Object.values(s)) {
      if (value && typeof value === "object" && (value as { kind?: string }).kind === "Block") forEachStmt((value as { body: Stmt[] }).body, visit);
    }
  }
}

/** `await Promise.all(...)` and `await new Promise(r => setTimeout(r, ms))`. */
export function emitPromiseCall(e: CallExpr, ctx: Ctx): string | undefined {
  if (e.callee.kind === "Identifier" && e.callee.name === SLEEP) return emitSleep(e, ctx);
  if (!isPromiseAll(e, ctx)) return undefined;
  if (!e.awaited) fail("Promise.all must be awaited", e.pos, "const [a, b] = await Promise.all([f(), g()]);");
  if (!ctx.inAsync) fail("await requires an async function", e.pos);
  const arg = promiseArgument(e);
  if ("calls" in arg) return emitJoin(arg.calls, call => emitExpr(call, ctx), future, ctx);
  const arrow = arg.map.args[0]!;
  if (arrow.kind !== "ArrowExpr") return undefined;
  // The variables read from outside are lent to the futures (a reference is copied into each).
  const lent = captured(arrow.body.kind === "Block" ? arrow.body.body : arrow.body, new Set(arrow.params.map(p => p.name)), ctx);
  ctx.pushScope();
  try {
    const lets = lent.map(name => {
      const v = ctx.lookup(name)!;
      ctx.declare(name, { ...v, mode: "ref", mutable: false });
      return `let ${v.rustName} = &${v.rustName};`;
    });
    const join = joinedFails(arrow, ctx) ? propagate(`crate::rust_ts_try_join_all(${emitExpr(arg.map, ctx)}).await`, e, ctx)
      : `crate::rust_ts_join_all(${emitExpr(arg.map, ctx)}).await`;
    return lets.length ? `{\n${[...lets, join].join("\n").split("\n").map(l => l && "    " + l).join("\n")}\n}` : join;
  } finally {
    ctx.popScope();
  }
}

/**
 * The future of an awaited call: `f(x).await` gives `f(x)` itself; a call with more code
 * around its `.await` (the handling of its errors) becomes an async block.
 */
export function future(code: string): string {
  if (code.endsWith(".await") && !code.includes("\n") && !/^(match|if|loop)\b/.test(code)) return code.slice(0, -".await".length);
  return code.includes("\n") ? `async {\n${code.split("\n").map(l => l && "    " + l).join("\n")}\n}` : `async { ${code} }`;
}

/** `await new Promise(r => setTimeout(r, ms))`: a wait of the Tokio timer, like the timer of Node.js. */
function emitSleep(e: CallExpr, ctx: Ctx): string {
  const [delay] = e.args;
  if (!e.awaited || !delay) fail("new Promise is only supported as a wait for now", e.pos, "await new Promise(resolve => setTimeout(resolve, ms))");
  if (!ctx.inAsync) fail("await requires an async function", e.pos);
  ctx.features.add("rt");
  ctx.features.add("time");
  return `tokio::time::sleep(${delayCode(delay, ctx, 0)}).await`;
}

/** The delay of a timer in milliseconds, as a Duration of at least `minimum` ms (a negative delay waits as long as it). */
export function delayCode(delay: Expr, ctx: Ctx, minimum: number): string {
  const t = inferType(delay, ctx);
  if (!isInt(t) && !isFloat(t)) fail("the delay of setTimeout is a number of milliseconds", delay.pos);
  if (isFloat(t)) return `std::time::Duration::from_secs_f64(${wrap(delay, ctx, UNARY, F64)}.max(${minimum}.0) / 1000.0)`;
  if (delay.kind === "Literal") return `std::time::Duration::from_millis(${Math.max(minimum, Number(delay.value))})`;
  return `std::time::Duration::from_millis(${wrap(delay, ctx, UNARY)}.max(${minimum}) as u64)`;
}

/** Rust support code: the joins of Promise.all that the program uses (0: an array). */
export function promiseRuntime(rust: string): string | undefined {
  const parts: string[] = [];
  if (/\brust_ts_join_all\b/.test(rust)) parts.push(`/**
 * Promise.all of an array: the futures run together on this task, as promises on the
 * event loop of Node.js, and the results keep their order.
 */
pub async fn rust_ts_join_all<F: std::future::Future>(futures: Vec<F>) -> Vec<F::Output> {
    let mut pending: Vec<std::pin::Pin<Box<F>>> = futures.into_iter().map(Box::pin).collect();
    let mut results: Vec<Option<F::Output>> = pending.iter().map(|_| None).collect();
    std::future::poll_fn(|cx| {
        let mut done = true;
        for (future, result) in pending.iter_mut().zip(results.iter_mut()) {
            if result.is_none() {
                match future.as_mut().poll(cx) {
                    std::task::Poll::Ready(value) => *result = Some(value),
                    std::task::Poll::Pending => done = false,
                }
            }
        }
        if done { std::task::Poll::Ready(()) } else { std::task::Poll::Pending }
    })
    .await;
    results.into_iter().map(|result| result.expect("every future is done")).collect()
}`);
  const arities = [...new Set([...rust.matchAll(/\brust_ts_join(\d+)\b/g)].map(m => Number(m[1])))].sort((a, b) => a - b);
  for (const n of arities) parts.push(joinTuple(n));
  parts.push(...promiseErrorRuntime(rust));
  const handles = promiseHandleRuntime(rust);
  if (handles) parts.push(handles);
  return parts.length ? parts.join("\n\n") : undefined;
}

/** Promise.all of n calls: a tuple of their results, the futures polled together. */
function joinTuple(n: number): string {
  const i = [...Array(n).keys()];
  const types = i.map(k => `F${k}`);
  const out = i.map(k => `F${k}::Output`);
  const tuple = (xs: string[]) => n === 1 ? `(${xs[0]},)` : `(${xs.join(", ")})`;
  return `/** Promise.all of ${n} call${n === 1 ? "" : "s"}: the futures run together on this task, as promises on the event loop. */
pub async fn rust_ts_join${n}<${types.map(t => `${t}: std::future::Future`).join(", ")}>(${i.map(k => `f${k}: F${k}`).join(", ")}) -> ${tuple(out)} {
${i.map(k => `    let mut f${k} = std::pin::pin!(f${k});\n    let mut r${k} = None;`).join("\n")}
    std::future::poll_fn(|cx| {
${i.map(k => `        if r${k}.is_none() {
            if let std::task::Poll::Ready(value) = f${k}.as_mut().poll(cx) {
                r${k} = Some(value);
            }
        }`).join("\n")}
        if ${i.map(k => `r${k}.is_some()`).join(" && ")} { std::task::Poll::Ready(()) } else { std::task::Poll::Pending }
    })
    .await;
    ${tuple(i.map(k => `r${k}.expect("the future is done")`))}
}`;
}

