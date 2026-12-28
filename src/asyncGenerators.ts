// P7-7b: the parser side of async generators. `async function* ticks(n: int): AsyncGenerator<int>`
// and its `yield value;` statements; codegen/asyncStreams.ts gives them a Rust stream.

import type * as O from "oxc-parser";
import type { Expr, TypeNode, YieldStmt } from "./ast.js";
import { CompileError } from "./diagnostics.js";

/** The names TypeScript accepts as the return type of an async generator. */
export const STREAM_TYPES = ["AsyncGenerator", "AsyncIterableIterator", "AsyncIterable"];
const HINT = "async function* name(): AsyncGenerator<T> { ... yield value; ... }";

function fail(node: O.Span, message: string, hint?: string): never {
  throw new CompileError(message, node.start, hint);
}

/** `AsyncGenerator<T>`, required: the type of the values gives the Rust stream its type. */
export function generatorReturnType(n: O.Function, t: TypeNode | undefined): TypeNode {
  if (!n.async) {
    if (t?.kind !== "TypeRef" || !["Generator", "IterableIterator"].includes(t.name) || t.args.length !== 1)
      fail(n, "a generator requires an explicit Generator<T> return type", "function* values(): Generator<int> { yield 1; }");
    return t;
  }
  if (t?.kind !== "TypeRef" || !STREAM_TYPES.includes(t.name) || !t.args.length)
    fail(n, "an async generator requires an explicit AsyncGenerator<T> return type", HINT);
  return t;
}

/** `yield value;`: the only place of yield. `yield*` and a yield used as a value are refused. */
export function yieldStatement(n: O.YieldExpression, lower: (e: O.Expression) => Expr): YieldStmt {
  if (n.delegate) fail(n, "yield* is not supported yet", "for await (const x of other()) { yield x; }");
  if (!n.argument) fail(n, "yield needs a value", "yield value;");
  return { kind: "YieldStmt", value: lower(n.argument), pos: n.start };
}
