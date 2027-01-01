// Date: milliseconds since 1970 in a double, NaN when invalid, as in JavaScript. The
// calendar, the ISO format and the local time zone are rust-ts runtime code without a
// dependency (rust_ts/date.rs): the zone of the system on Windows, the TZ variable or
// /etc/localtime elsewhere, as Node.js reads them.
//   new Date()                    → crate::RustTsDate::now()
//   new Date(text) / new Date(ms) → crate::RustTsDate::parse(&text) / ::from_time(ms)
//   new Date(2026, 11, 25)        → crate::RustTsDate::local(&[2026.0, 11.0, 25.0])
//   Date.now(), d.getTime()       → doubles; d.getFullYear(), d.getMonth()... → ints (0 when invalid)
//   d.toISOString()               → d.to_iso_string()
//   d.setDate(d.getDate() + 1)    → d.set_date(f64::from(d.get_date() + 1))
//   b - a, a < b                  → b.get_time() - a.get_time(), a.get_time() < b.get_time()
// console.log(d) and JSON show the ISO text, as Node.js does. `${d}` and String(d) give a
// text that names the time zone in the language of the system: they are refused.
// A Date is Copy in Rust and an object in JavaScript: a setter is allowed only where no
// other variable can see the date (a local `let` not copied before the setter).
import type { BinaryExpr, CallExpr, Expr, LetDecl, NewExpr } from "../ast.js";
import { fail, forEachExpr, type Ctx, type FnSig } from "./context.js";
import { emitLocaleText, isLocaleMethod, localeFails, localeReads, localeRuntime } from "./dateLocales.js";
import { ATOM, UNARY, emitExpr, inferType, rustStringLiteral, wrap } from "./expr.js";
import { isLiteralArithmetic } from "./numbers.js";
import { DATE, F64, I32, STRING, isFloat, isInt, isKnown, isString, type Ty } from "./types.js";

const GETTERS = new Map(Object.entries({
  getFullYear: "get_full_year", getMonth: "get_month", getDate: "get_date", getDay: "get_day",
  getHours: "get_hours", getMinutes: "get_minutes", getSeconds: "get_seconds", getMilliseconds: "get_milliseconds",
  getUTCFullYear: "get_utc_full_year", getUTCMonth: "get_utc_month", getUTCDate: "get_utc_date", getUTCDay: "get_utc_day",
  getUTCHours: "get_utc_hours", getUTCMinutes: "get_utc_minutes", getUTCSeconds: "get_utc_seconds",
  getUTCMilliseconds: "get_utc_milliseconds", getTimezoneOffset: "get_timezone_offset",
}));
/** Setters and the number of values they take; a setter of one value takes a double, the others a slice. */
const SETTERS = new Map<string, [string, number]>(Object.entries({
  setTime: ["set_time", 1], setMilliseconds: ["set_milliseconds", 1], setDate: ["set_date", 1],
  setUTCMilliseconds: ["set_utc_milliseconds", 1], setUTCDate: ["set_utc_date", 1],
  setFullYear: ["set_full_year", 3], setMonth: ["set_month", 2], setHours: ["set_hours", 4],
  setMinutes: ["set_minutes", 3], setSeconds: ["set_seconds", 2],
  setUTCFullYear: ["set_utc_full_year", 3], setUTCMonth: ["set_utc_month", 2], setUTCHours: ["set_utc_hours", 4],
  setUTCMinutes: ["set_utc_minutes", 3], setUTCSeconds: ["set_utc_seconds", 2],
}));
const TEXTS = new Map(Object.entries({ toISOString: "to_iso_string", toUTCString: "to_utc_string", toGMTString: "to_utc_string" }));
const LOCALIZED = new Set(["toString", "toDateString", "toTimeString", "toJSON"]);

export const isDate = (t: Ty) => t.name === DATE.name;

/** `new Date(...)`, unless the program declares its own Date. */
export function isDateNew(e: NewExpr, ctx: Ctx): boolean {
  return e.className === "Date" && ctx.unbound("Date");
}

/** `Date.now()`, `Date.UTC(...)`, `Date.parse(...)`. */
function staticMethod(e: CallExpr, ctx: Ctx): string | undefined {
  const c = e.callee;
  return c.kind === "MemberExpr" && c.object.kind === "Identifier" && c.object.name === "Date" && ctx.unbound("Date") ? c.property : undefined;
}

/** `d.getTime()`, `d.setDate(...)`: the method of a date. */
function dateMethod(e: CallExpr, ctx: Ctx): string | undefined {
  const c = e.callee;
  return c.kind === "MemberExpr" && isDate(inferType(c.object, ctx)) ? c.property : undefined;
}

/** `d.toLocaleString(language, options)`: what it reads, and whether it can throw (dateLocales.ts). */
export function localeCall(e: Expr, ctx: Ctx): { reads: Expr[]; fails: boolean } | undefined {
  if (e.kind !== "CallExpr" || e.callee.kind !== "MemberExpr" || !isLocaleMethod(e.callee.property) || !dateMethod(e, ctx)) return undefined;
  return { reads: localeReads(e), fails: localeFails(e) };
}

export function dateSig(e: CallExpr, ctx: Ctx): FnSig | undefined {
  if (staticMethod(e, ctx)) return { params: [], ret: F64 };
  const method = dateMethod(e, ctx);
  if (!method) return undefined;
  if (method === "getTime" || method === "valueOf" || SETTERS.get(method)) return { params: [], ret: F64 };
  if (GETTERS.get(method)) return { params: [], ret: I32 };
  return TEXTS.get(method) || isLocaleMethod(method) ? { params: [], ret: STRING } : undefined;
}

/** A setter needs its date mutable (ownership.ts). */
export function dateSetter(recv: Ty, property: string): boolean {
  return isDate(recv) && SETTERS.has(property);
}

/** A number as a double: literals are written as doubles, ints are converted. */
function double(x: Expr, ctx: Ctx): string {
  const t = inferType(x, ctx);
  if (isLiteralArithmetic(x) || isFloat(t)) return t.name === "f32" && !isLiteralArithmetic(x) ? `f64::from(${emitExpr(x, ctx)})` : emitExpr(x, ctx, F64);
  if (isInt(t)) return ["i64", "u64", "isize", "usize", "i128", "u128"].includes(t.name) ? `${wrap(x, ctx, UNARY)} as f64` : `f64::from(${emitExpr(x, ctx)})`;
  if (t.name === "Option") return fail("a date part cannot be undefined", x.pos, "give a default value with ??");
  return fail(`expected a number, found \`${isKnown(t) ? t.name : "an unknown type"}\``, x.pos);
}

function text(x: Expr, ctx: Ctx): string {
  if (x.kind === "Literal") return rustStringLiteral(String(x.value));
  // A string parameter already is a &str.
  if (x.kind === "Identifier" && ctx.lookup(x.name)?.mode === "ref") return emitExpr(x, ctx);
  return "&" + wrap(x, ctx, UNARY);
}

export function emitDateNew(e: NewExpr, ctx: Ctx): string {
  const args = e.args;
  if (!args.length) return "crate::RustTsDate::now()";
  if (args.length > 7) fail("new Date takes at most 7 values", e.pos, "new Date(year, month, day, hours, minutes, seconds, ms)");
  if (args.length > 1) return `crate::RustTsDate::local(&[${args.map(x => double(x, ctx)).join(", ")}])`;
  const value = args[0]!;
  const t = inferType(value, ctx);
  // new Date(d): a copy of the date.
  if (isDate(t)) return emitExpr(value, ctx);
  if (isString(t)) return `crate::RustTsDate::parse(${text(value, ctx)})`;
  if (t.name === "Option") fail("new Date of an optional value", value.pos, "give a default value with ??, or test it first");
  return `crate::RustTsDate::from_time(${double(value, ctx)})`;
}

export function emitDateCall(e: CallExpr, ctx: Ctx): string | undefined {
  const c = e.callee;
  // String(d): the text of toString, in the language of the system.
  if (c.kind === "Identifier" && c.name === "String" && ctx.unbound("String") && e.args[0] && isDate(inferType(e.args[0], ctx)))
    refuseDateText(e.args[0]);
  const fn = staticMethod(e, ctx);
  if (fn) {
    if (fn === "now") {
      if (e.args.length) fail("Date.now() takes no arguments", e.pos);
      return "crate::RustTsDate::now().get_time()";
    }
    if (fn === "parse") {
      const [value] = e.args;
      if (!value || e.args.length !== 1 || !isString(inferType(value, ctx))) fail("Date.parse expects one string", e.pos);
      return `crate::RustTsDate::parse(${text(value, ctx)}).get_time()`;
    }
    if (fn === "UTC") {
      if (!e.args.length || e.args.length > 7) fail("Date.UTC takes 1 to 7 values", e.pos, "Date.UTC(year, month, day, hours, minutes, seconds, ms)");
      return `crate::RustTsDate::utc(&[${e.args.map(x => double(x, ctx)).join(", ")}])`;
    }
    return fail(`Date.${fn} is not supported`, e.pos, "Date.now(), Date.parse(text) or Date.UTC(year, month, ...)");
  }
  const method = dateMethod(e, ctx);
  if (!method || c.kind !== "MemberExpr") return undefined;
  const recv = wrap(c.object, ctx, ATOM);
  if (isLocaleMethod(method)) return emitLocaleText(e, recv, method, ctx);
  if (method === "getTime" || method === "valueOf" || GETTERS.get(method) || TEXTS.get(method)) {
    if (e.args.length) fail(`${method}() takes no arguments`, e.pos);
    return `${recv}.${method === "getTime" || method === "valueOf" ? "get_time" : GETTERS.get(method) ?? TEXTS.get(method)}()`;
  }
  const setter = SETTERS.get(method);
  if (setter) {
    const [name, most] = setter;
    if (!e.args.length || e.args.length > most) fail(`${method} takes ${most === 1 ? "one value" : `1 to ${most} values`}`, e.pos);
    checkSetter(c.object, method, ctx);
    const values = e.args.map(x => double(x, ctx));
    return `${recv}.${name}(${most === 1 ? values[0] : `&[${values.join(", ")}]`})`;
  }
  if (method === "toString" || method === "toDateString" || method === "toTimeString") refuseDateText(c.object);
  if (LOCALIZED.has(method))
    fail(`${method} is not supported yet`, c.pos, method === "toJSON" ? "d.toISOString()" : "format the parts yourself, or use d.toISOString()");
  return fail(`\`Date\` has no method \`${method}\``, c.pos);
}

/**
 * A setter changes the date that every variable holding it sees in JavaScript; in Rust a
 * date is copied. A local `let` is accepted when no copy of it is taken before the
 * setter, nor in a loop that also runs the setter.
 */
function checkSetter(target: Expr, method: string, ctx: Ctx): void {
  const hint = "copy it into a local variable first: let d = new Date(value.getTime());";
  if (target.kind !== "Identifier") fail(`${method} on a field or a value: JavaScript would change the date for everyone who holds it`, target.pos, hint);
  const v = ctx.lookup(target.name);
  const decl = v?.decl as LetDecl | undefined;
  if (!v || decl?.kind !== "LetDecl") fail(`${method} on \`${target.name}\`: JavaScript would change the date of the caller`, target.pos, hint);
  if (!v.mutable) fail(`\`${method}()\` modifies \`${target.name}\`, which is a constant`, target.pos, `declare it with \`let ${target.name}\` instead of \`const\``);
  const after = ctx.following.get(decl);
  if (!after) return fail(`${method} on \`${target.name}\` here is not supported`, target.pos, hint);
  // Reading the date is not a copy: a method, an operation, new Date(d), printing it or JSON.stringify.
  const reads = new Set<Expr>();
  forEachExpr(after, x => {
    if (x.kind === "MemberExpr") reads.add(x.object);
    if (x.kind === "BinaryExpr") reads.add(x.left).add(x.right);
    if (x.kind === "NewExpr" && x.className === "Date") x.args.forEach(a => reads.add(a));
    if (x.kind === "CallExpr" && x.callee.kind === "MemberExpr" && x.callee.object.kind === "Identifier" &&
        ["console", "JSON"].includes(x.callee.object.name)) x.args.forEach(a => reads.add(a));
  });
  const copies: Expr[] = [];
  const setters: Expr[] = [];
  forEachExpr(after, x => {
    if (x.kind === "Identifier" && x.name === target.name && !reads.has(x)) copies.push(x);
    if (x.kind === "CallExpr" && x.callee.kind === "MemberExpr" && SETTERS.has(x.callee.property) && x.callee.object.kind === "Identifier" && x.callee.object.name === target.name)
      setters.push(x);
  });
  const loops: { pos: number; end: number }[] = [];
  const visitLoops = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    const n = node as { kind?: string; pos?: number; end?: number };
    if ((n.kind === "LoopStmt" || n.kind === "ForOfStmt") && typeof n.pos === "number") loops.push({ pos: n.pos, end: lastPos(node) });
    for (const value of Object.values(node)) visitLoops(value);
  };
  visitLoops(after);
  for (const copy of copies) for (const set of setters) {
    const together = loops.some(l => l.pos <= copy.pos && copy.pos <= l.end && l.pos <= set.pos && set.pos <= l.end);
    if (copy.pos < set.pos || together)
      fail(`\`${target.name}\` is copied and later changed by a setter: in JavaScript the copy would change too`, copy.pos,
        `copy the value instead: new Date(${target.name}.getTime())`);
  }
}

/** The last source position inside a node. */
function lastPos(node: unknown): number {
  let last = 0;
  const visit = (n: unknown): void => {
    if (!n || typeof n !== "object") return;
    const pos = (n as { pos?: unknown }).pos;
    if (typeof pos === "number" && pos > last) last = pos;
    for (const value of Object.values(n)) visit(value);
  };
  visit(node);
  return last;
}

/** `${d}`, `"at " + d`, String(d), d.toString(): the text of Node.js names the zone in the language of the system. */
export function refuseDateText(e: Expr): never {
  return fail("the text of a Date depends on the language of the system", e.pos, "use d.toISOString(), or print the date alone: console.log(d)");
}

/** `b - a`, `d.getTime() + 1000`...: a date in an arithmetic operation is its time, a double. */
export function dateArithmeticType(op: string, l: Ty, r: Ty): Ty | undefined {
  return (isDate(l) || isDate(r)) && ["+", "-", "*", "/", "%"].includes(op) ? F64 : undefined;
}

/** `b - a` → `b.get_time() - a.get_time()`, `a < b` → `a.get_time() < b.get_time()`. */
export function emitDateBinary(e: BinaryExpr, ctx: Ctx): string | undefined {
  const l = inferType(e.left, ctx), r = inferType(e.right, ctx);
  if (!isDate(l) && !isDate(r)) return undefined;
  if (["==", "!=", "===", "!=="].includes(e.op))
    fail(`${e.op} compares two Date objects, not their times`, e.pos, "compare the times: a.getTime() === b.getTime()");
  if (!["+", "-", "*", "/", "%", "<", ">", "<=", ">="].includes(e.op)) fail(`operator ${e.op} does not apply to a date`, e.pos);
  const p = ["*", "/", "%"].includes(e.op) ? 12 : ["+", "-"].includes(e.op) ? 11 : 6;
  const operand = (x: Expr, t: Ty, right: boolean) => {
    if (isDate(t)) return `${wrap(x, ctx, ATOM)}.get_time()`;
    // a - (b - c): the precedence of the operation decides the parentheses.
    if (t.name === "f64" || isLiteralArithmetic(x)) return wrap(x, ctx, right ? p + 1 : p, F64);
    return double(x, ctx);
  };
  return `${operand(e.left, l, false)} ${e.op} ${operand(e.right, r, true)}`;
}

/**
 * The runtime of the dates; `serde`: dates in JSON are their ISO text, or null when invalid;
 * `postgres`: dates in query parameters and in the columns of rows (P2-5b).
 */
export function dateRuntime(rust: string, serde: boolean, postgres = false): string | undefined {
  if (!rust.includes("RustTsDate") && !(postgres && /\.json_rows(?:_text_dates)?\(\)|postgres::Pg(?:Nullable)?Text/.test(rust))) return undefined;
  return DATE_RUNTIME + localeRuntime(rust) + (serde ? DATE_SERDE : "") + (postgres ? DATE_POSTGRES : "");
}

// A parameter is the instant itself, a timestamptz: PostgreSQL converts it for a timestamp or
// date column with the time zone of the server (pg sends the local time of the client).
// A column reads as pg reads it: timestamptz as the instant, timestamp and date as local time.
const DATE_POSTGRES = String.raw`
/// Milliseconds from 1970-01-01 to 2000-01-01, the epoch of PostgreSQL.
const PG_EPOCH: f64 = 946_684_800_000.0;
const TIMESTAMPTZ: u32 = 1184;
const TIMESTAMP: u32 = 1114;
const DATE: u32 = 1082;

impl sqlx::Type<sqlx::Postgres> for RustTsDate {
    fn type_info() -> sqlx::postgres::PgTypeInfo {
        sqlx::postgres::PgTypeInfo::with_oid(sqlx::postgres::types::Oid(TIMESTAMPTZ))
    }

    fn compatible(ty: &sqlx::postgres::PgTypeInfo) -> bool {
        matches!(ty.oid().map(|oid| oid.0), Some(TIMESTAMPTZ | TIMESTAMP | DATE))
    }
}

impl sqlx::Encode<'_, sqlx::Postgres> for RustTsDate {
    fn encode_by_ref(&self, buf: &mut sqlx::postgres::PgArgumentBuffer) -> Result<sqlx::encode::IsNull, sqlx::error::BoxDynError> {
        if self.time.is_nan() {
            return Err("invalid input syntax for type timestamp with time zone: \"Invalid Date\"".into());
        }
        let micros = (self.time - PG_EPOCH) as i64 * 1000;
        buf.extend_from_slice(&micros.to_be_bytes());
        Ok(sqlx::encode::IsNull::No)
    }
}

impl<'r> sqlx::Decode<'r, sqlx::Postgres> for RustTsDate {
    fn decode(value: sqlx::postgres::PgValueRef<'r>) -> Result<Self, sqlx::error::BoxDynError> {
        use sqlx::ValueRef;
        let oid = value.type_info().oid().map_or(0, |oid| oid.0);
        let time = match value.format() {
            sqlx::postgres::PgValueFormat::Binary => {
                let bytes = value.as_bytes()?;
                if oid == DATE {
                    let days = i32::from_be_bytes(bytes.try_into()?);
                    return Ok(RustTsDate { time: finite(days == i32::MAX || days == i32::MIN, || to_utc(PG_EPOCH + f64::from(days) * DAY)) });
                }
                let micros = i64::from_be_bytes(bytes.try_into()?);
                if micros == i64::MAX || micros == i64::MIN {
                    return Ok(RustTsDate { time: f64::NAN });
                }
                PG_EPOCH + (micros as f64 / 1000.0).floor()
            }
            sqlx::postgres::PgValueFormat::Text => {
                let text = value.as_str()?;
                // "2026-12-26 10:00:00.123456+01": the offset of PostgreSQL may lack its minutes.
                let at = text.rfind(['+', '-']).filter(|&at| at > 10 && text.len() - at == 3);
                let text = at.map_or_else(|| String::from(text), |_| format!("{text}:00"));
                let time = parse(&text).unwrap_or(f64::NAN);
                // A timestamp without zone reads as local time, which parse gives for a time only.
                return Ok(RustTsDate { time: clip(if oid == DATE && time.is_finite() { to_utc(time) } else { time }) });
            }
        };
        // A timestamp without zone is the local time of the client, as pg reads it.
        Ok(RustTsDate { time: clip(if oid == TIMESTAMP { to_utc(time) } else { time }) })
    }
}

fn finite(infinite: bool, time: impl FnOnce() -> f64) -> f64 {
    if infinite { f64::NAN } else { clip(time()) }
}
`;

const DATE_SERDE = String.raw`
impl serde::Serialize for RustTsDate {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        if self.time.is_nan() {
            serializer.serialize_none()
        } else {
            serializer.serialize_str(&self.to_iso_string())
        }
    }
}
`;

const DATE_RUNTIME = String.raw`use std::fmt;

/// A Date of JavaScript: milliseconds since 1970-01-01 UTC, NaN when the date is invalid.
#[derive(Clone, Copy, PartialEq, PartialOrd)]
pub struct RustTsDate {
    time: f64,
}

const DAY: f64 = 86_400_000.0;

/// The parts of a date: year, month (0 to 11), day of the month, hours, minutes, seconds, milliseconds.
type Parts = [f64; 7];

#[allow(dead_code)]
impl RustTsDate {
    pub fn now() -> RustTsDate {
        let time = match std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH) {
            Ok(elapsed) => elapsed.as_millis() as f64,
            Err(before) => -(before.duration().as_millis() as f64),
        };
        RustTsDate { time }
    }

    pub fn from_time(time: f64) -> RustTsDate {
        RustTsDate { time: clip(time) }
    }

    /// new Date(text), Date.parse(text): the ISO formats of JavaScript, Invalid Date otherwise.
    pub fn parse(text: &str) -> RustTsDate {
        RustTsDate { time: parse(text).map_or(f64::NAN, clip) }
    }

    /// new Date(year, month, ...) in local time.
    pub fn local(values: &[f64]) -> RustTsDate {
        RustTsDate { time: clip(to_utc(compose(&with_defaults(values)))) }
    }

    /// Date.UTC(year, month, ...).
    pub fn utc(values: &[f64]) -> f64 {
        clip(compose(&with_defaults(values)))
    }

    pub fn get_time(&self) -> f64 {
        self.time
    }

    pub fn get_full_year(&self) -> i32 { self.part(true, 0) }
    pub fn get_month(&self) -> i32 { self.part(true, 1) }
    pub fn get_date(&self) -> i32 { self.part(true, 2) }
    pub fn get_hours(&self) -> i32 { self.part(true, 3) }
    pub fn get_minutes(&self) -> i32 { self.part(true, 4) }
    pub fn get_seconds(&self) -> i32 { self.part(true, 5) }
    pub fn get_milliseconds(&self) -> i32 { self.part(true, 6) }
    pub fn get_day(&self) -> i32 { self.week_day(true) }
    pub fn get_utc_full_year(&self) -> i32 { self.part(false, 0) }
    pub fn get_utc_month(&self) -> i32 { self.part(false, 1) }
    pub fn get_utc_date(&self) -> i32 { self.part(false, 2) }
    pub fn get_utc_hours(&self) -> i32 { self.part(false, 3) }
    pub fn get_utc_minutes(&self) -> i32 { self.part(false, 4) }
    pub fn get_utc_seconds(&self) -> i32 { self.part(false, 5) }
    pub fn get_utc_milliseconds(&self) -> i32 { self.part(false, 6) }
    pub fn get_utc_day(&self) -> i32 { self.week_day(false) }

    /// Minutes from local time to UTC: -60 one hour east of UTC.
    pub fn get_timezone_offset(&self) -> i32 {
        if self.time.is_nan() { 0 } else { (-offset(self.time) / 60_000.0) as i32 }
    }

    pub fn set_time(&mut self, time: f64) -> f64 {
        self.time = clip(time);
        self.time
    }

    pub fn set_full_year(&mut self, values: &[f64]) -> f64 { self.set(true, 0, values) }
    pub fn set_month(&mut self, values: &[f64]) -> f64 { self.set(true, 1, values) }
    pub fn set_date(&mut self, date: f64) -> f64 { self.set(true, 2, &[date]) }
    pub fn set_hours(&mut self, values: &[f64]) -> f64 { self.set(true, 3, values) }
    pub fn set_minutes(&mut self, values: &[f64]) -> f64 { self.set(true, 4, values) }
    pub fn set_seconds(&mut self, values: &[f64]) -> f64 { self.set(true, 5, values) }
    pub fn set_milliseconds(&mut self, ms: f64) -> f64 { self.set(true, 6, &[ms]) }
    pub fn set_utc_full_year(&mut self, values: &[f64]) -> f64 { self.set(false, 0, values) }
    pub fn set_utc_month(&mut self, values: &[f64]) -> f64 { self.set(false, 1, values) }
    pub fn set_utc_date(&mut self, date: f64) -> f64 { self.set(false, 2, &[date]) }
    pub fn set_utc_hours(&mut self, values: &[f64]) -> f64 { self.set(false, 3, values) }
    pub fn set_utc_minutes(&mut self, values: &[f64]) -> f64 { self.set(false, 4, values) }
    pub fn set_utc_seconds(&mut self, values: &[f64]) -> f64 { self.set(false, 5, values) }
    pub fn set_utc_milliseconds(&mut self, ms: f64) -> f64 { self.set(false, 6, &[ms]) }

    /// "2026-12-26T10:00:00.000Z"; a RangeError for an invalid date, as in JavaScript.
    pub fn to_iso_string(&self) -> String {
        if self.time.is_nan() {
            panic!("RangeError: Invalid time value");
        }
        let p = decompose(self.time);
        let year = p[0] as i64;
        let year = if (0..=9999).contains(&year) {
            format!("{year:04}")
        } else if year < 0 {
            format!("-{:06}", -year)
        } else {
            format!("+{year:06}")
        };
        format!("{year}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z", p[1] as i64 + 1, p[2] as i64, p[3] as i64, p[4] as i64, p[5] as i64, p[6] as i64)
    }

    /// "Sat, 26 Dec 2026 10:00:00 GMT".
    pub fn to_utc_string(&self) -> String {
        if self.time.is_nan() {
            return String::from("Invalid Date");
        }
        const DAYS: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
        const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
        let p = decompose(self.time);
        let year = p[0] as i64;
        let year = if year < 0 { format!("-{:04}", -year) } else { format!("{year:04}") };
        format!("{}, {:02} {} {year} {:02}:{:02}:{:02} GMT", DAYS[self.week_day(false) as usize], p[2] as i64, MONTHS[p[1] as usize],
            p[3] as i64, p[4] as i64, p[5] as i64)
    }

    fn parts(&self, local: bool) -> Option<Parts> {
        if self.time.is_nan() {
            return None;
        }
        Some(decompose(if local { self.time + offset(self.time) } else { self.time }))
    }

    /// A part as an int; 0 for an invalid date (JavaScript gives NaN).
    fn part(&self, local: bool, index: usize) -> i32 {
        self.parts(local).map_or(0, |p| p[index] as i32)
    }

    fn week_day(&self, local: bool) -> i32 {
        if self.time.is_nan() {
            return 0;
        }
        let time = if local { self.time + offset(self.time) } else { self.time };
        ((time / DAY).floor() + 4.0).rem_euclid(7.0) as i32
    }

    /// Replaces the parts from first on, as the setters of JavaScript do.
    fn set(&mut self, local: bool, first: usize, values: &[f64]) -> f64 {
        // setFullYear starts from 1970 for an invalid date; the other setters keep it invalid.
        let mut parts = match self.parts(local) {
            Some(parts) => parts,
            None if first == 0 => decompose(0.0),
            None => return self.time,
        };
        for (part, value) in parts[first..].iter_mut().zip(values) {
            *part = *value;
        }
        let time = compose(&parts);
        self.time = clip(if local { to_utc(time) } else { time });
        self.time
    }
}

/// console.log(d) shows the ISO text, as Node.js does.
impl fmt::Display for RustTsDate {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.time.is_nan() { f.write_str("Invalid Date") } else { f.write_str(&self.to_iso_string()) }
    }
}

impl fmt::Debug for RustTsDate {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Display::fmt(self, f)
    }
}

/// TimeClip: whole milliseconds within 100 million days of 1970, NaN otherwise.
fn clip(time: f64) -> f64 {
    if time.is_finite() && time.abs() <= 8.64e15 { time.trunc() + 0.0 } else { f64::NAN }
}

fn with_defaults(values: &[f64]) -> Parts {
    let mut parts: Parts = [1970.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0];
    for (part, value) in parts.iter_mut().zip(values) {
        *part = *value;
    }
    // new Date(99, 0) is in 1999.
    let year = parts[0].trunc();
    if (0.0..=99.0).contains(&year) {
        parts[0] = 1900.0 + year;
    }
    parts
}

/// MakeDay: the day number of a year, a month and a day, which may overflow (month 12 is January).
fn make_day(year: f64, month: f64, date: f64) -> f64 {
    if !(year.is_finite() && month.is_finite() && date.is_finite()) {
        return f64::NAN;
    }
    let year = year.trunc() + (month.trunc() / 12.0).floor();
    if year.abs() > 400_000.0 {
        return f64::NAN;
    }
    let month = month.trunc().rem_euclid(12.0);
    days_from_civil(year as i64, month as i64 + 1, 1) as f64 + date.trunc() - 1.0
}

fn make_time(hours: f64, minutes: f64, seconds: f64, ms: f64) -> f64 {
    if !(hours.is_finite() && minutes.is_finite() && seconds.is_finite() && ms.is_finite()) {
        return f64::NAN;
    }
    hours.trunc() * 3_600_000.0 + minutes.trunc() * 60_000.0 + seconds.trunc() * 1000.0 + ms.trunc()
}

fn compose(p: &Parts) -> f64 {
    let time = make_day(p[0], p[1], p[2]) * DAY + make_time(p[3], p[4], p[5], p[6]);
    if time.is_finite() { time } else { f64::NAN }
}

fn decompose(time: f64) -> Parts {
    let days = (time / DAY).floor();
    let (year, month, day) = civil_from_days(days as i64);
    let ms = time - days * DAY;
    [year as f64, (month - 1) as f64, day as f64, (ms / 3_600_000.0).floor(), (ms / 60_000.0).floor() % 60.0,
        (ms / 1000.0).floor() % 60.0, ms % 1000.0]
}

/// Days since 1970-01-01 of a date of the proleptic Gregorian calendar (month 1 to 12).
fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let year_of_era = year - era * 400;
    let day_of_year = (153 * ((month + 9) % 12) + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    era * 146_097 + day_of_era - 719_468
}

pub(crate) fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let days = days + 719_468;
    let era = days.div_euclid(146_097);
    let day_of_era = days - era * 146_097;
    let year_of_era = (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let shifted = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * shifted + 2) / 5 + 1;
    let month = if shifted < 10 { shifted + 3 } else { shifted - 9 };
    (year_of_era + era * 400 + i64::from(month <= 2), month, day)
}

/// The offset of local time from UTC at an instant, in milliseconds.
fn offset(utc: f64) -> f64 {
    if utc.is_finite() { zone::offset(utc) } else { 0.0 }
}

/// The instant of a local time. A time skipped by a change to summer time reads with the
/// offset before the change; a time repeated in autumn is the first one, as in JavaScript.
fn to_utc(local: f64) -> f64 {
    if !local.is_finite() {
        return f64::NAN;
    }
    let (before, after) = (offset(local - DAY), offset(local + DAY));
    let (early, late) = (local - before, local - after);
    match (offset(early) == before, offset(late) == after) {
        (true, true) => early.min(late),
        (false, true) => late,
        _ => early,
    }
}

/// Parses the date time string format of ECMAScript as Node.js does: a date alone is UTC,
/// a date and a time without offset are local time.
fn parse(text: &str) -> Option<f64> {
    let s = text.as_bytes();
    let digits = |p: &mut usize, n: usize| -> Option<f64> {
        let part = s.get(*p..*p + n)?;
        if !part.iter().all(u8::is_ascii_digit) {
            return None;
        }
        *p += n;
        Some(part.iter().fold(0.0, |value, d| value * 10.0 + f64::from(d - b'0')))
    };
    let mut p = 0;
    let year = match s.first()? {
        sign @ (b'+' | b'-') => {
            p = 1;
            let year = digits(&mut p, 6)?;
            if *sign == b'-' && year == 0.0 {
                return None;
            }
            if *sign == b'-' { -year } else { year }
        }
        _ => digits(&mut p, 4)?,
    };
    let (mut month, mut day) = (1.0, 1.0);
    if s.get(p) == Some(&b'-') {
        p += 1;
        month = digits(&mut p, 2)?;
        if s.get(p) == Some(&b'-') {
            p += 1;
            day = digits(&mut p, 2)?;
        }
    }
    if !(1.0..=12.0).contains(&month) || !(1.0..=31.0).contains(&day) {
        return None;
    }
    let date = make_day(year, month - 1.0, day) * DAY;
    if p == s.len() {
        return Some(date);
    }
    if !matches!(s[p], b'T' | b't' | b' ') {
        return None;
    }
    p += 1;
    let hours = digits(&mut p, 2)?;
    if s.get(p) != Some(&b':') {
        return None;
    }
    p += 1;
    let minutes = digits(&mut p, 2)?;
    let (mut seconds, mut ms) = (0.0, 0.0);
    if s.get(p) == Some(&b':') {
        p += 1;
        seconds = digits(&mut p, 2)?;
        if s.get(p) == Some(&b'.') {
            p += 1;
            let n = s[p..].iter().take_while(|c| c.is_ascii_digit()).count();
            let mut q = p;
            ms = digits(&mut q, n.clamp(1, 3))? * 10f64.powi(3 - n.min(3) as i32);
            p += n;
        }
    }
    if hours > 24.0 || minutes > 59.0 || seconds > 59.0 || (hours == 24.0 && (minutes > 0.0 || seconds > 0.0 || ms > 0.0)) {
        return None;
    }
    let time = date + make_time(hours, minutes, seconds, ms);
    match s.get(p) {
        None => Some(to_utc(time)),
        Some(b'Z' | b'z') if p + 1 == s.len() => Some(time),
        Some(&sign @ (b'+' | b'-')) => {
            p += 1;
            let h = digits(&mut p, 2)?;
            if s.get(p) == Some(&b':') {
                p += 1;
            }
            let m = digits(&mut p, 2)?;
            if p != s.len() || h > 23.0 || m > 59.0 {
                return None;
            }
            let shift = (h * 60.0 + m) * 60_000.0;
            Some(if sign == b'+' { time - shift } else { time + shift })
        }
        _ => None,
    }
}

/// Windows: the time zone of the system, with its rules for each year, as Node.js uses it.
#[cfg(windows)]
mod zone {
    use std::sync::OnceLock;

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    #[allow(dead_code)]
    struct SystemTime {
        year: u16,
        month: u16,
        day_of_week: u16,
        day: u16,
        hour: u16,
        minute: u16,
        second: u16,
        milliseconds: u16,
    }

    /// DYNAMIC_TIME_ZONE_INFORMATION.
    #[repr(C)]
    #[allow(dead_code)]
    struct TimeZone {
        bias: i32,
        standard_name: [u16; 32],
        standard_date: SystemTime,
        standard_bias: i32,
        daylight_name: [u16; 32],
        daylight_date: SystemTime,
        daylight_bias: i32,
        key_name: [u16; 128],
        dynamic_daylight_time_disabled: u8,
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetDynamicTimeZoneInformation(zone: *mut TimeZone) -> u32;
        fn SystemTimeToTzSpecificLocalTimeEx(zone: *const TimeZone, utc: *const SystemTime, local: *mut SystemTime) -> i32;
    }

    fn zone() -> &'static TimeZone {
        static ZONE: OnceLock<TimeZone> = OnceLock::new();
        ZONE.get_or_init(|| {
            let mut zone = TimeZone {
                bias: 0,
                standard_name: [0; 32],
                standard_date: SystemTime::default(),
                standard_bias: 0,
                daylight_name: [0; 32],
                daylight_date: SystemTime::default(),
                daylight_bias: 0,
                key_name: [0; 128],
                dynamic_daylight_time_disabled: 0,
            };
            // SAFETY: the function fills the structure it is given.
            unsafe { GetDynamicTimeZoneInformation(&mut zone) };
            zone
        })
    }

    pub fn offset(utc: f64) -> f64 {
        // SYSTEMTIME counts the years 1601 to 30827: beyond, the rules of the nearest year.
        let p = super::decompose(utc);
        let year = p[0].clamp(1601.0, 30827.0);
        let day = if year != p[0] && p[1] == 1.0 && p[2] == 29.0 { 28.0 } else { p[2] };
        let at = SystemTime {
            year: year as u16,
            month: p[1] as u16 + 1,
            day_of_week: 0,
            day: day as u16,
            hour: p[3] as u16,
            minute: p[4] as u16,
            second: p[5] as u16,
            milliseconds: p[6] as u16,
        };
        let mut local = SystemTime::default();
        // SAFETY: the three pointers are valid during the call.
        if unsafe { SystemTimeToTzSpecificLocalTimeEx(zone(), &at, &mut local) } == 0 {
            return -f64::from(zone().bias) * 60_000.0;
        }
        let time = |t: &SystemTime| super::compose(&[f64::from(t.year), f64::from(t.month) - 1.0, f64::from(t.day), f64::from(t.hour),
            f64::from(t.minute), f64::from(t.second), f64::from(t.milliseconds)]);
        time(&local) - time(&at)
    }
}

/// Unix: the zone named by TZ (a file of the zoneinfo folder, or a POSIX rule), else /etc/localtime.
#[cfg(unix)]
mod zone {
    use std::sync::OnceLock;

    pub fn offset(utc: f64) -> f64 {
        static ZONE: OnceLock<Zone> = OnceLock::new();
        f64::from(ZONE.get_or_init(load).offset((utc / 1000.0).floor() as i64)) * 1000.0
    }

    /// The offsets of a zone in seconds east of UTC: its transitions, then a rule for the later years.
    pub struct Zone {
        times: Vec<i64>,
        offsets: Vec<i32>,
        initial: i32,
        rule: Option<Rule>,
    }

    pub struct Rule {
        standard: i32,
        summer: Option<(i32, Change, Change)>,
    }

    pub struct Change {
        day: Day,
        time: i64,
    }

    enum Day {
        /// Jn: the day of the year from 1 to 365, February 29 not counted.
        Julian(i64),
        /// n: the day of the year from 0 to 365.
        Zero(i64),
        /// Mm.w.d: the day d (0 is Sunday) of the week w (5 is the last) of the month m.
        Month(i64, i64, i64),
    }

    pub fn load() -> Zone {
        let utc = || Zone { times: Vec::new(), offsets: Vec::new(), initial: 0, rule: None };
        let Ok(tz) = std::env::var("TZ") else {
            return std::fs::read("/etc/localtime").ok().and_then(|data| parse(&data)).unwrap_or_else(utc);
        };
        let name = tz.strip_prefix(':').unwrap_or(&tz);
        if name.is_empty() {
            return utc();
        }
        let path = if name.starts_with('/') {
            std::path::PathBuf::from(name)
        } else {
            std::path::PathBuf::from(std::env::var("TZDIR").unwrap_or_else(|_| String::from("/usr/share/zoneinfo"))).join(name)
        };
        if let Some(zone) = std::fs::read(path).ok().and_then(|data| parse(&data)) {
            return zone;
        }
        match parse_rule(name) {
            Some(rule) => Zone { initial: rule.standard, rule: Some(rule), ..utc() },
            None => utc(),
        }
    }

    impl Zone {
        fn offset(&self, time: i64) -> i32 {
            let n = self.times.partition_point(|&t| t <= time);
            if n == self.times.len() {
                if let Some(rule) = &self.rule {
                    return rule.offset(time);
                }
            }
            if n == 0 { self.initial } else { self.offsets[n - 1] }
        }
    }

    /// A TZif file (RFC 8536): the 64-bit data of version 2 and later, with its POSIX rule.
    pub fn parse(data: &[u8]) -> Option<Zone> {
        let counts = |at: usize| -> Option<[usize; 6]> {
            if data.get(at..at + 4)? != b"TZif" {
                return None;
            }
            let mut counts = [0; 6];
            for (i, count) in counts.iter_mut().enumerate() {
                *count = u32::from_be_bytes(data.get(at + 20 + 4 * i..at + 24 + 4 * i)?.try_into().ok()?) as usize;
            }
            Some(counts)
        };
        // isutcnt, isstdcnt, leapcnt, timecnt, typecnt, charcnt
        let mut c = counts(0)?;
        let wide = *data.get(4)? >= b'2';
        let mut p = 44;
        if wide {
            p += c[3] * 5 + c[4] * 6 + c[5] + c[2] * 8 + c[1] + c[0];
            c = counts(p)?;
            p += 44;
        }
        let size = if wide { 8 } else { 4 };
        let mut times = Vec::with_capacity(c[3]);
        for _ in 0..c[3] {
            let bytes = data.get(p..p + size)?;
            times.push(if wide { i64::from_be_bytes(bytes.try_into().ok()?) } else { i64::from(i32::from_be_bytes(bytes.try_into().ok()?)) });
            p += size;
        }
        let indices = data.get(p..p + c[3])?;
        p += c[3];
        let mut types = Vec::with_capacity(c[4]);
        for _ in 0..c[4] {
            types.push(i32::from_be_bytes(data.get(p..p + 4)?.try_into().ok()?));
            p += 6;
        }
        let offsets = indices.iter().map(|&i| types.get(usize::from(i)).copied()).collect::<Option<Vec<_>>>()?;
        p += c[5] + c[2] * (size + 4) + c[1] + c[0];
        let rule = if wide {
            let footer = std::str::from_utf8(data.get(p..)?).ok()?;
            footer.strip_prefix('\n').and_then(|rest| rest.split('\n').next()).and_then(parse_rule)
        } else {
            None
        };
        Some(Zone { times, offsets, initial: *types.first()?, rule })
    }

    /// A POSIX TZ rule: "CET-1CEST,M3.5.0,M10.5.0/3", "<-03>3", "UTC0".
    pub fn parse_rule(text: &str) -> Option<Rule> {
        let mut s = text.as_bytes();
        name(&mut s)?;
        let standard = -clock(&mut s)?;
        if s.is_empty() {
            return Some(Rule { standard, summer: None });
        }
        name(&mut s)?;
        let summer = if s.first() == Some(&b',') { standard + 3600 } else { -clock(&mut s)? };
        s = s.strip_prefix(b",")?;
        let start = change(&mut s)?;
        s = s.strip_prefix(b",")?;
        let end = change(&mut s)?;
        if !s.is_empty() {
            return None;
        }
        Some(Rule { standard, summer: Some((summer, start, end)) })
    }

    fn name(s: &mut &[u8]) -> Option<()> {
        if s.first() == Some(&b'<') {
            let end = s.iter().position(|&c| c == b'>')?;
            *s = &s[end + 1..];
            return Some(());
        }
        let n = s.iter().take_while(|c| c.is_ascii_alphabetic()).count();
        if n < 3 {
            return None;
        }
        *s = &s[n..];
        Some(())
    }

    fn number(s: &mut &[u8]) -> Option<i64> {
        let n = s.iter().take_while(|c| c.is_ascii_digit()).count();
        let value = std::str::from_utf8(&s[..n]).ok()?.parse().ok()?;
        *s = &s[n..];
        Some(value)
    }

    /// [+-]hh[:mm[:ss]], in seconds.
    fn clock(s: &mut &[u8]) -> Option<i32> {
        let sign = match s.first() {
            Some(b'-') => -1,
            _ => 1,
        };
        if matches!(s.first(), Some(b'-' | b'+')) {
            *s = &s[1..];
        }
        let mut total = number(s)? * 3600;
        for unit in [60, 1] {
            let Some(rest) = s.strip_prefix(b":") else { break };
            *s = rest;
            total += number(s)? * unit;
        }
        Some(sign * i32::try_from(total).ok()?)
    }

    fn change(s: &mut &[u8]) -> Option<Change> {
        let day = match s.first()? {
            b'M' => {
                *s = &s[1..];
                let month = number(s)?;
                *s = s.strip_prefix(b".")?;
                let week = number(s)?;
                *s = s.strip_prefix(b".")?;
                Day::Month(month, week, number(s)?)
            }
            b'J' => {
                *s = &s[1..];
                Day::Julian(number(s)?)
            }
            _ => Day::Zero(number(s)?),
        };
        let time = match s.strip_prefix(b"/") {
            Some(rest) => {
                *s = rest;
                i64::from(clock(s)?)
            }
            None => 7200,
        };
        Some(Change { day, time })
    }

    impl Rule {
        fn offset(&self, time: i64) -> i32 {
            let Some((summer, start, end)) = &self.summer else { return self.standard };
            let year = super::civil_from_days((time + i64::from(self.standard)).div_euclid(86_400)).0;
            let begins = start.local(year) - i64::from(self.standard);
            let ends = end.local(year) - i64::from(*summer);
            let inside = if begins < ends { begins <= time && time < ends } else { time < ends || begins <= time };
            if inside { *summer } else { self.standard }
        }
    }

    impl Change {
        /// The local time of the change in a year, in seconds since 1970.
        fn local(&self, year: i64) -> i64 {
            let first = super::days_from_civil(year, 1, 1);
            let leap = super::days_from_civil(year, 3, 1) - super::days_from_civil(year, 2, 1) == 29;
            let day = match self.day {
                Day::Julian(n) => first + n - 1 + i64::from(leap && n >= 60),
                Day::Zero(n) => first + n,
                Day::Month(month, week, weekday) => {
                    let start = super::days_from_civil(year, month, 1);
                    let next = if month == 12 { super::days_from_civil(year + 1, 1, 1) } else { super::days_from_civil(year, month + 1, 1) };
                    let mut day = start + (weekday - (start + 4).rem_euclid(7)).rem_euclid(7) + (week - 1) * 7;
                    while day >= next {
                        day -= 7;
                    }
                    day
                }
            };
            day * 86_400 + self.time
        }
    }
}

/// Other systems: UTC.
#[cfg(not(any(windows, unix)))]
mod zone {
    pub fn offset(_utc: f64) -> f64 {
        0.0
    }
}
`;
