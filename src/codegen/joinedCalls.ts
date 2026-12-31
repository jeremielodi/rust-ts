// The calls of a Promise.all while their futures are written (promiseErrors.ts): the errors of
// such a call leave its future with `?`, whatever the try block around the Promise.all.
// Apart, because errors.ts reads it.
import type { ArrowExpr } from "../ast.js";
import { givenTo, keepArrow, nameCallback } from "./callbackParams.js";
import type { FnSig } from "./context.js";

const leaving = new WeakSet<object>();
/** The calls whose errors were written with `?`. */
const failed = new WeakSet<object>();
const joined = new WeakSet<object>();

/** The error of this call leaves the future being written. */
export const leavesFuture = (node: object): boolean => leaving.has(node);

export const noteFailure = (node: object): void => { failed.add(node); };

/** Writes the call for its own future, and tells whether it can fail. The errors of its arguments are not concerned. */
export function futureErrors(call: object, emit: () => string): { code: string; fails: boolean } {
  leaving.add(call);
  try {
    const code = emit();
    return { code, fails: failed.has(call) };
  } finally {
    leaving.delete(call);
  }
}

/** The arrow of `Promise.all(items.map(async ...))` owns the errors of its body: the join calls it. */
export function joinArrow(arrow: ArrowExpr): FnSig {
  if (!joined.has(arrow)) {
    joined.add(arrow);
    keepArrow(arrow, nameCallback());
  }
  return givenTo(arrow)!;
}

export const isJoined = (arrow: object): boolean => joined.has(arrow);
