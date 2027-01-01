// res.cookie, res.clearCookie and res.append of Express 4:
//
//   res.cookie("theme", "dark")                            → res.cookie("theme", "dark", ExpressCookie::default())
//   res.cookie("session", token, { httpOnly: true, maxAge: 3600000, sameSite: "lax" })
//     → res.cookie("session", token.as_str(), ExpressCookie { http_only: true, max_age: Some(3600000.0), same_site: Some("lax"), ..Default::default() })
//   res.clearCookie("session")                             → res.clear_cookie("session", ExpressCookie::default())
//   res.append("Vary", "Origin")                           → res.append_header("Vary", "Origin")
//
// A cookie is a Set-Cookie header, the only one that a reply repeats: a program that writes cookies
// gets a runtime that keeps them all (repeatedHeaders, and express_carry for the cookies of a middleware).

import type { CallExpr, Expr } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { ATOM, emitExpr, inferType, wrap } from "./expr.js";
import { signedCookieText } from "./expressCookieParser.js";
import { optionalText } from "./expressDownload.js";
import { text } from "./expressStatic.js";
import { isDate } from "./dates.js";
import { isBytes, isFloat, isNumeric, isString } from "./types.js";

const METHODS = ["cookie", "clearCookie", "append"];
const HINT = 'res.cookie("session", token, { httpOnly: true, maxAge: 3600000 })';
/** The characters of the name of a cookie. */
const NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
/** The options whose value is one of a few texts. */
const CHOICES: Record<string, [string, string[]]> = { sameSite: ["same_site", ["lax", "strict", "none"]], priority: ["priority", ["low", "medium", "high"]] };
const FLAGS: Record<string, string> = { signed: "signed", httpOnly: "http_only", secure: "secure", partitioned: "partitioned" };

const literal = (e: Expr): string | number | boolean | undefined => e.kind === "Literal" ? e.value as string | number | boolean : undefined;

/** `res.cookie(...)`, `res.clearCookie(...)`, `res.append(...)`; undefined for the other calls. */
export function emitCookie(e: CallExpr, method: string, object: Expr, ctx: Ctx): string | undefined {
  if (!METHODS.includes(method)) return undefined;
  if (e.typeArgs || e.awaited) fail(`res.${method} is not awaited`, e.pos);
  const res = emitExpr(object, ctx);
  const [name, ...rest] = e.args;
  if (method === "append") return append(e, res, ctx);
  const clear = method === "clearCookie";
  const value = clear ? undefined : rest.shift();
  if (!name || !clear && !value || rest.length > 1) return fail(`res.${method} takes a name${clear ? "" : ", a value"} and options`, e.pos, clear ? 'res.clearCookie("session")' : HINT);
  if (!isString(inferType(name, ctx))) fail("the name of a cookie is a string", name.pos);
  const known = literal(name);
  if (known !== undefined && !NAME.test(String(known))) fail("this name is not valid for a cookie", name.pos, "letters, digits and - _ . without space");
  const cookie = cookieOptions(rest[0], ctx);
  return clear ? `${res}.clear_cookie(${text(name, ctx)}, ${cookie})` : `${res}.cookie(${text(name, ctx)}, ${cookieValue(value!, ctx)}, ${cookie})`;
}

/** String(value), or "j:" and the JSON of an object, as cookie-parser reads them. */
function cookieValue(e: Expr, ctx: Ctx): string {
  if (e.kind === "ObjectExpr" || e.kind === "ArrayExpr") return json(e, ctx);
  const t = inferType(e, ctx);
  if (isString(t)) return text(e, ctx);
  if (isNumeric(t) || t.name === "bool") return `&${emitExpr({ kind: "TemplateExpr", head: "", spans: [{ expr: e, text: "" }], pos: e.pos }, ctx)}`;
  if (t.name === "Option") fail("the value of this cookie can be undefined", e.pos, 'give a value: token ?? ""');
  if (isBytes(t) || isDate(t)) fail("the value of a cookie is a text, a number or an object", e.pos);
  return json(e, ctx);
}

function json(e: Expr, ctx: Ctx): string {
  const stringify: CallExpr = { kind: "CallExpr", pos: e.pos, args: [e],
    callee: { kind: "MemberExpr", object: { kind: "Identifier", name: "JSON", pos: e.pos }, property: "stringify", pos: e.pos } };
  return `&format!("j:{}", ${emitExpr(stringify, ctx)})`;
}

/** The value of a calculation with numbers only. */
function constant(e: Expr): number | undefined {
  if (e.kind === "Literal") return e.litKind === "number" ? Number(e.value) : undefined;
  if (e.kind !== "BinaryExpr" || !["*", "+", "-"].includes(e.op)) return undefined;
  const a = constant(e.left), b = constant(e.right);
  if (a === undefined || b === undefined) return undefined;
  return e.op === "*" ? a * b : e.op === "+" ? a + b : a - b;
}

function cookieOptions(options: Expr | undefined, ctx: Ctx): string {
  if (!options) return "ExpressCookie::default()";
  if (options.kind !== "ObjectExpr") return fail("the options of a cookie are written in the call", options.pos, HINT);
  const fields = options.fields.map(({ name, value }): string => {
    const t = inferType(value, ctx), known = literal(value), choice = CHOICES[name];
    if (name === "signed" && known !== false && !ctx.express?.middleware.some(m => m.signed)) fail('cookieParser("secret") required for signed cookies', value.pos, 'app.use(cookieParser("secret"))');
    if (name === "signed" && known === false) return "";
    if (FLAGS[name]) {
      if (t.name !== "bool") fail(`${name} is true or false`, value.pos);
      return `${FLAGS[name]}: ${emitExpr(value, ctx)}`;
    }
    if (choice) {
      const [field, values] = choice;
      // sameSite: true is Strict.
      if (name === "sameSite" && typeof known === "boolean") return `${field}: ${known ? 'Some("strict")' : "None"}`;
      if (typeof known === "string" && !values.includes(known.toLowerCase())) fail(`${name} is ${values.map(v => `"${v}"`).join(", ")}`, value.pos);
      return `${field}: ${optionalText(value, name, ctx)}`;
    }
    if (name === "path" || name === "domain") return `${name}: ${optionalText(value, name, ctx)}`;
    if (name === "maxAge") {
      if (!isNumeric(t)) fail("maxAge is a number of milliseconds", value.pos, "maxAge: 7 * 24 * 3600 * 1000");
      // 30 * 24 * 3600 * 1000 does not fit an int: the compiler computes it.
      const ms = constant(value);
      if (ms !== undefined) return `max_age: Some(${Number.isInteger(ms) ? ms + ".0" : ms})`;
      return `max_age: Some(${isFloat(t) ? emitExpr(value, ctx) : t.name === "i32" ? `f64::from(${emitExpr(value, ctx)})` : `${wrap(value, ctx, ATOM)} as f64`})`;
    }
    if (name === "expires") {
      if (!isDate(t)) fail("expires is a Date", value.pos, "expires: new Date(Date.now() + 3600000)");
      const time: CallExpr = { kind: "CallExpr", args: [], pos: value.pos, callee: { kind: "MemberExpr", object: value, property: "getTime", pos: value.pos } };
      return `expires: Some(${emitExpr(time, ctx)})`;
    }
    return fail(`unsupported option of a cookie: ${name}`, value.pos, "supported: maxAge, expires, path, domain, httpOnly, secure, sameSite, priority, partitioned and signed");
  }).filter(field => field);
  if (!fields.length) return "ExpressCookie::default()";
  return `ExpressCookie { ${fields.join(", ")}${fields.length < (ctx.express?.middleware.some(m => m.signed) ? 10 : 9) ? ", ..Default::default()" : ""} }`;
}

/** `res.append("Link", "<a>")`, `res.append("Set-Cookie", ["a=1", "b=2"])` */
function append(e: CallExpr, res: string, ctx: Ctx): string {
  const [name, value] = e.args;
  if (!name || !value || e.args.length > 2) return fail("res.append takes the name of a header and its value", e.pos, 'res.append("Link", "</style.css>; rel=preload")');
  if (!isString(inferType(name, ctx))) fail("a header name is a string", name.pos);
  const values = value.kind === "ArrayExpr" ? value.items.map(item => item.value) : [value];
  for (const v of values) if (!isString(inferType(v, ctx))) fail("the value of res.append is a string, or a list of strings written in the call", v.pos);
  return res + values.map(v => `.append_header(${text(name, ctx)}, ${text(v, ctx)})`).join("");
}

// ---------- the runtime ----------

const repeats = (rust: string): boolean => /\bExpressCookie\b|\.append_header\(/.test(rust);

/** One change in a runtime: its text must be there. */
function change(code: string, from: string, to: string): string {
  if (!code.includes(from)) throw new Error("the Express runtime changed: " + from);
  return code.replace(from, () => to);
}

/** The replies of a program that writes cookies keep every Set-Cookie. */
export function repeatedHeaders(runtime: string, rust: string): string {
  if (!repeats(rust)) return runtime;
  const set = change(runtime, `        match self.headers.iter_mut().find(|(n, _)| *n == name) {
            Some(header) => header.1 = value.to_owned(),
            None => self.headers.push((name, value.to_owned())),
        }`, `        self.headers.retain(|(n, _)| *n != name);
        self.headers.push((name, value.to_owned()));`);
  return change(set, `            if let (Ok(name), Ok(value)) = (HeaderName::from_bytes(name.as_bytes()), HeaderValue::from_bytes(&bytes)) {
                headers.insert(name, value);
            }`, `            if let (Ok(name), Ok(value)) = (HeaderName::from_bytes(name.as_bytes()), HeaderValue::from_bytes(&bytes)) {
                // The only header that a reply repeats.
                if name == "set-cookie" {
                    headers.append(name, value);
                } else {
                    headers.insert(name, value);
                }
            }`);
}

/** The cookies of a middleware come before those of the reply, and do not replace them. */
export function carriedCookies(runtime: string, rust: string): string {
  if (!runtime || !repeats(rust)) return runtime;
  const start = change(runtime, `    let headers = response.headers_mut();
`, `    let headers = response.headers_mut();
    let cookies: Vec<axum::http::HeaderValue> = headers.get_all("set-cookie").iter().cloned().collect();
    headers.remove("set-cookie");
`);
  const keep = change(start, `            if !headers.contains_key(&name) {`, `            if name == "set-cookie" {
                headers.append(name, value);
            } else if !headers.contains_key(&name) {`);
  return change(keep, `    }
    response
}`, `    }
    for cookie in cookies {
        headers.append("set-cookie", cookie);
    }
    response
}`);
}

export function cookieRuntime(rust: string): string {
  if (!repeats(rust)) return "";
  return (/\bExpressCookie\b/.test(rust) ? signedCookieText(COOKIES, rust) : "") + APPEND;
}

const APPEND = String.raw`

impl ExpressResponse {
    /// res.append(name, value): one more value for a header. They are joined, except the cookies.
    pub fn append_header(&mut self, name: &str, value: &str) -> &mut Self {
        let name = name.to_ascii_lowercase();
        match self.header(&name).filter(|before| !before.is_empty()).map(str::to_owned) {
            None => self.set(&name, value),
            Some(_) if name == "set-cookie" && self.body.is_none() => {
                // The checks of the value are those of set_header.
                let before = std::mem::take(&mut self.headers);
                self.set_header(&name, value);
                let added = std::mem::replace(&mut self.headers, before);
                self.headers.extend(added);
                self
            }
            Some(before) => self.set_header(&name, &format!("{before}, {value}")),
        }
    }
}`;

const COOKIES = String.raw`

/// The options of res.cookie. The times are in milliseconds.
#[derive(Clone, Copy, Default)]
pub struct ExpressCookie<'a> {
    pub max_age: Option<f64>,
    pub expires: Option<f64>,
    pub path: Option<&'a str>,
    pub domain: Option<&'a str>,
    pub http_only: bool,
    pub secure: bool,
    pub partitioned: bool,
    pub priority: Option<&'a str>,
    pub same_site: Option<&'a str>,
}

#[allow(dead_code)]
impl ExpressResponse {
    /// res.cookie(name, value, options): one more Set-Cookie, as the cookie package writes it.
    pub fn cookie(&mut self, name: &str, value: &str, options: ExpressCookie) -> &mut Self {
        match express_cookie_text(name, value, options) {
            Ok(cookie) => self.append_header("set-cookie", &cookie),
            Err(message) => {
                eprintln!("TypeError: {message}");
                if self.body.is_none() {
                    self.error = Some(axum::http::StatusCode::INTERNAL_SERVER_ERROR);
                }
                self
            }
        }
    }

    /// res.clearCookie(name, options): the browser forgets the cookie, that expired in 1970.
    pub fn clear_cookie(&mut self, name: &str, options: ExpressCookie) -> &mut Self {
        self.cookie(name, "", ExpressCookie { expires: options.expires.or(Some(1.0)), ..options })
    }
}

fn express_cookie_text(name: &str, value: &str, options: ExpressCookie) -> Result<String, String> {
    let invalid = |what: &str| Err(format!("option {what} is invalid"));
    if name.is_empty() || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b"!#$%&'*+-.^_|~\x60".contains(&b)) {
        return Err(String::from("argument name is invalid"));
    }
    let mut out = format!("{name}=");
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
            out.push(char::from(byte));
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    let mut expires = options.expires;
    if let Some(age) = options.max_age {
        if !age.is_finite() {
            return invalid("maxAge");
        }
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |time| time.as_millis() as f64);
        expires = Some(now + age);
        out.push_str(&format!("; Max-Age={}", (age / 1000.0).floor() as i64));
    }
    if let Some(domain) = options.domain.filter(|domain| !domain.is_empty()) {
        let label = |part: &str| {
            let bytes = part.as_bytes();
            (1..=63).contains(&bytes.len()) && bytes.iter().all(|b| b.is_ascii_alphanumeric() || *b == b'-') && bytes[0] != b'-' && bytes[bytes.len() - 1] != b'-'
        };
        if !domain.strip_prefix('.').unwrap_or(domain).split('.').all(label) {
            return invalid("domain");
        }
        out.push_str(&format!("; Domain={domain}"));
    }
    let path = options.path.unwrap_or("/");
    if !path.bytes().all(|b| matches!(b, 0x20..=0x3A | 0x3D..=0x7E)) {
        return invalid("path");
    }
    if !path.is_empty() {
        out.push_str(&format!("; Path={path}"));
    }
    if let Some(time) = expires {
        // The dates of JavaScript end there.
        if !(time.abs() <= 8.64e15) {
            return invalid("expires");
        }
        out.push_str(&format!("; Expires={}", express_cookie_date((time.trunc() / 1000.0).floor() as i64)));
    }
    for (given, text) in [(options.http_only, "; HttpOnly"), (options.secure, "; Secure"), (options.partitioned, "; Partitioned")] {
        if given {
            out.push_str(text);
        }
    }
    for (given, name, values) in [(options.priority, "priority", ["Low", "Medium", "High"]), (options.same_site, "sameSite", ["Lax", "Strict", "None"])] {
        let Some(given) = given.filter(|given| !given.is_empty()) else { continue };
        let Some(value) = values.iter().find(|value| value.eq_ignore_ascii_case(given)) else { return invalid(name) };
        out.push_str(&format!("; {}={value}", if name == "priority" { "Priority" } else { "SameSite" }));
    }
    Ok(out)
}

/// Date.toUTCString of a time in seconds: "Thu, 01 Jan 1970 00:00:00 GMT".
fn express_cookie_date(seconds: i64) -> String {
    let (days, time) = (seconds.div_euclid(86_400), seconds.rem_euclid(86_400));
    // The calendar in eras of 400 years, that start in March.
    let shifted = days + 719_468;
    let (era, day) = (shifted.div_euclid(146_097), shifted.rem_euclid(146_097));
    let of_era = (day - day / 1_460 + day / 36_524 - day / 146_096) / 365;
    let of_year = day - (365 * of_era + of_era / 4 - of_era / 100);
    let month = (5 * of_year + 2) / 153;
    let date = of_year - (153 * month + 2) / 5 + 1;
    let month = if month < 10 { month + 2 } else { month - 10 };
    let year = of_era + era * 400 + i64::from(month < 2);
    let week = ["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"][days.rem_euclid(7) as usize];
    let name = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][month as usize];
    let sign = if year < 0 { "-" } else { "" };
    format!("{week}, {date:02} {name} {sign}{:04} {:02}:{:02}:{:02} GMT", year.abs(), time / 3600, time / 60 % 60, time % 60)
}`;
