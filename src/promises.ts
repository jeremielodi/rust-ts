// Promise.all and the waits of setTimeout, while parsing (the Rust: src/codegen/promises.ts).
//
//   await Promise.all([f(), g()])             the calls of the array are awaited together
//   await Promise.all(items.map(async x => …)) an async arrow is allowed there, and only there
//   await Promise.all(items.map(x => f(x)))   the call of the arrow is awaited
//   await new Promise(r => setTimeout(r, ms)) a wait: a call of SLEEP, awaited
import type * as O from "oxc-parser";
import type { CallExpr, Expr } from "./ast.js";
import { CompileError } from "./diagnostics.js";

/** The callee of `await new Promise(r => setTimeout(r, ms))` once parsed: no program can name it. */
export const SLEEP = "rust_ts:sleep";

const isPromiseAll = (n: O.Node): n is O.CallExpression =>
  n.type === "CallExpression" && n.callee.type === "MemberExpression" && !n.callee.computed &&
  n.callee.object.type === "Identifier" && n.callee.object.name === "Promise" &&
  n.callee.property.type === "Identifier" && n.callee.property.name === "all";

/**
 * The async arrows allowed in the arguments of a call: `Promise.all(items.map(async x => ...))`
 * allows the arrow of the inner `map`, which is parsed as a call of its own (`outer`).
 */
export function promiseArrows(n: O.CallExpression, outer: Set<O.Node> | undefined): Set<O.Node> | undefined {
  // setTimeout(async () => ...), setInterval(async () => ...): codegen/timers.ts.
  if (n.callee.type === "Identifier" && (n.callee.name === "setTimeout" || n.callee.name === "setInterval") && n.arguments[0])
    return new Set([n.arguments[0]]);
  if (isPromiseAll(n)) {
    const [arg] = n.arguments;
    if (arg?.type === "CallExpression" && arg.callee.type === "MemberExpression" && !arg.callee.computed &&
        arg.callee.property.type === "Identifier" && ["map", "from"].includes(arg.callee.property.name)) {
      const fn = arg.arguments[arg.callee.property.name === "map" ? 0 : 1]; // Array.from({ length: n }, async (_, i) => ...)
      if (fn?.type === "ArrowFunctionExpression") return new Set([arg, fn]);
    }
    return undefined;
  }
  return outer?.has(n) ? outer : undefined;
}

/**
 * `Promise.all([f(), g()])`: the calls are awaited, together. In `items.map(x => f(x))`, the
 * arrow becomes async and awaits its call.
 */
export function lowerPromiseAll(call: CallExpr): CallExpr {
  const c = call.callee;
  // setTimeout(run, ms).unref?.(): a timer always has unref (codegen/timers.ts).
  if (call.optional && c.kind === "MemberExpr" && (c.property === "unref" || c.property === "ref") && c.object.kind === "CallExpr" &&
      c.object.callee.kind === "Identifier" && (c.object.callee.name === "setTimeout" || c.object.callee.name === "setInterval"))
    delete call.optional;
  if (c.kind !== "MemberExpr" || c.property !== "all" || c.object.kind !== "Identifier" || c.object.name !== "Promise") return call;
  const [arg] = call.args;
  if (arg?.kind === "ArrayExpr") {
    for (const item of arg.items) if (item.value.kind === "CallExpr") item.value.awaited = true;
  } else if (arg?.kind === "CallExpr" && arg.callee.kind === "MemberExpr" && arg.callee.property === "map") {
    const fn = arg.args[0];
    if (fn?.kind === "ArrowExpr" && !fn.async && fn.body.kind === "CallExpr") {
      fn.async = true;
      fn.body.awaited = true;
    }
  }
  return call;
}

/** `await new Promise(r => setTimeout(r, ms))`, also with `resolve`, braces or `() => r()`: the delay. */
export function sleepDelay(n: O.NewExpression): O.Expression | undefined {
  if (n.callee.type !== "Identifier" || n.callee.name !== "Promise") return undefined;
  const fail = (message: string, hint?: string): never => { throw new CompileError(message, n.start, hint); };
  const hint = "await new Promise(resolve => setTimeout(resolve, ms))";
  const [fn] = n.arguments;
  if (n.arguments.length !== 1 || fn?.type !== "ArrowFunctionExpression" || fn.async || fn.params.length !== 1 ||
      fn.params[0]!.type !== "Identifier")
    return fail("new Promise is only supported as a wait for now", hint);
  const resolve = (fn.params[0] as O.BindingIdentifier).name;
  let body: O.Node = fn.body;
  if (body.type === "BlockStatement") {
    const [only] = body.body;
    if (body.body.length !== 1 || only?.type !== "ExpressionStatement") return fail("new Promise is only supported as a wait for now", hint);
    body = only.expression;
  }
  // setTimeout(resolve, ms) or setTimeout(() => resolve(), ms)
  if (body.type !== "CallExpression" || body.callee.type !== "Identifier" || body.callee.name !== "setTimeout" || body.arguments.length !== 2)
    return fail("new Promise is only supported as a wait for now", hint);
  const [callback, delay] = body.arguments;
  const resolves = callback?.type === "Identifier" ? callback.name === resolve
    : callback?.type === "ArrowFunctionExpression" && !callback.params.length && callback.expression &&
      callback.body.type === "CallExpression" && callback.body.callee.type === "Identifier" &&
      callback.body.callee.name === resolve && !callback.body.arguments.length;
  if (!resolves || !delay || delay.type === "SpreadElement") return fail("new Promise is only supported as a wait for now", hint);
  return delay;
}
