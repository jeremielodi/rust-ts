// express.urlencoded(): HTML form bodies (application/x-www-form-urlencoded), read with
// the defaults of body-parser 1.20 into the req.body that express.json() also fills.
//
//   app.use(express.urlencoded({ extended: true }))  → .layer(from_fn(express_urlencoded_extended))
//   app.use(express.urlencoded({ extended: false })) → .layer(from_fn(express_urlencoded_simple))
//   const contact: Contact = req.body;               → the fields decoded by Serde, or 400
//
// Form values are strings: the interface of req.body has string and optional string
// fields (decision of 2026-12-22). A repeated key (a=1&a=2) gives an array and a bracket
// key (a[b]=1, extended) an object, as qs gives them; a string field refuses both (400).

import type { Expr } from "../ast.js";
import { fail } from "./context.js";
import type { ExpressImports, Middleware } from "./express.js";
import { bodyOptions } from "./expressLimits.js";

/** `express.urlencoded()`, `express.urlencoded({ extended: true })`: undefined for the other middleware. */
export function urlencodedUse(arg: Expr, imports: ExpressImports, allowed: Set<Expr>): Middleware | undefined {
  if (arg.kind !== "CallExpr" || arg.callee.kind !== "MemberExpr" || arg.callee.property !== "urlencoded" ||
      arg.callee.object.kind !== "Identifier" || arg.callee.object.name !== imports.express) return undefined;
  const { limit, options } = bodyOptions(arg, "express.urlencoded", ["extended"]);
  const extended = options.extended ?? true;
  if (typeof extended !== "boolean") fail("extended is true or false", arg.pos, "express.urlencoded({ extended: true })");
  allowed.add(arg.callee.object);
  return { kind: "urlencoded", format: extended ? "extended" : "simple", ...(limit && { limit }) };
}

export function formRuntime(rust: string): string {
  if (!/\bexpress_urlencoded_(extended|simple)(_up_to)?\b/.test(rust)) return "";
  return String.raw`

/// express.urlencoded({ extended: true }): the body parsed as qs parses it.
#[allow(dead_code)]
pub async fn express_urlencoded_extended(request: axum::extract::Request, next: axum::middleware::Next) -> axum::response::Response {
    express_urlencoded(request, next, true, 102_400).await
}

/// express.urlencoded({ extended: true, limit }): in bytes, 413 for a larger body.
#[allow(dead_code)]
pub async fn express_urlencoded_extended_up_to(request: axum::extract::Request, next: axum::middleware::Next, limit: usize) -> axum::response::Response {
    express_urlencoded(request, next, true, limit).await
}

/// express.urlencoded({ extended: false }): the body parsed as querystring parses it.
#[allow(dead_code)]
pub async fn express_urlencoded_simple(request: axum::extract::Request, next: axum::middleware::Next) -> axum::response::Response {
    express_urlencoded(request, next, false, 102_400).await
}

/// express.urlencoded({ extended: false, limit }): in bytes, 413 for a larger body.
#[allow(dead_code)]
pub async fn express_urlencoded_simple_up_to(request: axum::extract::Request, next: axum::middleware::Next, limit: usize) -> axum::response::Response {
    express_urlencoded(request, next, false, limit).await
}

/// body-parser's defaults: application/x-www-form-urlencoded, utf-8, 100kb, 1000 parameters.
#[allow(dead_code)]
async fn express_urlencoded(request: axum::extract::Request, next: axum::middleware::Next, extended: bool, limit: usize) -> axum::response::Response {
    use axum::http::{header, StatusCode};
    let (mut parts, body) = request.into_parts();
    let headers = &parts.headers;
    let has_body = headers.contains_key(header::TRANSFER_ENCODING) || headers.contains_key(header::CONTENT_LENGTH);
    let content_type = headers.get(header::CONTENT_TYPE).and_then(|value| value.to_str().ok()).unwrap_or("");
    let mut fields = content_type.split(';');
    let is_form = fields.next().is_some_and(|essence| essence.trim().eq_ignore_ascii_case("application/x-www-form-urlencoded"));
    if !has_body || !is_form {
        // req.body is {} until a parser fills it; the one of express.json() stays.
        if parts.extensions.get::<ExpressBody>().is_none() {
            parts.extensions.insert(ExpressBody(serde_json::Value::Object(Default::default())));
        }
        return next.run(axum::extract::Request::from_parts(parts, body)).await;
    }
    let fail = |status: StatusCode| express_error_page(status, status.canonical_reason().unwrap_or(""));
    let charset = fields
        .filter_map(|field| field.split_once('='))
        .find(|(name, _)| name.trim().eq_ignore_ascii_case("charset"))
        .map(|(_, value)| value.trim().trim_matches('"').to_ascii_lowercase())
        .unwrap_or_else(|| "utf-8".to_owned());
    let encoding = headers.get(header::CONTENT_ENCODING).and_then(|value| value.to_str().ok()).unwrap_or("identity");
    if charset != "utf-8" || !encoding.eq_ignore_ascii_case("identity") {
        return fail(StatusCode::UNSUPPORTED_MEDIA_TYPE);
    }
    let Ok(bytes) = axum::body::to_bytes(body, limit).await else {
        return fail(StatusCode::PAYLOAD_TOO_LARGE);
    };
    let text = String::from_utf8_lossy(&bytes);
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    if text.split('&').count() > 1000 {
        return fail(StatusCode::PAYLOAD_TOO_LARGE);
    }
    let value = if text.is_empty() { serde_json::Value::Object(Default::default()) } else { express_parse_form(text, extended) };
    parts.extensions.insert(ExpressBody(value));
    next.run(axum::extract::Request::from_parts(parts, axum::body::Body::empty())).await
}

/// The fields of a form body: strings, an array for a repeated key, and (extended) an
/// object for a key with brackets.
#[allow(dead_code)]
fn express_parse_form(text: &str, extended: bool) -> serde_json::Value {
    use serde_json::Value;
    let mut fields = serde_json::Map::new();
    for part in text.split('&') {
        if part.is_empty() && !extended {
            continue;
        }
        // qs splits at "]=" first: a[b=c]=d is the key a[b=c].
        let at = if extended { part.find("]=").map(|i| i + 1).or_else(|| part.find('=')) } else { part.find('=') };
        let (key, value) = match at {
            Some(i) => (&part[..i], &part[i + 1..]),
            None => (part, ""),
        };
        let mut key = express_form_decode(key, extended);
        let mut value = Value::String(express_form_decode(value, extended));
        if extended {
            if key.is_empty() {
                continue;
            }
            // a[b]=1: an object under a; [b]=1: the field b.
            if let Some(open) = key.find('[').filter(|&open| key[open..].contains(']')) {
                if open > 0 {
                    key.truncate(open);
                    value = Value::Object(Default::default());
                } else {
                    let close = key.find(']').unwrap_or(key.len());
                    key = key[1..close].to_owned();
                }
            }
        }
        match fields.get_mut(&key) {
            Some(Value::Array(values)) => values.push(value),
            Some(Value::Object(_)) => {}
            Some(existing) if value.is_object() => *existing = value,
            Some(existing) => *existing = Value::Array(vec![existing.take(), value]),
            None => {
                fields.insert(key, value);
            }
        }
    }
    Value::Object(fields)
}

/// A form key or value: + is a space; qs keeps the text when an escape is invalid,
/// querystring decodes the valid escapes and keeps the others.
#[allow(dead_code)]
fn express_form_decode(text: &str, extended: bool) -> String {
    let spaced = text.replace('+', " ");
    if !spaced.contains('%') {
        return spaced;
    }
    let bytes = spaced.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut valid = true;
    let mut i = 0;
    while i < bytes.len() {
        let hex = bytes.get(i + 1..i + 3).filter(|hex| hex.iter().all(u8::is_ascii_hexdigit));
        match (bytes[i], hex) {
            (b'%', Some(hex)) => {
                let digit = |b: u8| (b as char).to_digit(16).unwrap_or(0) as u8;
                out.push(digit(hex[0]) * 16 + digit(hex[1]));
                i += 3;
            }
            (byte, _) => {
                valid &= byte != b'%';
                out.push(byte);
                i += 1;
            }
        }
    }
    match String::from_utf8(out) {
        Ok(decoded) if valid => decoded,
        Ok(decoded) if !extended => decoded,
        Err(error) if !extended => String::from_utf8_lossy(error.as_bytes()).into_owned(),
        _ => spaced,
    }
}`;
}
