// res.redirect and res.location of Express 4:
//
//   res.redirect("/login")          → res.redirect(&incoming, 302, "/login")
//   res.redirect(301, `/u/${id}`)   → res.redirect(&incoming, 301, format!("/u/{id}").as_str())
//   res.location("/orders/3")       → res.location(&incoming, "/orders/3")
//
// The reply depends on the request: its Accept header chooses between a text, a page and an empty body, and
// the address "back" is the page that the browser comes from. A handler and a middleware take the request
// (ExpressIncoming) for these calls, as they do to read req.path.

import type { Block, CallExpr, Expr, Stmt } from "../ast.js";
import { fail, forEachExpr, type Ctx } from "./context.js";
import { UNARY, emitExpr, inferType, wrap } from "./expr.js";
import { sendRuntime, URL_TEXTS } from "./expressSend.js";
import { onRes, text } from "./expressStatic.js";
import { isInt, isString } from "./types.js";

const METHODS = ["redirect", "location"];
const HINT = 'res.redirect("/login"), or res.redirect(301, "/new")';

/** The name of the request, for each call. */
const requests = new WeakMap<Expr, string>();

/** The request that the call reads. */
export const redirectRequest = (e: CallExpr): string | undefined => requests.get(e);

/** Gives the incoming request to the calls of a handler or of a middleware. */
export function lowerRedirect(body: Block | Stmt[], res: string | undefined, incoming: () => string): void {
  if (!res) return;
  forEachExpr(body, e => {
    if (e.kind === "CallExpr" && e.callee.kind === "MemberExpr" && METHODS.includes(e.callee.property) && onRes(e.callee, res))
      requests.set(e, incoming());
  });
}

/** `res.redirect(...)`, `res.location(...)`; undefined for the other calls. */
export function emitRedirect(e: CallExpr, method: string, object: Expr, ctx: Ctx): string | undefined {
  if (!METHODS.includes(method)) return undefined;
  if (e.typeArgs || e.awaited) fail(`res.${method} is not awaited`, e.pos);
  const name = requests.get(e);
  if (!name) return fail(`res.${method} is only supported in route handlers and middleware`, e.pos);
  const url = e.args.at(-1);
  if (!url || e.args.length > (method === "redirect" ? 2 : 1)) return fail(`res.${method} takes ${method === "redirect" ? "a status and " : ""}an address`, e.pos, method === "redirect" ? HINT : 'res.location("/orders/3")');
  const code = e.args.length === 2 ? e.args[0]! : undefined;
  if (code && isString(inferType(code, ctx))) fail("the status comes before the address", e.pos, HINT);
  if (code && !isInt(inferType(code, ctx))) fail("the status of res.redirect is an int", code.pos, HINT);
  if (!isString(inferType(url, ctx))) fail("an address is a string", url.pos, HINT);
  const incoming = ctx.lookup(name)?.rustName ?? name;
  const status = method === "location" ? "" : code ? `${wrap(code, ctx, UNARY)}, ` : "302, ";
  return `${emitExpr(object, ctx)}.${method}(&${incoming}, ${status}${text(url, ctx)})`;
}

// ---------- the runtime ----------

export function redirectRuntime(rust: string): string {
  if (!/\.(?:redirect|location)\(&\w+, /.test(rust)) return "";
  return RUNTIME + (sendRuntime(rust) ? "" : "\n\n" + URL_TEXTS);
}

const RUNTIME = String.raw`

#[allow(dead_code)]
impl ExpressResponse {
    /// res.location(url): the Location header, encoded. "back" is the page that the browser comes from.
    pub fn location(&mut self, incoming: &ExpressIncoming, url: &str) -> &mut Self {
        if url != "back" {
            return self.set_header("Location", &express_encode_url(url));
        }
        let back = incoming.get("referrer").filter(|page| !page.is_empty());
        self.set_header("Location", &express_encode_url(back.as_deref().unwrap_or("/")))
    }

    /// res.redirect(status, url): a short text or page for the clients that do not follow the Location.
    pub fn redirect(&mut self, incoming: &ExpressIncoming, status: i32, url: &str) {
        self.location(incoming, url);
        if self.body.is_some() {
            return;
        }
        let address = self.header("location").unwrap_or("").to_owned();
        self.vary_accept();
        let reason = u16::try_from(status).ok().and_then(|code| axum::http::StatusCode::from_u16(code).ok()).and_then(|code| code.canonical_reason());
        let message = format!("{}. Redirecting to ", reason.unwrap_or("undefined"));
        let body = match express_text_type(incoming.header("accept").as_deref().unwrap_or("")) {
            Some("text/html") => {
                self.set("Content-Type", "text/html");
                format!("<p>{message}{}</p>", express_escape_html(&address))
            }
            Some(plain) => {
                self.set("Content-Type", plain);
                message + &address
            }
            None => String::new(),
        };
        self.status = status;
        self.set_header("Content-Length", &body.len().to_string());
        self.end(body.as_bytes());
    }

    /// Vary: Accept, after the names that are already there.
    fn vary_accept(&mut self) {
        let vary = match self.header("vary") {
            None | Some("") => "Accept".to_owned(),
            Some(names) if names.split(',').any(|name| name.trim() == "*") => "*".to_owned(),
            Some(names) if names.split(',').any(|name| name.trim().eq_ignore_ascii_case("accept")) => return,
            Some(names) => format!("{names}, Accept"),
        };
        self.set_header("Vary", &vary);
    }
}

/// The type that an Accept header prefers between a text and a page, as the negotiator package
/// chooses it: the quality, then the precision, then the order of the header.
fn express_text_type(accept: &str) -> Option<&'static str> {
    if accept.is_empty() {
        return Some("text/plain");
    }
    let mut chosen: Option<(&'static str, f64, i32, usize)> = None;
    for (name, subtype) in [("text/plain", "plain"), ("text/html", "html")] {
        // The most precise range of the header that holds this type: precision, quality, position.
        let mut best: Option<(i32, f64, usize)> = None;
        for (position, range) in express_split(accept, ',').enumerate() {
            let Some((precision, quality)) = express_media_range(range.trim(), subtype) else { continue };
            let better = match best {
                None => precision > 0 || !(quality < 0.0),
                Some((p, q, _)) => precision > p || precision == p && !(quality < q),
            };
            if better {
                best = Some((precision, quality, position));
            }
        }
        let Some((precision, quality, position)) = best.filter(|(_, quality, _)| *quality > 0.0) else { continue };
        let first = chosen.map_or(true, |(_, q, p, at)| quality > q || quality == q && (precision > p || precision == p && position < at));
        if first {
            chosen = Some((name, quality, precision, position));
        }
    }
    chosen.map(|(name, ..)| name)
}

/// "text/*;q=0.5": its precision and its quality for text/<subtype>, None when it is another type.
fn express_media_range(range: &str, subtype: &str) -> Option<(i32, f64)> {
    let mut parts = express_split(range, ';');
    let (kind, sub) = parts.next()?.trim().split_once('/')?;
    if kind.is_empty() || sub.is_empty() || kind.contains(char::is_whitespace) || sub.contains(char::is_whitespace) {
        return None;
    }
    let part = |given: &str, wanted: &str, points: i32| if given.eq_ignore_ascii_case(wanted) { Some(points) } else if given == "*" { Some(0) } else { None };
    let mut precision = part(kind, "text", 4)? + part(sub, subtype, 2)?;
    let mut quality = 1.0;
    for param in parts {
        let (key, value) = param.trim().split_once('=').unwrap_or((param.trim(), ""));
        let value = value.strip_prefix('"').and_then(|value| value.strip_suffix('"')).unwrap_or(value);
        if key.eq_ignore_ascii_case("q") {
            // parseFloat: the number at the start.
            let digits = value.trim_start();
            let end = digits.find(|c: char| !c.is_ascii_digit() && c != '.').unwrap_or(digits.len());
            quality = digits[..end].parse().unwrap_or(f64::NAN);
            break;
        }
        // The types of the reply have no parameter.
        if value != "*" && !value.is_empty() {
            return None;
        }
        precision |= 1;
    }
    Some((precision, quality))
}

/// The parts of a header, a separator between quotes being a part of the text.
fn express_split(text: &str, separator: char) -> impl Iterator<Item = &str> {
    let mut quoted = false;
    text.split(move |c: char| {
        quoted ^= c == '"';
        c == separator && !quoted
    })
}`;
