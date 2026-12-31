// The languages of dates (dateLocales.ts) and numbers (numberLocales.ts): decision of the user,
// tables of rust-ts for six languages. The compiler reads the pattern of each language from
// Intl; a language known only at run time chooses among the six patterns.
import type { Expr } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { catches, propagate } from "./errors.js";
import { UNARY, emitExpr, inferType, rustStringLiteral, wrap } from "./expr.js";
import { isString } from "./types.js";

/** The languages, in the order of the enum RustTsLocale. */
export const LOCALES = ["fr-FR", "fr-CA", "en-US", "en-GB", "en-CA", "sv-SE"] as const;
/** A language alone is written as its main country. */
const MAIN: Record<string, string> = { fr: "fr-FR", en: "en-US", sv: "sv-SE" };

export const literalText = (x: Expr | undefined): string | undefined => x?.kind === "Literal" && x.litKind === "string" ? String(x.value) : undefined;

function canonical(tag: string): (typeof LOCALES)[number] | undefined {
  const known = MAIN[tag.toLowerCase()] ?? tag;
  return LOCALES.find(l => l.toLowerCase() === known.toLowerCase());
}

/** fr-FR → FrFr */
export const localeVariant = (locale: string): string => locale[0]!.toUpperCase() + locale.slice(1, 2) + locale[3] + locale[4]!.toLowerCase();

/** The special spaces of a pattern are written as escapes, to be seen. */
export const patternText = (pattern: string): string => rustStringLiteral(pattern).replace(/[\u00a0\u2009\u202f]/g, c => `\\u{${c.charCodeAt(0).toString(16)}}`);

/** A string argument, borrowed. */
export function readText(x: Expr, what: string, hint: string, ctx: Ctx): string {
  const t = inferType(x, ctx);
  if (t.name === "Option") fail(`${what} can be undefined`, x.pos, hint);
  if (!isString(t)) fail(`${what} is a string`, x.pos, hint);
  if (x.kind === "Literal") return rustStringLiteral(String(x.value));
  return x.kind === "Identifier" && ctx.lookup(x.name)?.mode === "ref" ? emitExpr(x, ctx) : "&" + wrap(x, ctx, UNARY);
}

/** `crate::RustTsZone::of(name)`; where a try catches the RangeError, `match crate::RustTsZone::try_of(name) { ... }`. */
export const lookedUp = (type: string, text: string, e: Expr, known: boolean, ctx: Ctx): string =>
  !known && catches(e, ctx) ? propagate(`crate::${type}::try_of(${text})`, e, ctx) : `crate::${type}::of(${text})`;

/** The code that writes a value for a language, with the pattern of that language. */
export function forLocale(e: Expr, language: Expr | undefined, method: string, example: string, ctx: Ctx,
  pattern: (locale: string) => string, written: (locale: string, pattern: string) => string): string {
  if (!language || (language.kind === "Identifier" && language.name === "undefined"))
    return fail(`${method} needs a language`, e.pos, `without it, Node.js uses the language of the machine: ${example}`);
  const tag = literalText(language);
  if (tag !== undefined) {
    const locale = canonical(tag);
    if (!locale) return fail(`the language ${JSON.stringify(tag)} is not supported yet`, language.pos, `supported: ${LOCALES.join(", ")}`);
    return written(`crate::RustTsLocale::${localeVariant(locale)}`, patternText(pattern(locale)));
  }
  const name = ctx.freshName("locale");
  const text = readText(language, "the language", 'give a default value: locale ?? "fr-FR"', ctx);
  const patterns = LOCALES.map(locale => patternText(pattern(locale)));
  // One pattern is enough when the languages agree.
  const value = written(name, new Set(patterns).size === 1 ? patterns[0]! : `${name}.pick(&[${patterns.join(", ")}])`);
  return `{\n${`let ${name} = ${lookedUp("RustTsLocale", text, e, false, ctx)};\n${value}`.split("\n").map(l => "    " + l).join("\n")}\n}`;
}

/** rust_ts/locale.rs */
export function localesRuntime(rust: string): string | undefined {
  if (!/\bRustTsLocale\b/.test(rust)) return undefined;
  const looked = /\bRustTsLocale::(?:try_)?of\b/.test(rust), picked = /\.pick\(&\["/.test(rust);
  const tags = [...LOCALES.map(l => [l.toLowerCase(), l]), ...Object.entries(MAIN)];
  return `/// The languages of toLocaleString, toLocaleDateString, toLocaleTimeString and Intl.NumberFormat.
#[allow(dead_code)]
#[derive(Clone, Copy)]
pub enum RustTsLocale {
${LOCALES.map(l => `    ${localeVariant(l)},`).join("\n")}
}
${looked ? `
impl RustTsLocale {
    /// The language of a tag known when the program runs: "fr-FR", or "fr".
    #[allow(dead_code)]
    pub fn of(tag: &str) -> RustTsLocale {
        RustTsLocale::try_of(tag).unwrap_or_else(|error| error.uncaught())
    }

    pub fn try_of(tag: &str) -> Result<RustTsLocale, super::error::RustTsError> {
        match tag.to_ascii_lowercase().as_str() {
${LOCALES.map(l => `            ${tags.filter(([, to]) => to === l).map(([from]) => JSON.stringify(from)).join(" | ")} => Ok(RustTsLocale::${localeVariant(l)}),`).join("\n")}
            _ => Err(super::error::RustTsError::new("RangeError", format!("rust-ts has no tables for the language {tag} yet"))),
        }
    }
${picked ? `
    /// The pattern of this language, among those of all of them.
    pub fn pick<'a>(self, patterns: &[&'a str; ${LOCALES.length}]) -> &'a str {
        patterns[self as usize]
    }
` : ""}}
` : ""}`;
}
