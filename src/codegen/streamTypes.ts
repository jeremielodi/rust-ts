// P7-7b: the type of an async generator. Light module: types.ts imports it.

import { STREAM_TYPES } from "../asyncGenerators.js";
import { ty, type Ty } from "./types.js";

/** `AsyncGenerator<T>` in the source, `RustTsStream<T>` in Rust (asyncStreams.ts). */
export const STREAM = "RustTsStream";

export function isStreamName(name: string): boolean {
  return STREAM_TYPES.includes(name);
}

export function resolveStreamType(name: string, args: Ty[], fail: (message: string) => never): Ty {
  if (args.length < 1 || args.length > 3) fail(`\`${name}\` expects the type of its values`);
  return ty(STREAM, args[0]!);
}
