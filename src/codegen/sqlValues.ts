// Arrays of SQL parameters of several types, sent as pg sends them. pg (Node.js) turns each value
// into text (prepareValue: `String(n)`, "true", the local time of a Date, null for undefined) and
// sends it with an unknown type: PostgreSQL gives it the type the query needs, so `WHERE id = $1`
// accepts "5" and `LIMIT $1` accepts 100 from Number.parseInt. SQLx sends every parameter in binary
// with a declared type, so the runtime writes the values into the SQL instead, as escaped literals
// of unknown type (`'5'`, ` E'a\\b'`, NULL), which PostgreSQL types the same way. `$n` is found as
// the scanner of PostgreSQL finds it: not in strings, quoted identifiers, comments or dollar quotes.
// The statement is unnamed and single, as pg runs it; the rows come back as for any other query.
//   let params: (string | int | boolean | undefined)[] = [];
//   params.push(`%${search}%`);              → params.push(crate::RustTsPgValue::from(format!("%{search}%")));
//   await pool.query(sql, params)            → crate::RustTsPgResult::collect_values(&*(sql), &(params), &pool).await

import type { Expr } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { emitOwned, inferType } from "./expr.js";
import { DATE, PG_VALUE, isNumeric, isString, renderType, type Ty } from "./types.js";

/** `Vec<crate::RustTsPgValue>`: an array of SQL parameters of several types. */
export const isSqlValues = (t: Ty): boolean => t.name === "Vec" && t.args[0]?.name === PG_VALUE.name;

const isUndefined = (e: Expr) => e.kind === "Identifier" && (e.name === "undefined" || e.name === "None");

/** A value where an SQL parameter of several types is expected: its text as pg makes it, or NULL. */
export function emitSqlValue(e: Expr, ctx: Ctx): string {
  if (isUndefined(e) && !ctx.lookup((e as { name: string }).name)) return "crate::RustTsPgValue::NULL";
  const t = inferType(e, ctx);
  const value = t.name === "Option" ? t.args[0] : t;
  if (!value || !(isString(value) || isNumeric(value) || value.name === "bool" || value.name === DATE.name || value.name === PG_VALUE.name))
    fail(`an SQL parameter is a string, a number, a boolean, a Date or undefined, not \`${renderType(t)}\``, e.pos,
      "pg sends other values as JSON text: convert the value first, e.g. String(x)");
  return `crate::RustTsPgValue::from(${emitOwned(e, ctx, t)})`;
}

/** `await pool.query(sql, params)` with an array of values of several types. */
export function emitSqlValuesQuery(text: string, array: string, executor: string): string {
  return `crate::RustTsPgResult::collect_values(${text}, &(${array}), ${executor}).await`;
}

/** The runtime of the arrays of SQL values, in the pg module; a Date converts when the program has dates. */
export function sqlValuesRuntime(rust: string): string {
  if (!rust.includes("RustTsPgValue")) return "";
  return SQL_VALUES + (rust.includes("RustTsDate") ? SQL_DATES : "");
}

const SQL_VALUES = String.raw`
/// A parameter of a computed query, as pg sends it: the text of the value, or NULL.
#[allow(dead_code)]
#[derive(Clone, Debug)]
pub struct RustTsPgValue(Option<String>);

#[allow(dead_code)]
impl RustTsPgValue {
    pub const NULL: Self = Self(None);
}

impl From<String> for RustTsPgValue {
    fn from(text: String) -> Self { Self(Some(text)) }
}

impl From<&str> for RustTsPgValue {
    fn from(text: &str) -> Self { Self(Some(text.to_owned())) }
}

impl From<i32> for RustTsPgValue {
    fn from(n: i32) -> Self { Self(Some(n.to_string())) }
}

impl From<i64> for RustTsPgValue {
    fn from(n: i64) -> Self { Self(Some(n.to_string())) }
}

impl From<i16> for RustTsPgValue {
    fn from(n: i16) -> Self { Self(Some(n.to_string())) }
}

impl From<u8> for RustTsPgValue {
    fn from(n: u8) -> Self { Self(Some(n.to_string())) }
}

impl From<f64> for RustTsPgValue {
    fn from(n: f64) -> Self { Self(Some(pg_number_text(n))) }
}

impl From<f32> for RustTsPgValue {
    fn from(n: f32) -> Self { Self(Some(pg_number_text(f64::from(n)))) }
}

impl From<bool> for RustTsPgValue {
    fn from(b: bool) -> Self { Self(Some(if b { "true" } else { "false" }.to_owned())) }
}

impl<T: Into<RustTsPgValue>> From<Option<T>> for RustTsPgValue {
    fn from(value: Option<T>) -> Self { value.map_or(Self::NULL, Into::into) }
}

/// String(n) of JavaScript: the shortest digits that read back as n, in its notations.
fn pg_number_text(n: f64) -> String {
    if n.is_nan() { return "NaN".to_owned(); }
    if n == 0.0 { return "0".to_owned(); }
    if n.is_infinite() { return if n > 0.0 { "Infinity" } else { "-Infinity" }.to_owned(); }
    let scientific = format!("{:e}", n.abs());
    let (mantissa, exponent) = scientific.split_once('e').unwrap_or((&scientific, "0"));
    let digits: String = mantissa.chars().filter(|c| *c != '.').collect();
    let k = digits.len() as i64;
    let e = exponent.parse::<i64>().unwrap_or(0) + 1;
    let sign = if n < 0.0 { "-" } else { "" };
    let body = if k <= e && e <= 21 {
        digits + &"0".repeat((e - k) as usize)
    } else if 0 < e && e <= 21 {
        format!("{}.{}", &digits[..e as usize], &digits[e as usize..])
    } else if -6 < e && e <= 0 {
        format!("0.{}{digits}", "0".repeat((-e) as usize))
    } else {
        let power = if e - 1 >= 0 { format!("+{}", e - 1) } else { (e - 1).to_string() };
        if k == 1 { format!("{digits}e{power}") } else { format!("{}.{}e{power}", &digits[..1], &digits[1..]) }
    };
    format!("{sign}{body}")
}

/// The literal of a text, as escapeLiteral of pg writes it: quotes doubled, E'' with backslashes.
fn pg_literal(text: &str) -> String {
    let mut literal = String::with_capacity(text.len() + 2);
    let mut backslash = false;
    literal.push('\'');
    for c in text.chars() {
        match c {
            '\'' => literal.push_str("''"),
            '\\' => {
                literal.push_str("\\\\");
                backslash = true;
            }
            _ => literal.push(c),
        }
    }
    literal.push('\'');
    if backslash { format!(" E{literal}") } else { literal }
}

/// The SQL with each $n replaced by the literal of its value, or the error PostgreSQL gives pg.
fn pg_inline(sql: &str, values: &[RustTsPgValue]) -> Result<String, String> {
    let bytes = sql.as_bytes();
    let ident = |b: u8| b.is_ascii_alphanumeric() || b == b'_' || b == b'$' || b >= 0x80;
    let mut out = String::with_capacity(sql.len() + 16 * values.len());
    let mut used = Vec::new();
    let (mut i, mut copied) = (0, 0);
    while i < bytes.len() {
        let b = bytes[i];
        let after = |at: usize| bytes.get(at).copied();
        if b == b'\'' {
            // E'...' reads backslash escapes; the others only double their quotes.
            let escapes = i > 0 && (bytes[i - 1] == b'E' || bytes[i - 1] == b'e') && (i < 2 || !ident(bytes[i - 2]));
            i += 1;
            while i < bytes.len() {
                if escapes && bytes[i] == b'\\' { i += 2; continue; }
                if bytes[i] == b'\'' {
                    if after(i + 1) == Some(b'\'') { i += 2; continue; }
                    i += 1;
                    break;
                }
                i += 1;
            }
        } else if b == b'"' {
            i += 1;
            while i < bytes.len() {
                if bytes[i] == b'"' {
                    if after(i + 1) == Some(b'"') { i += 2; continue; }
                    i += 1;
                    break;
                }
                i += 1;
            }
        } else if b == b'-' && after(i + 1) == Some(b'-') {
            while i < bytes.len() && bytes[i] != b'\n' { i += 1; }
        } else if b == b'/' && after(i + 1) == Some(b'*') {
            // Block comments nest in PostgreSQL.
            let mut depth = 0;
            while i < bytes.len() {
                if bytes[i] == b'/' && after(i + 1) == Some(b'*') { depth += 1; i += 2; }
                else if bytes[i] == b'*' && after(i + 1) == Some(b'/') {
                    depth -= 1;
                    i += 2;
                    if depth == 0 { break; }
                } else { i += 1; }
            }
        } else if b == b'$' && (i == 0 || !ident(bytes[i - 1])) {
            let start = i;
            let mut end = i + 1;
            while end < bytes.len() && bytes[end].is_ascii_digit() { end += 1; }
            if end > i + 1 {
                // $n: a parameter.
                let n: usize = sql[i + 1..end].parse().unwrap_or(usize::MAX);
                // Without values pg sends a simple query, where PostgreSQL finds no parameter at all.
                if n == 0 || n > 65535 || values.is_empty() { return Err(format!("there is no parameter ${"$"}{}", &sql[i + 1..end])); }
                if used.len() < n { used.resize(n, false); }
                used[n - 1] = true;
                out.push_str(&sql[copied..start]);
                match values.get(n - 1) {
                    Some(RustTsPgValue(Some(text))) => out.push_str(&pg_literal(text)),
                    _ => out.push_str("NULL"),
                }
                i = end;
                copied = end;
                continue;
            }
            // $tag$ ... $tag$: a dollar-quoted string.
            let mut tag_end = i + 1;
            while tag_end < bytes.len() && ident(bytes[tag_end]) && bytes[tag_end] != b'$' { tag_end += 1; }
            let tag_ok = bytes.get(tag_end) == Some(&b'$') && !bytes.get(i + 1).is_some_and(|c| c.is_ascii_digit());
            if !tag_ok { i += 1; continue; }
            let tag = &sql[i..=tag_end];
            i = match sql[tag_end + 1..].find(tag) { Some(at) => tag_end + 1 + at + tag.len(), None => bytes.len() };
        } else {
            i += 1;
        }
    }
    out.push_str(&sql[copied..]);
    if let Some(missing) = used.iter().position(|used| !used) {
        return Err(format!("could not determine data type of parameter ${"$"}{}", missing + 1));
    }
    if values.len() != used.len() {
        return Err(format!("bind message supplies {} parameters, but prepared statement \"\" requires {}", values.len(), used.len()));
    }
    Ok(out)
}

/// An error that PostgreSQL would have given pg for these parameters.
#[derive(Debug)]
struct PgRefusal(String);

impl std::fmt::Display for PgRefusal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result { f.write_str(&self.0) }
}

impl std::error::Error for PgRefusal {}

impl sqlx::error::DatabaseError for PgRefusal {
    fn message(&self) -> &str { &self.0 }
    fn as_error(&self) -> &(dyn std::error::Error + Send + Sync + 'static) { self }
    fn as_error_mut(&mut self) -> &mut (dyn std::error::Error + Send + Sync + 'static) { self }
    fn into_error(self: Box<Self>) -> Box<dyn std::error::Error + Send + Sync + 'static> { self }
    fn kind(&self) -> sqlx::error::ErrorKind { sqlx::error::ErrorKind::Other }
}

impl RustTsPgResult {
    /// A query with parameters of several types: their literals in the SQL, one unnamed statement.
    pub async fn collect_values<'c>(
        sql: &str,
        values: &[RustTsPgValue],
        executor: impl sqlx::Executor<'c, Database = sqlx::Postgres>,
    ) -> Result<Self, sqlx::Error> {
        let text = pg_inline(sql, values).map_err(|message| sqlx::Error::Database(Box::new(PgRefusal(message))))?;
        Self::collect(sqlx::query(&text).persistent(false), executor).await
    }
}
`;

// A Date as pg sends it: its local time with the offset (dateToString of pg).
const SQL_DATES = String.raw`
impl From<super::date::RustTsDate> for RustTsPgValue {
    fn from(date: super::date::RustTsDate) -> Self {
        if date.get_time().is_nan() { return Self(Some("0NaN-NaN-NaNTNaN:NaN:NaN.NaN+NaN:NaN".to_owned())); }
        let mut year = date.get_full_year();
        let before_christ = year < 1;
        if before_christ { year = year.abs() + 1; }
        let mut text = format!("{year:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}", date.get_month() + 1, date.get_date(),
            date.get_hours(), date.get_minutes(), date.get_seconds(), date.get_milliseconds());
        let mut offset = -date.get_timezone_offset();
        if offset < 0 {
            text.push('-');
            offset = -offset;
        } else {
            text.push('+');
        }
        text.push_str(&format!("{:02}:{:02}", offset / 60, offset % 60));
        if before_christ { text.push_str(" BC"); }
        Self(Some(text))
    }
}
`;
