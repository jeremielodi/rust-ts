// P8-9u: xs.sort() and xs.toSorted() without a function. JavaScript sorts the texts of the
// elements, also for numbers: [1, 10, 9].
//   words.sort()  →  words.sort()
//   ns.sort()     →  ns.sort_by_cached_key(|n| n.to_string())
import type { Ctx } from "./context.js";
import { doubleFunction } from "./doubleText.js";
import { markDisplayed } from "./expr.js";
import { isBigInt, isFloat, isInt, isString, type Ty } from "./types.js";

/** The Rust call that sorts these elements by their texts; undefined for elements without a text of their own. */
export function defaultSort(item: Ty, ctx: Ctx): string | undefined {
  // "false" comes before "true", as false does.
  if (isString(item) || item.name === "bool") return "sort()";
  if (isInt(item) || isBigInt(item)) return "sort_by_cached_key(|n| n.to_string())";
  if (isFloat(item)) return `sort_by_cached_key(|x| ${item.name === "f64" && !ctx.plainDoubles ? `crate::${doubleFunction(false)}(*x)` : "x"}.to_string())`;
  if (item.enum) {
    markDisplayed(item, ctx);
    return "sort_by_cached_key(|value| value.to_string())";
  }
  return undefined;
}
