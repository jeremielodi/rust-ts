// What handlers and middleware read from the Express request: `req.query.search`,
// `req.headers.authorization`, `req.get("X-Name")`, `req.path`, `req.url`,
// `req.originalUrl` and `req.method`. Each read becomes a call on an ExpressIncoming
// (the method, URI and headers of the request, and the mount path of its router or
// middleware) that the handler takes as an extractor, the layers build from the Axum
// request, and the middleware borrow:
//
//   async fn list(incoming: ExpressIncoming) -> ExpressResponse {
//       let search: Option<String> = incoming.query("search");
//
// `req.query.x` is read with a cast, as in TypeScript: `req.query.x as string | undefined`,
// or compared with a string (`req.query.format === "csv"`).

import type { Block, CallExpr, Expr, Stmt, TypeNode } from "../ast.js";
import { fail, forEachExpr, type Ctx } from "./context.js";
import { requireJsonType } from "./expr.js";
import type { Middleware } from "./express.js";
import { checkCookieRead } from "./expressCookieParser.js";
import { STRING, renderType, resolveType, ty, type Ty } from "./types.js";

/** The parts of the request that the Rust code reads, by placeholder call. */
type Read = { kind: "query" | "header" | "get" | "cookie" | "signedCookie"; name: string; json?: TypeNode } | { kind: "path" | "url" | "originalUrl" | "method" | "fullPath" };

const reads = new WeakMap<Expr, Read>();

/** The type of the request in handlers and middleware (see resolveType). */
export const INCOMING_TYPE = "express.Incoming";
export const INCOMING = ty("ExpressIncoming");

/** `req.path` in an error handler of the application, which sees the whole path. */
export const WHOLE_PATH = "fullPath";

const TEXT: Record<string, true> = { path: true, url: true, originalUrl: true, method: true, [WHOLE_PATH]: true };
const RUST_METHODS: Record<Read["kind"], string> = {
  query: "query", header: "header", get: "get", path: "path", url: "url", originalUrl: "original_url", method: "method", fullPath: "full_path",
  cookie: "cookie", signedCookie: "signed_cookie",
};

/** `req.query.x`, `req.headers["x-id"]`, `req.get("X-Id")`, `req.path`: what the expression reads. */
function readOf(e: Expr, req: string): Read | undefined {
  const isReq = (x: Expr) => x.kind === "Identifier" && x.name === req;
  if (e.kind === "MemberExpr" && isReq(e.object) && TEXT[e.property]) return { kind: e.property as "path" };
  const holder = e.kind === "MemberExpr" || e.kind === "IndexExpr" ? e.object : undefined;
  if (holder?.kind === "MemberExpr" && isReq(holder.object) && ["query", "headers", "cookies", "signedCookies"].includes(holder.property)) {
    const name = e.kind === "MemberExpr" ? e.property
      : e.kind === "IndexExpr" && e.index.kind === "Literal" && typeof e.index.value === "string" ? e.index.value : undefined;
    if (name === undefined) fail(`read req.${holder.property} with a name`, e.pos, `req.${holder.property}.name, or req.${holder.property}["x-name"]`);
    if (holder.property === "cookies") return { kind: "cookie", name };
    if (holder.property === "signedCookies") return { kind: "signedCookie", name };
    return holder.property === "query" ? { kind: "query", name } : { kind: "header", name: name.toLowerCase() };
  }
  if (e.kind === "CallExpr" && e.callee.kind === "MemberExpr" && isReq(e.callee.object) &&
      (e.callee.property === "get" || e.callee.property === "header")) {
    const [arg] = e.args;
    if (e.args.length !== 1 || arg?.kind !== "Literal" || typeof arg.value !== "string")
      fail(`req.${e.callee.property} expects the name of a header`, e.pos, 'req.get("Authorization")');
    return { kind: "get", name: arg.value.toLowerCase() };
  }
  return undefined;
}

/** `string | undefined` (Option<string> after the parser). */
function optionalString(t: TypeNode): boolean {
  return t.kind === "TypeRef" && t.name === "Option" && t.args.length === 1 && t.args[0]!.kind === "TypeRef" && t.args[0]!.name === "string";
}

/** Replaces the node in place (its parent keeps pointing at it). */
function replace(node: Expr, by: Expr): void {
  for (const key of Object.keys(node)) delete (node as Record<string, unknown>)[key];
  Object.assign(node, by);
}

/**
 * Turns the request reads of a handler or middleware body into calls on the incoming
 * request, named by `incoming()` on first use. Returns whether there were any.
 */
export function lowerRequestReads(body: Block | Stmt[], req: string | undefined, incoming: () => string, middleware: Middleware[]): boolean {
  if (!req) return false;
  const found: { e: Expr; read: Read }[] = [];
  forEachExpr(body, e => {
    const read = readOf(e, req);
    if (read) found.push({ e, read });
  });
  if (!found.length) return false;
  // Where an optional value can be read as it is: a cast, or a comparison with a string.
  const casts = new Map<Expr, Expr & { kind: "CastExpr" }>();
  const compared = new Set<Expr>();
  forEachExpr(body, e => {
    if (e.kind === "CastExpr") casts.set(e.value, e);
    if (e.kind === "BinaryExpr" && ["===", "!==", "==", "!="].includes(e.op)) {
      const text = (x: Expr) => x.kind === "Literal" && x.litKind === "string";
      if (text(e.right)) compared.add(e.left);
      if (text(e.left)) compared.add(e.right);
    }
  });
  const name = incoming();
  for (const { e, read } of found) {
    const cast = casts.get(e);
    const cookie = read.kind === "cookie" || read.kind === "signedCookie";
    if (cookie) {
      const signed = read.kind === "signedCookie";
      checkCookieRead(`req.${signed ? "signedCookies" : "cookies"}`, signed, middleware, e.pos);
      // req.cookies.cart as Cart | undefined: the object of a cookie.
      if (cast?.target.kind === "TypeRef" && cast.target.name === "Option" && !optionalString(cast.target)) read.json = cast.target.args[0]!;
    }
    const what = cookie ? `req.${read.kind}s.${read.name}` : read.kind === "query" ? `req.query.${read.name}` : read.kind === "header" ? `req.headers["${read.name}"]` : read.kind === "get" ? `req.get("${read.name}")` : "";
    if (cast && !TEXT[read.kind] && !optionalString(cast.target) && !("json" in read))
      fail(`${what} may be missing: cast it to string | undefined`, cast.pos, `${what} as string | undefined, then ?? "default"`);
    if (read.kind === "query" && !cast && !compared.has(e))
      fail(`cast ${what} to read it`, e.pos, `${what} as string | undefined`);
    const placeholder: CallExpr = {
      kind: "CallExpr", pos: e.pos,
      callee: { kind: "MemberExpr", object: { kind: "Identifier", name, pos: e.pos }, property: RUST_METHODS[read.kind], pos: e.pos },
      args: "name" in read ? [{ kind: "Literal", litKind: "string", value: read.name, raw: JSON.stringify(read.name), pos: e.pos }] : [],
    };
    // The cast only told TypeScript the type: the call gives the Option<String> itself.
    replace(cast && !TEXT[read.kind] ? cast : e, placeholder);
    reads.set(cast && !TEXT[read.kind] ? cast : e, read);
  }
  return true;
}

/** The type of a request read: Option<String> for the query and the headers, a string otherwise. */
export function requestReadType(e: Expr, ctx: Ctx): Ty | undefined {
  const read = reads.get(e);
  if (!read) return undefined;
  if ("json" in read && read.json) return ty("Option", resolveType(read.json, ctx.types));
  return TEXT[read.kind] ? STRING : ty("Option", STRING);
}

/** `incoming.path()` is a `&str`: an owned String where one is needed (`url()` already is one). */
export function borrowedRead(e: Expr): boolean {
  const read = reads.get(e);
  return !!read && !!TEXT[read.kind] && read.kind !== "url";
}

/** `incoming.query("search")`: the call on the incoming request. */
export function emitRequestRead(e: Expr, ctx: Ctx, quote: (text: string) => string): string | undefined {
  const read = reads.get(e);
  if (!read || e.kind !== "CallExpr" || e.callee.kind !== "MemberExpr" || e.callee.object.kind !== "Identifier") return undefined;
  const v = ctx.lookup(e.callee.object.name);
  const receiver = v?.rustName ?? e.callee.object.name;
  if ("json" in read && read.json) {
    const t = resolveType(read.json, ctx.types);
    requireJsonType(t, ctx, e.pos, "a cookie");
    return `${receiver}.${RUST_METHODS[read.kind]}_json::<${renderType(t, ctx.uses)}>(${quote(read.name)})`;
  }
  return `${receiver}.${RUST_METHODS[read.kind]}(${"name" in read ? quote(read.name) : ""})`;
}

/** The runtime of ExpressIncoming, when the generated code uses it. */
export function incomingRuntime(rust: string): string {
  if (!/\bExpressIncoming\b/.test(rust)) return "";
  return `

/// The request as Express shows it to handlers and middleware: req.method, req.path,
/// req.url, req.originalUrl, req.query and the headers.
#[allow(dead_code)]
pub struct ExpressIncoming {
    method: axum::http::Method,
    uri: axum::http::Uri,
    headers: axum::http::HeaderMap,
    /// The length of the mount path of the router or the middleware, removed from req.path.
    mount: usize,
    /// The address of the client (req.ip): the key of the rate limiters.
    ip: Option<std::net::IpAddr>,
}

#[allow(dead_code)]
impl ExpressIncoming {
    /// The request seen by a middleware of app.use("/api", ...).
    pub fn new(request: &axum::extract::Request, mount: &str) -> Self {
        Self { method: request.method().clone(), uri: request.uri().clone(), headers: request.headers().clone(), mount: 0,
            ip: express_client(request.extensions()) }.under(mount)
    }

    /// The request seen by the routes of a router mounted on \`mount\` (matched without case, as Express).
    pub fn under(mut self, mount: &str) -> Self {
        let path = self.uri.path();
        if mount != "/" && path.len() >= mount.len() && path.as_bytes()[..mount.len()].eq_ignore_ascii_case(mount.as_bytes()) {
            self.mount = mount.len();
        }
        self
    }

    /// The address of the client, without its port.
    pub fn ip(&self) -> Option<std::net::IpAddr> {
        self.ip
    }

    /// req.method
    pub fn method(&self) -> &str {
        self.method.as_str()
    }

    /// req.path: the path under the mount path, "/" for the mount path itself.
    pub fn path(&self) -> &str {
        let rest = &self.uri.path()[self.mount..];
        if rest.is_empty() { "/" } else { rest }
    }

${/\.full_path\(\)/.test(rust) ? `    /// req.path in an error handler of the application: the path as received.
    pub fn full_path(&self) -> &str {
        self.uri.path()
    }

` : ""}    /// req.url: the path under the mount path, with the query string.
    pub fn url(&self) -> String {
        let rest = &self.original_url()[self.mount..];
        if rest.is_empty() || rest.starts_with('?') { format!("/{rest}") } else { rest.to_owned() }
    }

    /// req.originalUrl: the path and the query string, as received.
    pub fn original_url(&self) -> &str {
        self.uri.path_and_query().map_or("/", |path| path.as_str())
    }

    /// req.query.name: its first value, decoded like Express (\`+\` is a space).
    pub fn query(&self, name: &str) -> Option<String> {
        let query = self.uri.query()?;
        query.split('&').find_map(|pair| {
            let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
            (!key.is_empty() && express_decode(key) == name).then(|| express_decode(value))
        })
    }

    /// req.headers.name: the values joined like Node.js (\`, \`, \`; \` for cookie, the first one
    /// for the headers that cannot repeat).
    pub fn header(&self, name: &str) -> Option<String> {
        let mut values = self.headers.get_all(name).iter().map(|value| value.as_bytes().iter().map(|&b| b as char).collect::<String>());
        let first = values.next()?;
        const SINGLE: [&str; 18] = ["age", "authorization", "content-length", "content-type", "etag", "expires", "from", "host",
            "if-modified-since", "if-unmodified-since", "last-modified", "location", "max-forwards", "proxy-authorization",
            "referer", "retry-after", "server", "user-agent"];
        if SINGLE.contains(&name) {
            return Some(first);
        }
        let separator = if name == "cookie" { "; " } else { ", " };
        Some(values.fold(first, |all, value| all + separator + &value))
    }

    /// req.get(name): a header, \`referrer\` and \`referer\` being the same.
    pub fn get(&self, name: &str) -> Option<String> {
        match name {
            "referer" | "referrer" => self.header("referrer").or_else(|| self.header("referer")),
            _ => self.header(name),
        }
    }
}

impl<S: Send + Sync> axum::extract::FromRequestParts<S> for ExpressIncoming {
    type Rejection = std::convert::Infallible;

    async fn from_request_parts(parts: &mut axum::http::request::Parts, _state: &S) -> Result<Self, Self::Rejection> {
        Ok(Self { method: parts.method.clone(), uri: parts.uri.clone(), headers: parts.headers.clone(), mount: 0,
            ip: express_client(&parts.extensions) })
    }
}

/// The address that express_serve gives each connection.
fn express_client(extensions: &axum::http::Extensions) -> Option<std::net::IpAddr> {
    extensions.get::<axum::extract::ConnectInfo<std::net::SocketAddr>>().map(|info| info.0.ip())
}

/// decodeURIComponent after \`+\` → space, as the qs parser of Express: the text as is when
/// it is not valid (a lone %, or bytes that are not UTF-8).
fn express_decode(text: &str) -> String {
    let spaced = text.replace('+', " ");
    if !spaced.contains('%') {
        return spaced;
    }
    let bytes = spaced.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = |b: u8| (b as char).to_digit(16);
            match (bytes.get(i + 1).copied().and_then(hex), bytes.get(i + 2).copied().and_then(hex)) {
                (Some(high), Some(low)) => {
                    out.push((high * 16 + low) as u8);
                    i += 3;
                    continue;
                }
                _ => return spaced,
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or(spaced)
}`;
}

/** The incoming request a lowered body names, for the handlers and middleware that need it. */
export function incomingParam(name: string, pos: number): { name: string; type: TypeNode; pos: number } {
  return { name, type: { kind: "TypeRef", name: INCOMING_TYPE, args: [], pos }, pos };
}
