// cookie-parser 1.4: the cookies of the request, and the secrets of the signed cookies.
//
//   app.use(cookieParser(secret))                → express_cookie_secrets(&[Some(secret.as_str())]);
//   req.cookies.theme                            → incoming.cookie("theme")          (Option<String>)
//   req.signedCookies.user                       → incoming.signed_cookie("user")    (None when it was changed)
//   req.cookies.cart as Cart | undefined         → incoming.cookie_json::<Cart>("cart")
//   res.cookie("user", id, { signed: true })     → ExpressCookie { signed: true, .. }
//
// Express parses the Cookie header of every request. Here a handler reads the cookie that it names, from the
// header, with the rules of the packages cookie 0.7 and cookie-signature 1.0: no layer runs for the routes
// that read no cookie. The secrets are kept once, when the server starts.

import type { CallExpr, Expr } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { inferType } from "./expr.js";
import { optionalText } from "./expressDownload.js";
import type { ExpressImports, Middleware } from "./express.js";

const SECRETS = "cookies:secrets";
const HINT = 'app.use(cookieParser()), or app.use(cookieParser("secret"))';

/** `app.use(cookieParser(secret))`: undefined for the other middleware. The call becomes that of the secrets. */
export function cookieParserUse(arg: Expr, call: CallExpr, imports: ExpressImports, allowed: Set<Expr>): Middleware | undefined {
  const name = imports.cookieParser;
  if (!name) return undefined;
  if (arg.kind === "Identifier" && arg.name === name) fail(`call ${name}: app.use(${name}())`, arg.pos);
  if (arg.kind !== "CallExpr" || arg.callee.kind !== "Identifier" || arg.callee.name !== name) return undefined;
  if (arg.awaited || arg.typeArgs) fail("expected cookieParser() or cookieParser(secret)", arg.pos, HINT);
  if (arg.args.length > 1) fail("the options of cookieParser are not supported yet", arg.args[1]!.pos, HINT);
  allowed.add(arg.callee);
  const [secret] = arg.args;
  if (!secret) return { kind: "cookies" };
  // The statement stays in its place, before app.listen: the secret can be a variable of the program.
  call.callee = { kind: "Identifier", name: SECRETS, pos: call.pos };
  call.args = secret.kind === "ArrayExpr" ? secret.items.map(item => item.value) : [secret];
  return { kind: "cookies", signed: true };
}

/** `express_cookie_secrets(&[Some("secret")])`; undefined for the other calls. */
export function emitCookieSecrets(e: CallExpr, ctx: Ctx): string | undefined {
  if (e.callee.kind !== "Identifier" || e.callee.name !== SECRETS) return undefined;
  ctx.features.add("cookieSign");
  for (const secret of e.args) if (inferType(secret, ctx).name === "Vec") fail("write the list of the secrets in the call", secret.pos, "cookieParser([current, previous])");
  return `express_cookie_secrets(&[${e.args.map(secret => optionalText(secret, "the secret of the cookies", ctx)).join(", ")}])`;
}

/** What the program reads needs cookieParser before the routes. */
export function checkCookieRead(name: string, signed: boolean, middleware: Middleware[], pos: number): void {
  const parser = middleware.find(m => m.kind === "cookies");
  if (!parser) fail(`${name} needs app.use(cookieParser()) before the routes`, pos, 'import cookieParser from "cookie-parser";');
  if (signed && !parser.signed) fail('cookieParser("secret") required for signed cookies', pos, HINT);
}

// ---------- the runtime ----------

const signs = (rust: string): boolean => /\bexpress_cookie_secrets\b/.test(rust);

/** The value of a signed cookie, in the runtime of res.cookie (expressCookie.ts). */
export function signedCookieText(runtime: string, rust: string): string {
  if (!signs(rust)) return runtime;
  const from = (code: string, text: string, to: string): string => {
    if (!code.includes(text)) throw new Error("the runtime of the cookies changed: " + text);
    return code.replace(text, () => to);
  };
  const field = from(runtime, "    pub same_site: Option<&'a str>,\n", "    pub same_site: Option<&'a str>,\n    pub signed: bool,\n");
  return from(field, "    let mut out = format!(\"{name}=\");\n", `    let signed;
    let value = if options.signed {
        let Some(secret) = express_cookie_keys().first() else {
            return Err(String::from("cookieParser(\\"secret\\") required for signed cookies"));
        };
        signed = format!("s:{}", express_cookie_sign(value, secret));
        signed.as_str()
    } else {
        value
    };
    let mut out = format!("{name}=");
`);
}

export function cookieParserRuntime(rust: string): string {
  const secrets = signs(rust), json = /\.(?:signed_)?cookie_json::</.test(rust);
  const reads = json || /\.signed_cookie\(|\bincoming\w*\.cookie\("/.test(rust);
  if (!reads && !secrets) return "";
  return (reads ? READS : "") + (json ? JSON_READS : "") + (secrets ? SIGNATURES : NO_SECRET);
}

const READS = String.raw`

#[allow(dead_code)]
impl ExpressIncoming {
    /// req.cookies.name: None for a cookie that holds the JSON of an object, and for a signed cookie.
    pub fn cookie(&self, name: &str) -> Option<String> {
        express_cookie_string(self.plain_cookie(name)?)
    }

    /// req.signedCookies.name: None when there is none, and when its signature is wrong.
    pub fn signed_cookie(&self, name: &str) -> Option<String> {
        express_cookie_string(self.verified_cookie(name)?)
    }

    fn plain_cookie(&self, name: &str) -> Option<String> {
        // cookieParser(secret) takes the signed cookies out of req.cookies.
        self.cookie_value(name).filter(|value| !value.starts_with("s:") || express_cookie_keys().is_empty())
    }

    fn verified_cookie(&self, name: &str) -> Option<String> {
        express_cookie_verify(self.cookie_value(name)?.strip_prefix("s:")?)
    }

    /// The value of a cookie in the Cookie header: the first one, without its quotes and decoded.
    fn cookie_value(&self, name: &str) -> Option<String> {
        let header = self.header("cookie")?;
        let space = |c: char| c == ' ' || c == '\t';
        header.split(';').filter_map(|pair| pair.split_once('=')).find(|(key, _)| key.trim_matches(space) == name).map(|(_, value)| {
            let value = value.trim_matches(space);
            let text = if value.starts_with('"') && value.ends_with('"') { value.get(1..value.len() - 1).unwrap_or("") } else { value };
            express_cookie_decode(text).unwrap_or_else(|| text.to_owned())
        })
    }
}

/// decodeURIComponent, None for a text that it refuses.
fn express_cookie_decode(text: &str) -> Option<String> {
    let mut out = Vec::with_capacity(text.len());
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = |at: usize| bytes.get(at).and_then(|&b| char::from(b).to_digit(16));
            // The bytes that follow are those of one character.
            let start = out.len();
            while i < bytes.len() && bytes[i] == b'%' {
                out.push((hex(i + 1)? * 16 + hex(i + 2)?) as u8);
                i += 3;
            }
            std::str::from_utf8(&out[start..]).ok()?;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// A cookie "j:..." holds JSON: a string is that string, and an object is not a string.
fn express_cookie_string(value: String) -> Option<String> {
    use serde_json::Value;
    match value.strip_prefix("j:").map(serde_json::from_str::<Value>) {
        Some(Ok(Value::String(text))) if !text.is_empty() => Some(text),
        // JSONCookies keeps the text for null, false, 0 and "".
        Some(Ok(Value::Null | Value::Bool(false) | Value::String(_))) | Some(Err(_)) | None => Some(value),
        Some(Ok(Value::Number(number))) if number.as_f64() == Some(0.0) => Some(value),
        Some(Ok(_)) => None,
    }
}`;

const JSON_READS = String.raw`

#[allow(dead_code)]
impl ExpressIncoming {
    /// req.cookies.name as T | undefined: the object that res.cookie wrote, None when it is not a T.
    pub fn cookie_json<T: serde::de::DeserializeOwned>(&self, name: &str) -> Option<T> {
        serde_json::from_str(self.plain_cookie(name)?.strip_prefix("j:")?).ok()
    }

    /// req.signedCookies.name as T | undefined
    pub fn signed_cookie_json<T: serde::de::DeserializeOwned>(&self, name: &str) -> Option<T> {
        serde_json::from_str(self.verified_cookie(name)?.strip_prefix("j:")?).ok()
    }
}`;

const NO_SECRET = String.raw`

/// cookieParser() without a secret.
fn express_cookie_keys() -> &'static [String] {
    &[]
}

fn express_cookie_verify(_signed: &str) -> Option<String> {
    None
}`;

const SIGNATURES = String.raw`

static EXPRESS_COOKIE_KEYS: std::sync::OnceLock<Vec<String>> = std::sync::OnceLock::new();

/// cookieParser(secrets): the first one signs the cookies, each one is tried to read them.
pub fn express_cookie_secrets(secrets: &[Option<&str>]) {
    let _ = EXPRESS_COOKIE_KEYS.set(secrets.iter().flatten().filter(|secret| !secret.is_empty()).map(|secret| (*secret).to_owned()).collect());
}

fn express_cookie_keys() -> &'static [String] {
    EXPRESS_COOKIE_KEYS.get().map_or(&[], Vec::as_slice)
}

/// The text that a signed cookie holds, when one of the secrets signed it.
#[allow(dead_code)]
fn express_cookie_verify(signed: &str) -> Option<String> {
    let (value, _) = signed.rsplit_once('.')?;
    express_cookie_keys().iter().any(|secret| {
        let expected = express_cookie_sign(value, secret);
        // The time does not depend on the first wrong character.
        expected.len() == signed.len() && expected.bytes().zip(signed.bytes()).fold(0, |all, (a, b)| all | (a ^ b)) == 0
    })
    .then(|| value.to_owned())
}

/// value.signature: HMAC-SHA256 in Base64 without padding, as cookie-signature writes it.
#[allow(dead_code)]
fn express_cookie_sign(value: &str, secret: &str) -> String {
    use sha2::{Digest, Sha256};
    let mut key = [0_u8; 64];
    if secret.len() > 64 {
        key[..32].copy_from_slice(&Sha256::digest(secret.as_bytes()));
    } else {
        key[..secret.len()].copy_from_slice(secret.as_bytes());
    }
    let inner = Sha256::new().chain_update(key.map(|b| b ^ 0x36)).chain_update(value.as_bytes()).finalize();
    let mac = Sha256::new().chain_update(key.map(|b| b ^ 0x5c)).chain_update(inner).finalize();
    const DIGITS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = format!("{value}.");
    for part in mac.chunks(3) {
        let bits = part.iter().fold(0_u32, |bits, &b| bits << 8 | u32::from(b)) << (8 * (3 - part.len()));
        for i in 0..=part.len() {
            out.push(char::from(DIGITS[(bits >> (18 - 6 * i) & 63) as usize]));
        }
    }
    out
}`;
