// express-rate-limit 6: `import rateLimit from "express-rate-limit"`. A limiter counts the
// requests of each client IP address in memory, as its MemoryStore: in a window of
// windowMs that is the same for every client, the first one starting with the server.
// It can be given to app.use(...), to app.use("/api", limiter, router), to router.use(...)
// and to the routes. The compiler reads the options as rateLimit() reads them; each
// limiter becomes a static, and its middleware a step of a layer or of a handler:
//
//   const apiLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 100, standardHeaders: true });
//     → static API_LIMITER: LazyLock<ExpressRateLimit> = LazyLock::new(|| {
//           ExpressRateLimit::new().window_ms(900000).max(100).standard_headers("draft-6")
//       });
//   app.use("/api", apiLimiter, router);
//     → if !API_LIMITER.check(&incoming, &mut res) { return res.into_response(); }
//
// The options are literals yet: keyGenerator, skip, handler, max(req) and the other
// stores are not supported yet.

import type { CallExpr, Comment, Expr, FnDecl, ObjectExpr } from "../ast.js";
import { fail, forEachExpr, rustName, type Ctx } from "./context.js";
import { rustStringLiteral } from "./expr.js";
import { EXPRESS_RES, type ExpressApp } from "./express.js";
import type { ExpressScope } from "./expressModules.js";
import { INCOMING } from "./expressRequest.js";
import { LITERALS_HINT, LiteralReader, isOptions, type Options } from "./literalOptions.js";
import { type Out, imported } from "./stmt.js";
import { BOOL } from "./types.js";

interface Limiter {
  /** The static that holds it: API_LIMITER. */
  staticName: string;
  /** The function of its steps, whose Rust path is `API_LIMITER.check`. */
  callee: string;
  /** The calls of its builder, after ExpressRateLimit::new(). */
  calls: string[];
  /** Names the layer of app.use(apiLimiter): api_limiter_layer. */
  fn: FnDecl;
  comments?: Comment[];
  after?: Comment[];
}

interface Limiters {
  ctx: Ctx;
  /** The local name of rateLimit. */
  local: string;
  /** `const apiLimiter = rateLimit({ ... })` by name, and the calls written in place. */
  declared: Map<string, Limiter>;
  inline: Map<Expr, Limiter>;
  all: Limiter[];
  emitted?: boolean;
}

const limiters = new WeakMap<ExpressApp, Limiters>();
/** The functions of the limiters' steps: their layers keep the headers they set (expressCarry.ts). */
const stepFns = new WeakSet<FnDecl>();

/**
 * `const apiLimiter = rateLimit({ ... })` in the entry file: the declaration goes, its
 * limiter becomes a static.
 */
export function declareRateLimits(scope: ExpressScope, ctx: Ctx): void {
  const local = scope.imports.rateLimit;
  if (!local) return;
  const registry: Limiters = { ctx, local, declared: new Map(), inline: new Map(), all: [] };
  limiters.set(scope.app, registry);
  for (const s of scope.stmts) {
    if (s.kind !== "LetDecl" || s.init?.kind !== "CallExpr" || s.init.callee.kind !== "Identifier" || s.init.callee.name !== local) continue;
    if (s.mutable || s.pattern) fail("declare the rate limiter with const", s.pos, `const limiter = ${local}({ ... });`);
    const limiter = create(registry, s.init, s.name, rustName(s.name).replace(/^r#/, "").toUpperCase());
    limiter.comments = s.comments;
    limiter.after = s.after;
    registry.declared.set(s.name, limiter);
    scope.removed.add(s);
    scope.top.delete(s.name);
    scope.allowed.add(s.init.callee);
  }
}

/**
 * A limiter among the middleware of a layer or of a route: `apiLimiter`, or
 * `rateLimit({ ... })` written in place. Undefined for the other middleware.
 */
export function rateLimitStep(m: Expr, owner: ExpressScope, holder: ExpressScope, app: ExpressApp): { fn: FnDecl; callee: string } | undefined {
  const registry = limiters.get(app);
  if (!registry || !owner.entry) return undefined;
  const { local } = registry;
  let limiter: Limiter | undefined;
  if (m.kind === "Identifier" && m.name === local)
    fail(`\`${local}\` makes a rate limiter: call it`, m.pos, `${local}({ windowMs: 60 * 1000, max: 5 })`);
  if (m.kind === "Identifier") limiter = registry.declared.get(m.name);
  if (m.kind === "CallExpr" && m.callee.kind === "Identifier" && m.callee.name === local) {
    limiter = registry.inline.get(m);
    if (!limiter) registry.inline.set(m, limiter = create(registry, m, local, "RATE_LIMIT"));
  }
  if (!limiter) return undefined;
  if (!holder.entry) fail("a rate limiter is not supported yet in a route whose handler is in another module", m.pos,
    'give it to app.use before the router: app.use("/api", limiter, router)');
  return { fn: limiter.fn, callee: limiter.callee };
}

/** The function of a limiter's step. */
export function isRateLimitStep(fn: FnDecl): boolean {
  return stepFns.has(fn);
}

/** `console.log(apiLimiter)`: a limiter can only be given to app.use and to the routes. */
export function refuseRateLimitUses(bodies: FnDecl[], app: ExpressApp): void {
  const registry = limiters.get(app);
  if (!registry?.declared.size) return;
  for (const fn of bodies) forEachExpr(fn.body, e => {
    if (e.kind === "Identifier" && registry.declared.has(e.name))
      fail(`\`${e.name}\` is a rate limiter: it can only be given to app.use(...) and to the routes`, e.pos, `app.use("/api", ${e.name}, router);`);
  });
}

function create(registry: Limiters, call: CallExpr, name: string, base: string): Limiter {
  const calls = readOptions(call, registry.local);
  const taken = new Set(registry.all.map(l => l.staticName));
  let staticName = base;
  for (let n = 2; taken.has(staticName); n++) staticName = `${base}_${n}`;
  const callee = `rust_ts_rate_limit_${registry.all.length + 1}`;
  const { ctx } = registry;
  ctx.fns.set(callee, { params: [{ name: "incoming", ty: INCOMING, mode: "ref" }, { name: "res", ty: EXPRESS_RES, mode: "mut" }], ret: BOOL });
  ctx.importedFns.set(callee, { source: "express-rate-limit", name: "default", rust: `${staticName}.check` });
  const fn: FnDecl = { kind: "FnDecl", name, params: [], returnType: undefined, body: { kind: "Block", body: [], pos: call.pos },
    exported: false, pos: call.pos };
  stepFns.add(fn);
  const limiter: Limiter = { staticName, callee, calls, fn };
  registry.all.push(limiter);
  return limiter;
}

// ---------- the options, read as express-rate-limit 6.11 reads them ----------

const OPTIONS = ["windowMs", "max", "message", "statusCode", "legacyHeaders", "standardHeaders", "requestPropertyName",
  "skipFailedRequests", "skipSuccessfulRequests", "keyGenerator", "handler", "onLimitReached", "skip", "requestWasSuccessful",
  "store", "validate", "headers", "draft_polli_ratelimit_headers"];
/** The options that take a function or a store: why the limiter does without them. */
const UNSUPPORTED: Record<string, string> = {
  keyGenerator: "the limiter counts the requests of each client IP address",
  handler: "the limiter replies with its statusCode and its message",
  onLimitReached: "the limiter replies with its statusCode and its message",
  skip: "the limiter counts every request that reaches it",
  requestWasSuccessful: "the limiter counts every request that reaches it",
  store: "the limiter keeps its counts in memory, as the MemoryStore",
};
const FUNCTIONS = "write the values in place: max(req) and message(req) are not supported yet";

/** The builder calls of `rateLimit({ ... })`, its options checked. */
function readOptions(call: CallExpr, local: string): string[] {
  const [arg] = call.args;
  if (call.awaited || call.typeArgs || call.args.length > 1 || (arg && arg.kind !== "ObjectExpr"))
    fail(`expected ${local}() or ${local}({ ... })`, call.pos, LITERALS_HINT);
  const object = arg as ObjectExpr | undefined;
  // The names first: a function or a store is refused before its value is read.
  for (const f of object?.fields ?? []) {
    if (!OPTIONS.includes(f.name)) fail(`rateLimit has no option ${f.name}`, f.pos, `supported: ${OPTIONS.filter(o => !(o in UNSUPPORTED)).join(", ")}`);
    if (f.name in UNSUPPORTED) fail(`the option ${f.name} of rateLimit is not supported yet`, f.pos, UNSUPPORTED[f.name]);
  }
  const reader = new LiteralReader("rateLimit", call.pos, undefined, FUNCTIONS);
  const options = (object ? reader.read(object) : Object.create(null)) as Options;
  const expect = (name: string, what: string): never => fail(`rateLimit expects ${what} for ${name}`, reader.at(options, name));
  const integer = (name: string, min: number, max: number, what: string) => {
    if (!(name in options)) return undefined;
    const value = options[name];
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) expect(name, what);
    return value as number;
  };
  const flag = (name: string) => {
    if (!(name in options)) return undefined;
    const value = options[name];
    if (typeof value !== "boolean") expect(name, "true or false");
    return value as boolean;
  };

  const calls: string[] = [];
  const windowMs = integer("windowMs", 1, 2147483647, "an integer from 1 to 2147483647 (milliseconds)");
  if (windowMs !== undefined) calls.push(`window_ms(${windowMs})`);
  const max = integer("max", 0, Number.MAX_SAFE_INTEGER, "an integer from 0");
  if (max !== undefined) calls.push(`max(${max})`);
  if ("message" in options) {
    const message = options.message!;
    // res.send(message): text/html for a string, res.json for an object or an array.
    if (typeof message === "string") calls.push(`message(${rustStringLiteral(message)})`);
    else if (isOptions(message) || Array.isArray(message)) calls.push(`json_message(${rustStringLiteral(JSON.stringify(message))})`);
    else expect("message", "a string or an object");
  }
  const statusCode = integer("statusCode", 100, 999, "an HTTP status code from 100 to 999");
  if (statusCode !== undefined) calls.push(`status_code(${statusCode})`);
  // headers: the name of legacyHeaders before express-rate-limit 6.
  const legacyHeaders = flag("legacyHeaders");
  const headers = flag("headers");
  if (legacyHeaders !== undefined || headers !== undefined) calls.push(`legacy_headers(${legacyHeaders ?? headers})`);
  if ("standardHeaders" in options) {
    const value = options.standardHeaders;
    if (value === true || value === "draft-6") calls.push('standard_headers("draft-6")');
    else if (value === "draft-7") calls.push('standard_headers("draft-7")');
    else if (value !== false) expect("standardHeaders", 'true, false, "draft-6" or "draft-7"');
  }
  if ("requestPropertyName" in options && typeof options.requestPropertyName !== "string") expect("requestPropertyName", "a string");
  for (const name of ["skipFailedRequests", "skipSuccessfulRequests"]) {
    if (flag(name)) fail(`the option ${name} of rateLimit is not supported yet`, reader.key(options, name), "the limiter counts every request that reaches it");
  }
  const validate = flag("validate");
  if (validate !== undefined) calls.push(`validate(${validate})`);
  // Deprecated: express-rate-limit 6.11 only warns (it sets no header for it).
  if (flag("draft_polli_ratelimit_headers")) calls.push("draft_polli_ratelimit_headers()");
  return calls;
}

// ---------- emitted code ----------

/** `static API_LIMITER: LazyLock<ExpressRateLimit> = ...;`, once, before the first layer or handler. */
export function emitRateLimitStatics(app: ExpressApp, out: Out, ctx: Ctx): void {
  const registry = limiters.get(app);
  if (!registry?.all.length || registry.emitted) return;
  registry.emitted = true;
  const lazy = imported("LazyLock", "std::sync::LazyLock", ctx);
  for (const limiter of registry.all) {
    out.comments(limiter.comments);
    const head = `static ${limiter.staticName}: ${lazy}<ExpressRateLimit> = ${lazy}::new(`;
    const builder = ["ExpressRateLimit::new()", ...limiter.calls.map(c => "." + c)];
    const line = head + "|| " + builder.join("") + ");";
    if (line.length <= 120) out.line(line);
    else {
      out.line(head + "|| {");
      out.line("    " + builder[0]);
      for (const c of builder.slice(1)) out.line("        " + c);
      out.line("});");
    }
    out.comments(limiter.after);
  }
  out.line();
}

/** The windows start with the server, as rateLimit() starts them: `LazyLock::force(&API_LIMITER);`. */
export function emitRateLimitStart(app: ExpressApp, out: Out, ctx: Ctx): void {
  const registry = limiters.get(app);
  if (!registry?.all.length) return;
  const lazy = imported("LazyLock", "std::sync::LazyLock", ctx);
  for (const limiter of registry.all) out.line(`${lazy}::force(&${limiter.staticName});`);
}

/** The runtime of ExpressRateLimit, when the generated code uses it. */
export function rateLimitRuntime(rust: string): string {
  if (!/\bExpressRateLimit\b/.test(rust)) return "";
  return `

/// A rate limiter of express-rate-limit 6 with its MemoryStore: the requests of each client
/// IP address in a window of window_ms, the same for every client, the first one starting
/// when the limiter is created.
pub struct ExpressRateLimit {
    window_ms: u64,
    max: u64,
    message: ExpressRateLimitMessage,
    status_code: i32,
    legacy_headers: bool,
    /// The RateLimit headers: "draft-6", "draft-7" or none.
    standard_headers: Option<&'static str>,
    /// The checks of the first request (the validations of express-rate-limit).
    validations: std::sync::atomic::AtomicBool,
    /// When the first window started, in milliseconds since the Unix epoch.
    start: u64,
    /// The current window and the hits of each client in it.
    hits: std::sync::Mutex<(u64, std::collections::HashMap<Option<std::net::IpAddr>, u64>)>,
}

/// What a limiter replies past its max: res.send(text), or res.json(object) as its JSON text.
#[allow(dead_code)]
enum ExpressRateLimitMessage {
    Text(&'static str),
    Json(&'static str),
}

#[allow(dead_code)]
impl ExpressRateLimit {
    /// rateLimit(): 5 requests a minute, the legacy X-RateLimit headers.
    pub fn new() -> Self {
        Self {
            window_ms: 60000,
            max: 5,
            message: ExpressRateLimitMessage::Text("Too many requests, please try again later."),
            status_code: 429,
            legacy_headers: true,
            standard_headers: None,
            validations: std::sync::atomic::AtomicBool::new(true),
            start: express_rate_limit_now(),
            hits: std::sync::Mutex::new((0, std::collections::HashMap::new())),
        }
    }

    pub fn window_ms(mut self, window_ms: u64) -> Self {
        self.window_ms = window_ms;
        self
    }

    pub fn max(mut self, max: u64) -> Self {
        self.max = max;
        self
    }

    pub fn message(mut self, text: &'static str) -> Self {
        self.message = ExpressRateLimitMessage::Text(text);
        self
    }

    /// message: { ... }: sent with res.json, its text written by JSON.stringify.
    pub fn json_message(mut self, json: &'static str) -> Self {
        self.message = ExpressRateLimitMessage::Json(json);
        self
    }

    pub fn status_code(mut self, status_code: i32) -> Self {
        self.status_code = status_code;
        self
    }

    pub fn legacy_headers(mut self, on: bool) -> Self {
        self.legacy_headers = on;
        self
    }

    pub fn standard_headers(mut self, draft: &'static str) -> Self {
        self.standard_headers = Some(draft);
        self
    }

    pub fn validate(self, on: bool) -> Self {
        self.validations.store(on, std::sync::atomic::Ordering::Relaxed);
        self
    }

    /// draft_polli_ratelimit_headers: true, deprecated: express-rate-limit 6.11 only warns.
    pub fn draft_polli_ratelimit_headers(self) -> Self {
        if self.validations.load(std::sync::atomic::Ordering::Relaxed) {
            express_rate_limit_report("ChangeWarning", "WRN_ERL_DEPRECATED_DRAFT_POLLI_HEADERS",
                "The draft_polli_ratelimit_headers configuration option is deprecated and will be removed in express-rate-limit v7, please set standardHeaders: 'draft-6' instead.");
        }
        self
    }

    /// The middleware: counts the request of its client and sets the headers, then replies
    /// with status_code and message past max (false), unless max is 0.
    pub fn check(&self, incoming: &ExpressIncoming, res: &mut ExpressResponse) -> bool {
        // The checks of express-rate-limit, on the first request only.
        if self.validations.swap(false, std::sync::atomic::Ordering::Relaxed) {
            if incoming.header("x-forwarded-for").is_some_and(|value| !value.is_empty()) {
                express_rate_limit_report("ValidationError", "ERR_ERL_UNEXPECTED_X_FORWARDED_FOR",
                    "The 'X-Forwarded-For' header is set but the Express 'trust proxy' setting is false (default). This could indicate a misconfiguration which would prevent express-rate-limit from accurately identifying users.");
            }
            if self.max == 0 {
                express_rate_limit_report("ChangeWarning", "WRN_ERL_MAX_ZERO",
                    "Setting max to 0 disables rate limiting in express-rate-limit v6 and older, but will cause all requests to be blocked in v7");
            }
        }
        let now = express_rate_limit_now();
        let window = now.saturating_sub(self.start) / self.window_ms;
        let reset = self.start + (window + 1) * self.window_ms;
        let hits = {
            let mut store = self.hits.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            if store.0 != window {
                *store = (window, std::collections::HashMap::new());
            }
            let hits = store.1.entry(incoming.ip()).or_insert(0);
            *hits += 1;
            *hits
        };
        let remaining = self.max.saturating_sub(hits);
        let reset_seconds = reset.saturating_sub(now).div_ceil(1000);
        if self.legacy_headers {
            res.set_header("X-RateLimit-Limit", &self.max.to_string());
            res.set_header("X-RateLimit-Remaining", &remaining.to_string());
            res.set_header("X-RateLimit-Reset", &reset.div_ceil(1000).to_string());
        }
        if let Some(draft) = self.standard_headers {
            res.set_header("RateLimit-Policy", &format!("{};w={}", self.max, self.window_ms.div_ceil(1000)));
            if draft == "draft-7" {
                res.set_header("RateLimit", &format!("limit={}, remaining={remaining}, reset={reset_seconds}", self.max));
            } else {
                res.set_header("RateLimit-Limit", &self.max.to_string());
                res.set_header("RateLimit-Remaining", &remaining.to_string());
                if reset_seconds > 0 {
                    res.set_header("RateLimit-Reset", &reset_seconds.to_string());
                }
            }
        }
        if self.max == 0 || hits <= self.max {
            return true;
        }
        if self.legacy_headers || self.standard_headers.is_some() {
            res.set_header("Retry-After", &reset_seconds.to_string());
        }
        res.status(self.status_code);
        match self.message {
            ExpressRateLimitMessage::Text(text) => res.send(text),
            ExpressRateLimitMessage::Json(json) => {
                let content_type = express_charset(res.header("content-type").unwrap_or("application/json"));
                res.reply(&content_type, json.as_bytes().to_vec());
            }
        }
        false
    }
}

fn express_rate_limit_now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |since| since.as_millis() as u64)
}

/// A ValidationError (console.error) or a ChangeWarning (console.warn) of express-rate-limit,
/// as Node.js prints it: a frame of the limiter in place of the JavaScript stack.
fn express_rate_limit_report(kind: &str, code: &str, message: &str) {
    let help = format!("https://express-rate-limit.github.io/{code}/");
    eprintln!("{kind}: {message} See {help} for more information.\\n    at ExpressRateLimit (rust_ts/express.rs) {{\\n  code: '{code}',\\n  help: '{help}'\\n}}");
}`;
}
