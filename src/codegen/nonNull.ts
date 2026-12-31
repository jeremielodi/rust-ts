// `m.get(key)!`, `users.find(f)!`: an optional value that the program knows to be set.
// It becomes `.expect(...)`: where JavaScript would go on with undefined, the native program stops.
import type { Expr } from "../ast.js";
import { isNonNull } from "../nonNull.js";
import type { Ctx } from "./context.js";
import { ATOM, NO_KEY, emitExpr, emitOwned, inferType, isRecordAssertion, wrap } from "./expr.js";
import { emitNonNullPlace } from "./mutableReturns.js";
import { emitSearchRef, storedSearch } from "./storedFunctions.js";
import { isCopy, type Ty } from "./types.js";

const MESSAGE = '.expect("a value asserted with ! is undefined")';

type Cast = Expr & { kind: "CastExpr" };
export { isNonNull };


/** The type of `x!`: T for an optional T. TypeScript accepts it on any value, where it changes nothing. */
export function nonNullValue(e: Cast, ctx: Ctx): Ty {
  const t = inferType(e.value, ctx);
  return t.name === "Option" ? t.args[0]! : t;
}

export function emitNonNull(e: Cast, ctx: Ctx, expected?: Ty): string {
  const t = inferType(e.value, ctx);
  if (t.name !== "Option") return emitExpr(e.value, ctx, expected);
  const message = isRecordAssertion(e) ? NO_KEY : MESSAGE;
  const place = emitNonNullPlace(e, message, ctx);
  if (place) return place;
  const search = ctx.readInPlace.has(e) && storedSearch(e, ctx);
  if (search) return emitSearchRef(search, search, ctx) + MESSAGE;
  const code = isCopy(t.args[0]!) ? wrap(e.value, ctx, ATOM) : emitOwned(e.value, ctx, t);
  return code + message;
}
