// The largest body that express.json() and express.urlencoded() read: 100kb by default.
//
//   app.use(express.json({ limit: "10mb" }))
//     → .layer(from_fn(|request: ..., next: ...| express_json_up_to(request, next, 10_485_760)))
//
// A larger body gets the 413 page of Express. The sizes are read as body-parser reads them, with
// the package bytes. The size of the files of a form is `limits.fileSize` of multer (expressMulter.ts).

import type { CallExpr } from "../ast.js";
import { fail } from "./context.js";
import { LiteralReader, isOptions, type Options } from "./literalOptions.js";

const UNITS: Record<string, number> = { kb: 2 ** 10, mb: 2 ** 20, gb: 2 ** 30, tb: 2 ** 40, pb: 2 ** 50 };

/** bytes.parse("1.5mb"): the unit is optional; undefined for a text that is not a size. */
export function parseBytes(text: string): number | undefined {
  const found = /^((-|\+)?(\d+(?:\.\d+)?)) *(kb|mb|gb|tb|pb)$/i.exec(text);
  const size = found ? parseFloat(found[1]!) * UNITS[found[4]!.toLowerCase()]! : parseInt(text, 10);
  return Number.isNaN(size) ? undefined : Math.floor(size);
}

/** The options of a body parser: `limit`, and those that `others` names. */
export function bodyOptions(call: CallExpr, name: string, others: string[] = []): { limit?: string; options: Options } {
  const [arg] = call.args;
  if (!arg) return { options: Object.create(null) as Options };
  const reader = new LiteralReader(name, call.pos);
  const supported = [...others, "limit"], example = `${name}({ limit: "10mb" })`;
  if (call.args.length > 1 || arg.kind !== "ObjectExpr") fail(`expected ${name}() or ${name}({ ... })`, arg.pos, example);
  for (const f of arg.fields)
    if (!supported.includes(f.name)) fail(`the options of ${name} are not supported yet, except ${supported.join(" and ")}`, f.pos, example);
  const options = reader.read(arg);
  if (!isOptions(options)) return fail(`expected ${name}({ ... })`, arg.pos, example);
  if (!("limit" in options)) return { options };
  const given = options.limit, size = typeof given === "string" ? parseBytes(given) : typeof given === "number" ? Math.floor(given) : undefined;
  // body-parser reads a body of any size when the text is not a size: it is a mistake.
  // A unit that it does not know ("10 megabytes", "10m") is 10 bytes.
  if (size === undefined || !(size >= 0) || typeof given === "string" && !/^\s*\+?[\d.]+ *([kmgtp]b|b)?\s*$/i.test(given))
    return fail(`limit is a size, like "10mb" or 1024 * 1024`, reader.at(options, "limit"), "the units are kb, mb, gb, tb and pb; a number is in bytes");
  return { limit: BigInt(Math.min(size, Number.MAX_SAFE_INTEGER)).toString().replace(/\B(?=(\d{3})+$)/g, "_"), options };
}

/** The layer of a body parser with its limit. */
export const limitedLayer = (handler: string, limit: string): string =>
  `|request: axum::extract::Request, next: axum::middleware::Next| ${handler}_up_to(request, next, ${limit})`;
