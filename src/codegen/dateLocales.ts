// P8-9p: dates written for a language, with the text of Node.js.
//
//   d.toLocaleDateString("fr-FR")  →  d.local_text(crate::RustTsLocale::FrFr, "dd/MM/y")
//   d.toLocaleString(locale, { dateStyle: "short", timeZone: zone })
//     →  { let locale = crate::RustTsLocale::of(&locale);
//          d.zone_text(locale, locale.pick(&["dd/MM/y", ...]), &crate::RustTsZone::of(&zone)) }
//
// The options are known when the program compiles: the compiler asks Intl.DateTimeFormat, which
// Node.js uses itself, how each language orders the parts, and writes the answer as a pattern
// (y year, M month, d day, E weekday, H/h/K/k hour, m, s, a: AM or PM; '...': a text).
// The names of the months and of the days are in rust_ts/date.rs (decision of the user: tables
// of rust-ts for a few languages, chrono-tz for the time zones).
import type { CallExpr, Expr, ObjectExpr } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { catches, propagate } from "./errors.js";
import { UNARY, emitExpr, inferType, rustStringLiteral, wrap } from "./expr.js";
import { isString } from "./types.js";

/** The languages, in the order of the enum RustTsLocale. */
const LOCALES = ["fr-FR", "fr-CA", "en-US", "en-GB", "en-CA", "sv-SE"] as const;
/** A language alone is written as its main country. */
const MAIN: Record<string, string> = { fr: "fr-FR", en: "en-US", sv: "sv-SE" };
const METHODS: Record<string, string> = { toLocaleString: "any", toLocaleDateString: "date", toLocaleTimeString: "time" };
const DATE_PARTS = ["weekday", "year", "month", "day"], TIME_PARTS = ["hour", "minute", "second"];
const VALUES: Record<string, string[]> = {
  weekday: ["short", "long"], year: ["numeric", "2-digit"], month: ["numeric", "2-digit", "short", "long"], day: ["numeric", "2-digit"],
  hour: ["numeric", "2-digit"], minute: ["numeric", "2-digit"], second: ["numeric", "2-digit"],
  hourCycle: ["h11", "h12", "h23", "h24"], dateStyle: ["short", "medium", "long", "full"], timeStyle: ["short", "medium"],
};

export const isLocaleMethod = (method: string): boolean => Object.hasOwn(METHODS, method);

const optionsOf = (e: CallExpr): ObjectExpr | undefined => e.args[1]?.kind === "ObjectExpr" ? e.args[1] : undefined;
const literal = (x: Expr | undefined): string | undefined => x?.kind === "Literal" && x.litKind === "string" ? String(x.value) : undefined;
const zoneOf = (e: CallExpr): Expr | undefined => optionsOf(e)?.fields.find(f => f.name === "timeZone")?.value;

/** What the call reads when it runs: the language and the time zone. */
export const localeReads = (e: CallExpr): Expr[] => [e.args[0], zoneOf(e)].filter((x): x is Expr => !!x);

/** An unknown language or time zone is a RangeError; a literal is checked by the compiler. */
export const localeFails = (e: CallExpr): boolean => localeReads(e).some(x => literal(x) === undefined);

/** Intl.DateTimeFormat has no defaults for the parts that a method adds. */
function withDefaults(method: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormatOptions {
  const kind = METHODS[method]!, has = (names: string[]) => names.some(name => name in options);
  if (has(["dateStyle", "timeStyle"])) return options;
  const missing = kind === "date" ? !has(DATE_PARTS) : kind === "time" ? !has(TIME_PARTS) : !has([...DATE_PARTS, ...TIME_PARTS]);
  if (!missing) return options;
  const added = [...(kind !== "time" ? ["year", "month", "day"] : []), ...(kind !== "date" ? TIME_PARTS : [])];
  return { ...options, ...Object.fromEntries(added.map(name => [name, "numeric"])) as Intl.DateTimeFormatOptions };
}

const quoted = (text: string): string => text.replace(/[A-Za-z\u00c0-\u024f']+/g, word => `'${word.replaceAll("'", "''")}'`);

/** How a language writes these options, read from a date whose parts all differ: Wednesday 2027-09-01 03:04:06. */
export function localePattern(locale: string, options: Intl.DateTimeFormatOptions): string {
  const format = new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });
  const at = (hour: number) => format.formatToParts(Date.UTC(2027, 8, 1, hour, 4, 6));
  const hour = (h: number) => Number(at(h).find(p => p.type === "hour")?.value);
  const name = (part: "weekday" | "month", width: "short" | "long") =>
    new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", [part]: width, timeZone: "UTC" })
      .formatToParts(Date.UTC(2027, 8, 1)).find(p => p.type === part)!.value;
  const wide = (letter: string, value: string) => value.length === 2 ? letter.repeat(2) : letter;
  return at(3).map(({ type, value }) => {
    switch (type) {
      case "year": return value.length === 2 ? "yy" : "y";
      case "month": return /^\d/.test(value) ? wide("M", value) : value === name("month", "long") ? "MMMM" : "MMM";
      case "day": return wide("d", value);
      case "weekday": return value === name("weekday", "long") ? "EEEE" : "EEE";
      case "hour": return wide(hour(0) === 24 ? "k" : hour(0) === 12 ? "h" : hour(13) === 1 ? "K" : "H", value);
      case "minute": return wide("m", value);
      case "second": return wide("s", value);
      case "dayPeriod": return "a";
      // format() writes a plain space where formatToParts gives a narrow one (before AM and PM).
      case "literal": return quoted(value.replaceAll("\u202f", " "));
      default: throw new Error(`internal error: part ${type} of a date`);
    }
  }).join("");
}

/** The options as Intl reads them, without the time zone. */
function readOptions(e: CallExpr, method: string): Intl.DateTimeFormatOptions {
  const arg = e.args[1];
  if (!arg) return withDefaults(method, {});
  if (arg.kind !== "ObjectExpr") return fail(`the options of ${method} are written in the call`, arg.pos, `d.${method}("fr-FR", { dateStyle: "short" })`);
  const options: Record<string, string | boolean> = {};
  for (const f of arg.fields) {
    if (f.name === "timeZone") continue;
    const value = f.value.kind === "Literal" ? f.value.value : undefined;
    if (f.name === "hour12" && typeof value === "boolean") options.hour12 = value;
    else if (!VALUES[f.name]) fail(`the option \`${f.name}\` of ${method} is not supported yet`, f.pos, `supported: ${Object.keys(VALUES).join(", ")}, hour12, timeZone`);
    else if (typeof value !== "string" || !VALUES[f.name]!.includes(value))
      fail(`${f.name} is one of ${VALUES[f.name]!.map(v => JSON.stringify(v)).join(", ")} here`, f.value.pos, "the options are known when the program compiles");
    else options[f.name] = value;
  }
  const parts = [...DATE_PARTS, ...TIME_PARTS].find(name => name in options);
  if (parts && ("dateStyle" in options || "timeStyle" in options))
    fail(`${parts} cannot be used with dateStyle or timeStyle`, arg.pos, "Node.js throws a TypeError");
  const wrong = method === "toLocaleDateString" ? "timeStyle" : method === "toLocaleTimeString" ? "dateStyle" : "";
  if (wrong in options) fail(`${method} does not accept ${wrong}`, arg.pos, "use toLocaleString");
  return withDefaults(method, options as Intl.DateTimeFormatOptions);
}

function canonical(tag: string): (typeof LOCALES)[number] | undefined {
  const known = MAIN[tag.toLowerCase()] ?? tag;
  return LOCALES.find(l => l.toLowerCase() === known.toLowerCase());
}

const variant = (locale: string): string => locale[0]!.toUpperCase() + locale.slice(1, 2) + locale[3] + locale[4]!.toLowerCase();
/** The special spaces of a pattern are written as escapes, to be seen. */
const patternText = (pattern: string): string => rustStringLiteral(pattern).replace(/[\u00a0\u2009]/g, c => `\\u{${c.charCodeAt(0).toString(16)}}`);

const readText = (x: Expr, what: string, hint: string, ctx: Ctx): string => {
  const t = inferType(x, ctx);
  if (t.name === "Option") fail(`${what} can be undefined`, x.pos, hint);
  if (!isString(t)) fail(`${what} is a string`, x.pos, hint);
  return x.kind === "Literal" ? emitText(x) : x.kind === "Identifier" && ctx.lookup(x.name)?.mode === "ref" ? emitExpr(x, ctx) : "&" + wrap(x, ctx, UNARY);
};
const emitText = (x: Expr & { kind: "Literal" }): string => rustStringLiteral(String(x.value));

/** `crate::RustTsZone::of(name)`; where a try catches the RangeError, `match crate::RustTsZone::try_of(name) { ... }`. */
const lookedUp = (type: string, text: string, e: CallExpr, known: boolean, ctx: Ctx): string =>
  !known && catches(e, ctx) ? propagate(`crate::${type}::try_of(${text})`, e, ctx) : `crate::${type}::of(${text})`;

function emitZone(e: CallExpr, zone: Expr, ctx: Ctx): string {
  const name = literal(zone);
  if (name !== undefined) {
    try { new Intl.DateTimeFormat("en-US", { timeZone: name }); } catch { fail(`unknown time zone ${JSON.stringify(name)}`, zone.pos, 'for example "Europe/Paris" or "UTC"'); }
    if (name.toUpperCase() === "UTC") return "crate::RustTsZone::Utc";
  }
  ctx.features.add("timezones");
  return lookedUp("RustTsZone", readText(zone, "the time zone", 'give a default value: process.env.APP_TIMEZONE ?? "UTC"', ctx), e, name !== undefined, ctx);
}

export function emitLocaleText(e: CallExpr, recv: string, method: string, ctx: Ctx): string {
  const [language] = e.args;
  if (!language || (language.kind === "Identifier" && language.name === "undefined"))
    return fail(`${method} needs a language`, e.pos, `without it, Node.js uses the language of the machine: d.${method}("fr-FR")`);
  if (e.args.length > 2) fail(`${method} takes a language and options`, e.pos);
  const options = readOptions(e, method);
  const zone = zoneOf(e);
  const written = (locale: string, pattern: string): string => zone
    ? `${recv}.zone_text(${locale}, ${pattern}, &${emitZone(e, zone, ctx)})` : `${recv}.local_text(${locale}, ${pattern})`;
  const tag = literal(language);
  if (tag !== undefined) {
    const locale = canonical(tag);
    if (!locale) return fail(`the language ${JSON.stringify(tag)} is not supported yet`, language.pos, `supported: ${LOCALES.join(", ")}`);
    return written(`crate::RustTsLocale::${variant(locale)}`, patternText(localePattern(locale, options)));
  }
  const name = ctx.freshName("locale");
  const text = readText(language, "the language", 'give a default value: locale ?? "fr-FR"', ctx);
  const patterns = LOCALES.map(locale => patternText(localePattern(locale, options)));
  const value = written(name, `${name}.pick(&[${patterns.join(", ")}])`);
  return `{\n${`let ${name} = ${lookedUp("RustTsLocale", text, e, false, ctx)};\n${value}`.split("\n").map(l => "    " + l).join("\n")}\n}`;
}

// ---------- rust_ts/date.rs ----------

/** The names that Intl gives for a language. */
function names(locale: string): string {
  const list = (part: "month" | "weekday", width: "short" | "long") => {
    const format = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", [part]: width, timeZone: "UTC" });
    // 2023-01-01 is a Sunday.
    return `[${[...Array(part === "month" ? 12 : 7).keys()].map(i =>
      rustStringLiteral(format.formatToParts(part === "month" ? Date.UTC(2023, i, 1) : Date.UTC(2023, 0, 1 + i)).find(p => p.type === part)!.value)).join(", ")}]`;
  };
  const period = (hour: number) => rustStringLiteral(new Intl.DateTimeFormat(locale, { hour: "numeric", hour12: true, timeZone: "UTC" })
    .formatToParts(Date.UTC(2023, 0, 1, hour)).find(p => p.type === "dayPeriod")!.value);
  return `            RustTsLocale::${variant(locale)} => LocaleNames {
                months: ${list("month", "long")},
                short_months: ${list("month", "short")},
                days: ${list("weekday", "long")},
                short_days: ${list("weekday", "short")},
                periods: [${period(3)}, ${period(15)}],
            },`;
}

const zoneLookup = `
    /// \`{ timeZone: name }\`: a name of the IANA database, or an offset ("+02:00").
    pub fn of(name: &str) -> RustTsZone {
        RustTsZone::try_of(name).unwrap_or_else(|error| error.uncaught())
    }

    pub fn try_of(name: &str) -> Result<RustTsZone, super::error::RustTsError> {
        if let Some(zone) = zone_offset(name) {
            return Ok(zone);
        }
        name.parse::<chrono_tz::Tz>().or_else(|_| chrono_tz::Tz::from_str_insensitive(name)).map(RustTsZone::Named)
            .map_err(|_| super::error::RustTsError::new("RangeError", format!("Invalid time zone specified: {name}")))
    }
`;

const zoneOffset = `
/// "+02:00", "-0330", "+01": the offsets that Intl.DateTimeFormat accepts.
fn zone_offset(name: &str) -> Option<RustTsZone> {
    let sign = if name.starts_with('+') { 1.0 } else if name.starts_with('-') { -1.0 } else { return None };
    let digits = match name.len() {
        3 | 5 => name[1..].to_string(),
        6 if name.as_bytes()[3] == b':' => format!("{}{}", &name[1..3], &name[4..]),
        _ => return None,
    };
    if !digits.bytes().all(|b| b.is_ascii_digit()) { return None; }
    let (hours, minutes) = (digits[..2].parse::<u32>().ok()?, digits.get(2..4).map_or(Some(0), |m| m.parse::<u32>().ok())?);
    if hours > 23 || minutes > 59 { return None; }
    Some(RustTsZone::Fixed(sign * f64::from(hours * 60 + minutes) * 60_000.0))
}
`;

/** The Rust code of the dates written for a language. */
export function localeRuntime(rust: string): string {
  if (!/\bRustTsLocale\b/.test(rust)) return "";
  const named = /\bRustTsZone::(?:try_)?of\b/.test(rust), zones = /\bRustTsZone\b/.test(rust), looked = /\bRustTsLocale::(?:try_)?of\b/.test(rust);
  const tags = [...LOCALES.map(l => [l.toLowerCase(), l]), ...Object.entries(MAIN)];
  return `
/// The languages of toLocaleString, toLocaleDateString and toLocaleTimeString.
#[allow(dead_code)]
#[derive(Clone, Copy)]
pub enum RustTsLocale {
${LOCALES.map(l => `    ${variant(l)},`).join("\n")}
}

struct LocaleNames {
    months: [&'static str; 12],
    short_months: [&'static str; 12],
    days: [&'static str; 7],
    short_days: [&'static str; 7],
    periods: [&'static str; 2],
}

impl RustTsLocale {${looked ? `
    /// The language of a tag known when the program runs: "fr-FR", or "fr".
    #[allow(dead_code)]
    pub fn of(tag: &str) -> RustTsLocale {
        RustTsLocale::try_of(tag).unwrap_or_else(|error| error.uncaught())
    }

    pub fn try_of(tag: &str) -> Result<RustTsLocale, super::error::RustTsError> {
        match tag.to_ascii_lowercase().as_str() {
${LOCALES.map(l => `            ${tags.filter(([, to]) => to === l).map(([from]) => JSON.stringify(from)).join(" | ")} => Ok(RustTsLocale::${variant(l)}),`).join("\n")}
            _ => Err(super::error::RustTsError::new("RangeError", format!("rust-ts has no dates for the language {tag} yet"))),
        }
    }

    /// The pattern of this language, among those of all of them.
    pub fn pick<'a>(self, patterns: &[&'a str; ${LOCALES.length}]) -> &'a str {
        patterns[self as usize]
    }
` : ""}
    fn names(self) -> LocaleNames {
        match self {
${LOCALES.map(names).join("\n")}
        }
    }
}
${zones ? `
/// The \`timeZone\` option.
#[allow(dead_code)]
pub enum RustTsZone {
    Utc,${named ? "\n    Fixed(f64),\n    Named(chrono_tz::Tz)," : ""}
}

#[allow(dead_code)]
impl RustTsZone {${named ? zoneLookup : ""}
    /// The offset from UTC at an instant, in milliseconds.
    fn offset(&self, ${named ? "time" : "_time"}: f64) -> f64 {
        match self {
            RustTsZone::Utc => 0.0,${named ? `
            RustTsZone::Fixed(offset) => *offset,
            RustTsZone::Named(zone) => {
                use chrono::{Offset, TimeZone};
                chrono::DateTime::from_timestamp_millis(time as i64)
                    .map_or(0.0, |at| f64::from(zone.offset_from_utc_datetime(&at.naive_utc()).fix().local_minus_utc()) * 1000.0)
            }` : ""}
        }
    }
}
${named ? zoneOffset : ""}` : ""}
#[allow(dead_code)]
impl RustTsDate {
    /// d.toLocaleString(locale, options), in local time.
    pub fn local_text(&self, locale: RustTsLocale, pattern: &str) -> String {
        localized(self.time, offset(self.time), locale, pattern)
    }
${zones ? `
    /// The same in the time zone of the options.
    pub fn zone_text(&self, locale: RustTsLocale, pattern: &str, zone: &RustTsZone) -> String {
        localized(self.time, zone.offset(self.time), locale, pattern)
    }
` : ""}}

/// Writes a date with a pattern: y year, M month, d day, E weekday, H/h/K/k hour, m minutes,
/// s seconds, a AM or PM. A doubled letter has two digits; '...' is a text.
fn localized(time: f64, offset: f64, locale: RustTsLocale, pattern: &str) -> String {
    if time.is_nan() {
        return String::from("Invalid Date");
    }
    let (names, parts) = (locale.names(), decompose(time + offset));
    let [year, month, day, hour, minute, second] = [0, 1, 2, 3, 4, 5].map(|i| parts[i] as i64);
    let year = if year > 0 { year } else { 1 - year };
    let week_day = (((time + offset) / DAY).floor() as i64 + 4).rem_euclid(7) as usize;
    let mut text = String::new();
    let mut rest = pattern.chars().peekable();
    while let Some(letter) = rest.next() {
        if letter == '\\'' {
            text.extend(rest.by_ref().take_while(|&c| c != '\\''));
            continue;
        }
        if !letter.is_ascii_alphabetic() {
            text.push(letter);
            continue;
        }
        let mut width = 1;
        while rest.peek() == Some(&letter) {
            rest.next();
            width += 1;
        }
        let value = match letter {
            'y' => if width == 2 { year % 100 } else { year },
            'M' if width == 4 => { text.push_str(names.months[month as usize]); continue }
            'M' if width == 3 => { text.push_str(names.short_months[month as usize]); continue }
            'M' => month + 1,
            'd' => day,
            'E' => { text.push_str(if width == 4 { names.days[week_day] } else { names.short_days[week_day] }); continue }
            'H' => hour,
            'k' => if hour == 0 { 24 } else { hour },
            'h' => (hour + 11) % 12 + 1,
            'K' => hour % 12,
            'm' => minute,
            's' => second,
            _ => { text.push_str(names.periods[usize::from(hour >= 12)]); continue }
        };
        text.push_str(&if width == 2 { format!("{value:02}") } else { value.to_string() });
    }
    text
}
`;
}
