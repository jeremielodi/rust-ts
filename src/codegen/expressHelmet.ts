// helmet 7: app.use(helmet()) and app.use(helmet({ ... })), the security headers of an
// Express application. The compiler reads the options as helmet() reads them, with its
// errors (compile errors here) and its warnings (printed when the server starts):
//
//   app.use(helmet({ xFrameOptions: { action: "deny" } }))
//     → .layer(from_fn_with_state(ExpressHelmet::new(&[("content-security-policy", "..."), ...]), express_helmet))
//
// helmet sets its headers before the handlers, which can replace them, and removes
// X-Powered-By. The layer sets them after the handler, on the replies that do not have
// them: the headers of the handlers and of finalhandler's error pages (their
// Content-Security-Policy) win, as in Express. The options are literals yet: true,
// false, strings, numbers, arrays and objects written in place.

import type { Expr, ObjectExpr } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { rustStringLiteral } from "./expr.js";
import type { ExpressImports, Middleware } from "./express.js";
import { imported } from "./stmt.js";
import { LITERALS_HINT, LiteralReader, isOptions, type Options, type Value } from "./literalOptions.js";

export interface HelmetHeaders {
  /** Lowercase names and their values, in the order helmet sets them. */
  headers: [string, string][];
  /** helmet removes X-Powered-By, except with xPoweredBy: false. */
  hidePoweredBy: boolean;
  /** What helmet() prints with console.warn as it reads the options. */
  warnings: string[];
}

/** `app.use(helmet())`, `app.use(helmet({ ... }))`: undefined for the other middleware. */
export function helmetUse(arg: Expr, imports: ExpressImports, allowed: Set<Expr>): Middleware | undefined {
  const helmet = imports.helmet;
  if (!helmet) return undefined;
  if (arg.kind === "Identifier" && arg.name === helmet)
    fail("It appears you have done something like `app.use(helmet)`, but it should be `app.use(helmet())`.", arg.pos);
  if (arg.kind !== "CallExpr") return undefined;
  const c = arg.callee;
  // helmet.frameguard({ action: "deny" }): one header alone.
  if (c.kind === "MemberExpr" && c.object.kind === "Identifier" && c.object.name === helmet)
    fail(`helmet.${c.property}() is not supported yet`, arg.pos, `helmet() sets every header: app.use(helmet({ ${c.property}: { ... } }))`);
  if (c.kind !== "Identifier" || c.name !== helmet) return undefined;
  const [options] = arg.args;
  if (arg.awaited || arg.typeArgs || arg.args.length > 1 || (options && options.kind !== "ObjectExpr"))
    fail("expected helmet() or helmet({ ... })", arg.pos, LITERALS_HINT);
  allowed.add(c);
  return { kind: "helmet", helmet: readHelmet(options as ObjectExpr | undefined, reader(helmet, allowed, arg.pos)) };
}

/** helmet() among other middleware: in a route, a router or app.use("/api", ...). */
export function refuseHelmetChain(m: Expr, imports: ExpressImports): void {
  const helmet = imports.helmet;
  const callee = m.kind === "CallExpr" ? m.callee : m;
  const root = callee.kind === "MemberExpr" ? callee.object : callee;
  if (helmet && root.kind === "Identifier" && root.name === helmet)
    fail("give helmet() alone to app.use, before the routes", m.pos, "app.use(helmet());");
}

/** `from_fn_with_state(ExpressHelmet::new(&[...]), express_helmet)`, one header per line. */
export function emitHelmetLayer(helmet: HelmetHeaders, ctx: Ctx): string {
  const withState = imported("from_fn_with_state", "axum::middleware::from_fn_with_state", ctx);
  const list = helmet.headers.length
    ? `&[\n${helmet.headers.map(([name, value]) => `            (${rustStringLiteral(name)}, ${rustStringLiteral(value)}),\n`).join("")}        ]`
    : "&[]";
  const keep = helmet.hidePoweredBy ? "" : ".keep_powered_by()";
  const warn = helmet.warnings.length ? `.warn(&[${helmet.warnings.map(rustStringLiteral).join(", ")}])` : "";
  return `${withState}(\n        ExpressHelmet::new(${list})${keep}${warn},\n        express_helmet,\n    )`;
}

// ---------- the options, read as helmet 7.2 reads them ----------

/** helmet.contentSecurityPolicy.dangerouslyDisableDefaultSrc */
const DISABLE_DEFAULT_SRC = Symbol("dangerouslyDisableDefaultSrc");

const OPTIONS = ["contentSecurityPolicy", "crossOriginEmbedderPolicy", "crossOriginOpenerPolicy", "crossOriginResourcePolicy",
  "originAgentCluster", "referrerPolicy", "strictTransportSecurity", "hsts", "xContentTypeOptions", "noSniff",
  "xDnsPrefetchControl", "dnsPrefetchControl", "xDownloadOptions", "ieNoOpen", "xFrameOptions", "frameguard",
  "xPermittedCrossDomainPolicies", "permittedCrossDomainPolicies", "xPoweredBy", "hidePoweredBy", "xXssProtection", "xssFilter"];

const DEFAULT_DIRECTIVES: [string, string[]][] = [
  ["default-src", ["'self'"]],
  ["base-uri", ["'self'"]],
  ["font-src", ["'self'", "https:", "data:"]],
  ["form-action", ["'self'"]],
  ["frame-ancestors", ["'self'"]],
  ["img-src", ["'self'", "data:"]],
  ["object-src", ["'none'"]],
  ["script-src", ["'self'"]],
  ["script-src-attr", ["'none'"]],
  ["style-src", ["'self'", "https:", "'unsafe-inline'"]],
  ["upgrade-insecure-requests", []],
];
const SHOULD_BE_QUOTED = new Set(["none", "self", "strict-dynamic", "report-sample", "inline-speculation-rules", "unsafe-inline",
  "unsafe-eval", "unsafe-hashes", "wasm-unsafe-eval"]);
const COEP = ["require-corp", "credentialless", "unsafe-none"];
const COOP = ["same-origin", "same-origin-allow-popups", "unsafe-none"];
const CORP = ["same-origin", "same-site", "cross-origin"];
const REFERRER_TOKENS = ["no-referrer", "no-referrer-when-downgrade", "same-origin", "origin", "strict-origin",
  "origin-when-cross-origin", "strict-origin-when-cross-origin", "unsafe-url", ""];
const PERMITTED_POLICIES = ["none", "master-only", "by-content-type", "all"];

const truthy = (v: Value | undefined) => Boolean(v);
const stringify = (v: Value) => String(JSON.stringify(v));

/** The options as JavaScript values, as helmet receives them, and where each one is written. */
function reader(helmet: string, allowed: Set<Expr>, pos: number): LiteralReader {
  return new LiteralReader("helmet", pos, e => {
    if (e.kind !== "MemberExpr") return undefined;
    const o = e.object;
    if (e.property !== "dangerouslyDisableDefaultSrc" || o.kind !== "MemberExpr" || o.property !== "contentSecurityPolicy" ||
        o.object.kind !== "Identifier" || o.object.name !== helmet) return undefined;
    allowed.add(o.object);
    return DISABLE_DEFAULT_SRC;
  }, "the nonces of Content-Security-Policy are not supported yet");
}

function readHelmet(arg: ObjectExpr | undefined, reader: LiteralReader): HelmetHeaders {
  const options = (arg ? reader.read(arg) : Object.create(null)) as Options;
  reader.known(options, OPTIONS, "helmet");
  const headers: [string, string][] = [];
  const warnings: string[] = [];

  /** An option: absent (on by default or not), true, false or the options of its header. */
  const option = (name: string, alias: string | undefined, header: string, byDefault: boolean, takesOptions: boolean) => {
    if (alias && name in options && alias in options)
      fail(`${header} option was specified twice. Remove \`${alias}\` to silence this warning.`, reader.key(options, alias));
    const key = name in options ? name : alias && alias in options ? alias : undefined;
    if (key === undefined) return { on: byDefault };
    const value = options[key]!;
    if (typeof value === "boolean") return { on: value };
    if (!takesOptions) {
      warnings.push(`${header} does not take options. Remove the property to silence this warning.`);
      return { on: true };
    }
    if (!isOptions(value)) fail(`helmet expects true, false or an object for ${key}`, reader.at(options, key), `${key}: { ... }`);
    return { on: true, options: value };
  };

  /** Cross-Origin-*-Policy: { policy }, the first one by default. */
  const policy = (o: Options | undefined, header: string, owner: string, allowed: string[]) => {
    if (o) reader.known(o, ["policy"], owner);
    if (!o || !("policy" in o)) return allowed[0]!;
    const value = o.policy!;
    if (typeof value === "string" && allowed.includes(value)) return value;
    return fail(`${header} does not support the ${stringify(value)} policy`, reader.at(o, "policy"));
  };

  const contentSecurityPolicy = (o: Options, pos: number): [string, string] => {
    reader.known(o, ["useDefaults", "directives", "reportOnly"], "contentSecurityPolicy");
    const name = truthy(o.reportOnly) ? "content-security-policy-report-only" : "content-security-policy";
    const useDefaults = "useDefaults" in o ? truthy(o.useDefaults) : true;
    const raw = "directives" in o ? o.directives! : Object.fromEntries(DEFAULT_DIRECTIVES) as Options;
    if (!isOptions(raw)) fail("helmet expects an object for contentSecurityPolicy.directives", reader.at(o, "directives"));
    const result = new Map<string, string[]>();
    const seen = new Set<string>();
    const disabled = new Set<string>();
    for (const rawName in raw) {
      const at = reader.at(raw, rawName);
      if (!rawName.length || /[^a-zA-Z0-9-]/.test(rawName))
        fail(`Content-Security-Policy received an invalid directive name ${JSON.stringify(rawName)}`, reader.key(raw, rawName));
      const directive = rawName.replace(/[A-Z]/g, letter => "-" + letter.toLowerCase());
      if (seen.has(directive)) fail(`Content-Security-Policy received a duplicate directive ${JSON.stringify(directive)}`, reader.key(raw, rawName));
      seen.add(directive);
      const invalid = () => fail(`Content-Security-Policy received an invalid directive value for ${JSON.stringify(directive)}`, at);
      const value = raw[rawName]!;
      if (value === DISABLE_DEFAULT_SRC) {
        if (directive !== "default-src")
          fail(`Content-Security-Policy: tried to disable ${JSON.stringify(directive)} as if it were default-src; simply omit the key`, at);
        disabled.add(directive);
        continue;
      }
      const values = typeof value === "string" ? [value] : Array.isArray(value) ? value : invalid();
      for (const item of values) {
        const element = typeof item === "string" && !/;|,/.test(item) ? item : invalid();
        if (/[^\t\x20-\x7e]/.test(element))
          fail(`the directive ${directive} of Content-Security-Policy can only hold ASCII characters yet`, at,
            "write the addresses in ASCII: punycode for the domains, percent-encoding for the paths");
        if (SHOULD_BE_QUOTED.has(element) || /^(nonce|sha256|sha384|sha512)-/.test(element))
          warnings.push(`Content-Security-Policy got directive value \`${element}\` which should be single-quoted and changed to \`'${element}'\`. This will be an error in future versions of Helmet.`);
      }
      result.set(directive, values as string[]);
    }
    if (useDefaults) for (const [directive, values] of DEFAULT_DIRECTIVES) if (!result.has(directive) && !disabled.has(directive)) result.set(directive, values);
    if (!result.size) fail("Content-Security-Policy has no directives. Either set some or disable the header", pos);
    if (!result.has("default-src") && !disabled.has("default-src"))
      fail("Content-Security-Policy needs a default-src but none was provided. If you really want to disable it, set it to `contentSecurityPolicy.dangerouslyDisableDefaultSrc`.", pos);
    return [name, [...result].map(([directive, values]) => directive + values.map(v => " " + v).join("")).join(";")];
  };

  const referrerPolicy = (o: Options | undefined) => {
    if (o) reader.known(o, ["policy"], "referrerPolicy");
    const at = reader.at(o, "policy");
    const value = o && "policy" in o ? o.policy! : ["no-referrer"];
    const tokens = typeof value === "string" ? [value] : Array.isArray(value) ? value
      : fail("helmet expects a string or an array for referrerPolicy.policy", at);
    if (!tokens.length) fail("Referrer-Policy received no policy tokens", at);
    const seen = new Set<Value>();
    for (const token of tokens) {
      if (typeof token !== "string" || !REFERRER_TOKENS.includes(token)) fail(`Referrer-Policy received an unexpected policy token ${stringify(token)}`, at);
      if (seen.has(token)) fail(`Referrer-Policy received a duplicate policy token ${stringify(token)}`, at);
      seen.add(token);
    }
    return tokens.join(",");
  };

  const strictTransportSecurity = (o: Options = Object.create(null)) => {
    if ("maxage" in o) fail("Strict-Transport-Security received an unsupported property, `maxage`. Did you mean to pass `maxAge`?", reader.key(o, "maxage"));
    if ("includeSubdomains" in o)
      warnings.push('Strict-Transport-Security middleware should use `includeSubDomains` instead of `includeSubdomains`. (The correct one has an uppercase "D".)');
    reader.known(o, ["maxAge", "includeSubDomains", "preload", "includeSubdomains"], "strictTransportSecurity");
    const maxAge = "maxAge" in o ? o.maxAge! : 180 * 24 * 60 * 60;
    if (typeof maxAge !== "number" || !(maxAge >= 0 && Number.isFinite(maxAge)))
      fail(`Strict-Transport-Security: ${stringify(maxAge)} is not a valid value for maxAge. Please choose a positive integer.`, reader.at(o, "maxAge"));
    const directives = [`max-age=${Math.floor(maxAge)}`];
    if (!("includeSubDomains" in o) || truthy(o.includeSubDomains)) directives.push("includeSubDomains");
    if (truthy(o.preload)) directives.push("preload");
    return directives.join("; ");
  };

  const xFrameOptions = (o: Options | undefined) => {
    if (o) reader.known(o, ["action"], "xFrameOptions");
    const action = o && "action" in o ? o.action! : "sameorigin";
    const normalized = typeof action === "string" ? action.toUpperCase() : action;
    if (normalized === "SAME-ORIGIN") return "SAMEORIGIN";
    if (normalized === "DENY" || normalized === "SAMEORIGIN") return normalized;
    return fail(`X-Frame-Options received an invalid action ${stringify(action)}`, reader.at(o, "action"));
  };

  const xPermittedCrossDomainPolicies = (o: Options | undefined, owner: string) => {
    if (o) reader.known(o, ["permittedPolicies"], owner);
    const value = o && "permittedPolicies" in o ? o.permittedPolicies! : "none";
    if (typeof value === "string" && PERMITTED_POLICIES.includes(value)) return value;
    return fail(`X-Permitted-Cross-Domain-Policies does not support ${stringify(value)}`, reader.at(o, "permittedPolicies"));
  };

  // In the order of helmet's middleware.
  const csp = option("contentSecurityPolicy", undefined, "Content-Security-Policy", true, true);
  if (csp.on) headers.push(contentSecurityPolicy(csp.options ?? Object.create(null), reader.at(options, "contentSecurityPolicy")));
  const coep = option("crossOriginEmbedderPolicy", undefined, "Cross-Origin-Embedder-Policy", false, true);
  if (coep.on) headers.push(["cross-origin-embedder-policy", policy(coep.options, "Cross-Origin-Embedder-Policy", "crossOriginEmbedderPolicy", COEP)]);
  const coop = option("crossOriginOpenerPolicy", undefined, "Cross-Origin-Opener-Policy", true, true);
  if (coop.on) headers.push(["cross-origin-opener-policy", policy(coop.options, "Cross-Origin-Opener-Policy", "crossOriginOpenerPolicy", COOP)]);
  const corp = option("crossOriginResourcePolicy", undefined, "Cross-Origin-Resource-Policy", true, true);
  if (corp.on) headers.push(["cross-origin-resource-policy", policy(corp.options, "Cross-Origin-Resource-Policy", "crossOriginResourcePolicy", CORP)]);
  if (option("originAgentCluster", undefined, "Origin-Agent-Cluster", true, false).on) headers.push(["origin-agent-cluster", "?1"]);
  const referrer = option("referrerPolicy", undefined, "Referrer-Policy", true, true);
  if (referrer.on) headers.push(["referrer-policy", referrerPolicy(referrer.options)]);
  const hsts = option("strictTransportSecurity", "hsts", "Strict-Transport-Security", true, true);
  if (hsts.on) headers.push(["strict-transport-security", strictTransportSecurity(hsts.options)]);
  if (option("xContentTypeOptions", "noSniff", "X-Content-Type-Options", true, false).on) headers.push(["x-content-type-options", "nosniff"]);
  const dns = option("xDnsPrefetchControl", "dnsPrefetchControl", "X-DNS-Prefetch-Control", true, true);
  if (dns.options) reader.known(dns.options, ["allow"], "xDnsPrefetchControl" in options ? "xDnsPrefetchControl" : "dnsPrefetchControl");
  if (dns.on) headers.push(["x-dns-prefetch-control", truthy(dns.options?.allow) ? "on" : "off"]);
  if (option("xDownloadOptions", "ieNoOpen", "X-Download-Options", true, false).on) headers.push(["x-download-options", "noopen"]);
  const frame = option("xFrameOptions", "frameguard", "X-Frame-Options", true, true);
  if (frame.on) headers.push(["x-frame-options", xFrameOptions(frame.options)]);
  const permitted = option("xPermittedCrossDomainPolicies", "permittedCrossDomainPolicies", "X-Permitted-Cross-Domain-Policies", true, true);
  if (permitted.on) headers.push(["x-permitted-cross-domain-policies",
    xPermittedCrossDomainPolicies(permitted.options, "xPermittedCrossDomainPolicies" in options ? "xPermittedCrossDomainPolicies" : "permittedCrossDomainPolicies")]);
  const poweredBy = option("xPoweredBy", "hidePoweredBy", "X-Powered-By", true, false);
  if (option("xXssProtection", "xssFilter", "X-XSS-Protection", true, false).on) headers.push(["x-xss-protection", "0"]);
  return { headers, hidePoweredBy: poweredBy.on, warnings };
}

// ---------- runtime ----------

export function helmetRuntime(rust: string): string {
  if (!/\bExpressHelmet\b/.test(rust)) return "";
  return String.raw`

/// helmet(): its headers, in the order helmet sets them, and no X-Powered-By.
#[derive(Clone)]
#[allow(dead_code)]
pub struct ExpressHelmet {
    headers: &'static [(&'static str, &'static str)],
    hide_powered_by: bool,
}

#[allow(dead_code)]
impl ExpressHelmet {
    pub fn new(headers: &'static [(&'static str, &'static str)]) -> Self {
        Self { headers, hide_powered_by: true }
    }

    /// helmet({ xPoweredBy: false }): the X-Powered-By header of Express stays.
    pub fn keep_powered_by(self) -> Self {
        Self { hide_powered_by: false, ..self }
    }

    /// What helmet prints as it reads its options, when the server starts.
    pub fn warn(self, warnings: &[&str]) -> Self {
        for warning in warnings {
            eprintln!("{warning}");
        }
        self
    }
}

/// helmet sets its headers before the handlers, which can replace them, as the error
/// pages replace its Content-Security-Policy: the layer adds those the reply lacks.
#[allow(dead_code)]
pub async fn express_helmet(
    axum::extract::State(helmet): axum::extract::State<ExpressHelmet>,
    request: axum::extract::Request,
    next: axum::middleware::Next,
) -> axum::response::Response {
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    if helmet.hide_powered_by && headers.get("x-powered-by").is_some_and(|value| value == "Express") {
        headers.remove("x-powered-by");
    }
    for &(name, value) in helmet.headers {
        if !headers.contains_key(name) {
            headers.insert(name, axum::http::HeaderValue::from_static(value));
        }
    }
    response
}`;
}
