// P7-7b: the type of an async generator. Light module: types.ts imports it.

import { STREAM_TYPES } from "../asyncGenerators.js";
import { ty, type Ty } from "./types.js";

/** `AsyncGenerator<T>` in the source, `RustTsStream<T>` in Rust (asyncStreams.ts). */
export const STREAM = "RustTsStream";
export const ASYNC_EXCHANGE = "RustTsAsyncExchange";
export const isStream = (t: Ty) => t.name === STREAM || t.name === ASYNC_EXCHANGE;

/** Rust orders the input before the optional completion type, which defaults to (). */
export function exchangeType(name: string, item: Ty, result: Ty, sent?: Ty): Ty {
  const optional = !sent || sent.name === "Option" || sent.name === "()";
  const input = sent?.name === "Option" ? sent.args[0]! : sent ?? ty("()");
  return { ...ty(name, item, input, ...(result.name === "()" ? [] : [result])), sentOptional: optional };
}

export function isStreamName(name: string): boolean {
  return STREAM_TYPES.includes(name);
}

export function resolveStreamType(name: string, args: Ty[], fail: (message: string) => never): Ty {
  if (args.length < 1 || args.length > 3) fail(`\`${name}\` expects the type of its values`);
  if (name === "AsyncGenerator" && args.length >= 2)
    return exchangeType(ASYNC_EXCHANGE, args[0]!, args[1]!, args[2]);
  return ty(STREAM, args[0]!);
}
