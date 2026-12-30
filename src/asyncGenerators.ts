// P7-7b: the parser side of async generators. `async function* ticks(n: int): AsyncGenerator<int>`
// and its `yield value;` statements; codegen/asyncStreams.ts gives them a Rust stream.

import type * as O from "oxc-parser";
import type { Expr, ForOfStmt, TypeNode, YieldStmt } from "./ast.js";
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
    if (t?.kind === "TypeRef" && ["Iterator", "Iterable"].includes(t.name) && t.args.length === 1) return { ...t, name: "Generator" };
    if (t?.kind !== "TypeRef" || !["Generator", "IterableIterator"].includes(t.name) || (t.args.length !== 1 && !(t.name === "Generator" && [2, 3].includes(t.args.length))))
      fail(n, "a generator requires an explicit Generator<T> return type", "function* values(): Generator<int> { yield 1; }");
    return t;
  }
  if (t?.kind !== "TypeRef" || !STREAM_TYPES.includes(t.name) || !t.args.length)
    fail(n, "an async generator requires an explicit AsyncGenerator<T> return type", HINT);
  return t;
}

/** Generator<T, void, unknown>: the types TypeScript gives to a generator that returns and receives nothing. */
export function shortGenerator(t: O.TSTypeAnnotation | null | undefined): O.TSTypeAnnotation | null | undefined {
  const a = t?.typeAnnotation;
  if (a?.type !== "TSTypeReference" || a.typeName.type !== "Identifier" || !["Generator", "AsyncGenerator"].includes(a.typeName.name) || !a.typeArguments) return t;
  const [item, ...rest] = a.typeArguments.params;
  if (!item || !rest.length || !rest.every(x => ["TSVoidKeyword", "TSUndefinedKeyword", "TSUnknownKeyword", "TSAnyKeyword", "TSNeverKeyword"].includes(x.type))) return t;
  return { ...t!, typeAnnotation: { ...a, typeArguments: { ...a.typeArguments, params: [item] } } };
}

/** `yield value;`: the only place of yield. A yield used as a value is refused. */
export function yieldStatement(n: O.YieldExpression, lower: (e: O.Expression) => Expr): YieldStmt | ForOfStmt {
  // yield* other(): yields each value of another generator, or of a collection.
  if (n.delegate) return { kind: "ForOfStmt", name: "value", mutable: false, iterable: lower(n.argument!), delegate: true, pos: n.start,
    body: { kind: "Block", pos: n.start, body: [{ kind: "YieldStmt", value: { kind: "Identifier", name: "value", pos: n.start }, pos: n.start }] } };
  if (!n.argument) fail(n, "yield needs a value", "yield value;");
  return { kind: "YieldStmt", value: lower(n.argument), pos: n.start };
}
