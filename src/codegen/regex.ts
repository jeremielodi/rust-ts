// Regular expressions on the Rust regex crate. Each literal is translated and checked at
// compile time (regexSyntax.ts), then compiled once, the first time the program uses it:
//   /^\d{4}$/.test(s)        → REGEX_1.test(&s)       (static REGEX_1: LazyLock<RustTsRegExp>)
//   s.replace(/\s+/g, " ")   → REGEX_2.replace(&s, " ")
//   s.replace(/_/g, c => …)  → REGEX_3.replace_with(&s, |groups| { let c = groups.get(0); … })
//   s.match(/(\d+)-(\d+)/)   → Option<Vec<String>>: the match, then its groups ("" when a group did not match)
//   s.match(/\d+/g)          → every match, as in JavaScript
//   s.split(/\s*,\s*/)       → Vec<String>, the groups of the separator included
//   s.search(/\d/)           → the index in UTF-16 units, or -1
// A RegExp value is a handle on the compiled pattern (an Arc): copying it compiles nothing.
// The g flag changes what match and replace do. test and exec with it depend on
// lastIndex, the state of the object in JavaScript: they are refused.
import type { ArrowExpr, CallExpr, Expr, LetDecl, RegexExpr } from "../ast.js";
import { applyComments } from "./comments.js";
import { fail, forEachExpr, rustName, type Ctx, type FnSig } from "./context.js";
import { ATOM, UNARY, callbackScope, callbackType, emitExpr, emitOwned, inferType, rustStringLiteral, wrap } from "./expr.js";
import { moduleConstants } from "./moduleConstants.js";
import { foldedRegExp, regExpNewConstant, regexParseRuntime } from "./regexNew.js";
import { RegexError, rawString, translateRegex, type Translated } from "./regexSyntax.js";
import { imported } from "./stmt.js";
import { I32, REGEXP, STRING, isString, ty, type Ty } from "./types.js";

const MATCH = ty("Option", ty("Vec", STRING));

interface Static {
  name: string;
  source: string;
  translated: Translated;
}

const statics = new WeakMap<Ctx, Map<string, Static>>();
const translations = new WeakMap<RegexExpr, Translated>();

export const isRegExp = (t: Ty) => t.name === REGEXP.name;

function translation(e: RegexExpr): Translated {
  const known = translations.get(e);
  if (known) return known;
  try {
    const t = translateRegex(e.pattern, e.flags);
    translations.set(e, t);
    return t;
  } catch (err) {
    if (!(err instanceof RegexError)) throw err;
    // The offset counts from the first character of the pattern, after the slash.
    return fail(err.message, err.offset < 0 ? e.pos + e.pattern.length + 2 : e.pos + 1 + err.offset, err.hint);
  }
}

/** `crate::RustTsRegExp::new(r"...", true)`: the compiled pattern. */
function construct(e: RegexExpr, ctx: Ctx): string {
  const t = translation(e);
  ctx.features.add("regex");
  return `crate::RustTsRegExp::new(${rawString(t.rust)}, ${t.global})`;
}

/** The static of a literal, shared by the literals of the module that are written the same. */
function staticOf(e: RegexExpr, ctx: Ctx): string {
  let all = statics.get(ctx);
  if (!all) statics.set(ctx, all = new Map());
  const key = `/${e.pattern}/${e.flags}`;
  const found = all.get(key);
  if (found) return found.name;
  const translated = translation(e);
  const s = { name: `REGEX_${all.size + 1}`, source: key, translated };
  all.set(key, s);
  ctx.features.add("regex");
  return s.name;
}

/** The statics of the literals of the module, each with its JavaScript source. */
export function emitRegexStatics(ctx: Ctx): string[] {
  const all = statics.get(ctx);
  if (!all?.size) return [];
  const lazy = imported("LazyLock", "std::sync::LazyLock", ctx);
  const lines: string[] = [];
  for (const s of all.values()) {
    lines.push(`// ${s.source}`);
    lines.push(`static ${s.name}: ${lazy}<crate::RustTsRegExp> = ${lazy}::new(|| crate::RustTsRegExp::new(${rawString(s.translated.rust)}, ${s.translated.global}));`);
  }
  return lines;
}

/** `REGEX_1`: the static of a literal, which a reference to it reads through. */
export function regexStatic(e: RegexExpr, ctx: Ctx): string {
  return staticOf(e, ctx);
}

/** count(/a/g, s), count(new RegExp("a"), s): a reference to the static, when there is one. */
export function regexBorrow(e: Expr, ctx: Ctx): string | undefined {
  const literal = e.kind === "RegexExpr" ? e : foldedRegExp(e, ctx);
  return literal && "&" + staticOf(literal, ctx);
}

/** A literal as a value (`const re = /x/`): a handle on its static. */
export function emitRegexValue(e: RegexExpr, ctx: Ctx): string {
  return `${staticOf(e, ctx)}.clone()`;
}

/** `const SLUG = /[^a-z0-9]+/g` at the top of a module: the constant is the compiled pattern. */
export function regexConstant(init: Expr, ctx: Ctx): string | undefined {
  // const ROUTE = new RegExp(`^/users/(${UUID})$`): the same, when the texts are known.
  return init.kind === "RegexExpr" ? construct(init, ctx) : regExpNewConstant(init, ctx);
}

/** The literal that a regular expression comes from, when it is known: its flags tell what match and replace do. */
function knownRegex(e: Expr, ctx: Ctx): RegexExpr | undefined {
  if (e.kind === "RegexExpr") return e;
  if (e.kind !== "Identifier") return undefined;
  const v = ctx.lookup(e.name);
  const decl = (v?.decl ?? (v?.decl === undefined ? moduleConstants(ctx).get(e.name)?.decl : undefined)) as LetDecl | undefined;
  if (decl?.kind !== "LetDecl" || decl.mutable || !decl.init) return undefined;
  return decl.init.kind === "RegexExpr" ? decl.init : foldedRegExp(decl.init, ctx);
}

type Call = { method: string; regex: Expr; text: Expr; rest: Expr[] };

/** `re.test(s)`, `s.replace(re, ...)`: a call that a regular expression makes. */
function regexCall(e: CallExpr, ctx: Ctx): Call | undefined {
  const c = e.callee;
  if (c.kind !== "MemberExpr") return undefined;
  const recv = inferType(c.object, ctx);
  if (isRegExp(recv) && (c.property === "test" || c.property === "exec") && e.args[0])
    return { method: c.property, regex: c.object, text: e.args[0], rest: e.args.slice(1) };
  const [first] = e.args;
  if (!isString(recv) || !first || !isRegExp(inferType(first, ctx))) return undefined;
  return { method: c.property, regex: first, text: c.object, rest: e.args.slice(1) };
}

const RESULTS = new Map<string, Ty>([
  ["test", ty("bool")], ["exec", MATCH], ["match", MATCH], ["search", I32],
  ["replace", STRING], ["replaceAll", STRING], ["split", ty("Vec", STRING)],
]);

export function regexSig(e: CallExpr, ctx: Ctx): FnSig | undefined {
  const call = regexCall(e, ctx);
  const ret = call && RESULTS.get(call.method);
  if (!call || !ret) return undefined;
  // The arguments are read, never moved.
  return { params: e.args.map((a, i) => ({ name: "arg" + i, ty: inferType(a, ctx), mode: "ref" as const })), ret };
}

/** The parameters of the callback of replace: the match and its groups, strings (ownership.ts). */
export function regexCallbackTypes(e: CallExpr, ctx: Ctx): Ty[] | undefined {
  const call = regexCall(e, ctx);
  if (call?.method !== "replace" && call?.method !== "replaceAll") return undefined;
  const arrow = call.rest[0];
  return arrow?.kind === "ArrowExpr" ? arrow.params.map(() => STRING) : undefined;
}

/** A text argument as a &str (regexNew.ts reads its pattern and flags so). */
export function regexText(x: Expr, ctx: Ctx): string {
  return text(x, ctx);
}

function text(x: Expr, ctx: Ctx): string {
  if (x.kind === "Literal" && x.litKind === "string") return rustStringLiteral(String(x.value));
  if (!isString(inferType(x, ctx))) fail("expected a string", x.pos);
  // A string parameter already is a &str.
  if (x.kind === "Identifier" && ctx.lookup(x.name)?.mode === "ref") return emitExpr(x, ctx);
  const code = wrap(x, ctx, UNARY);
  // s.trim() is already a &str: no copy.
  const trimmed = x.kind === "CallExpr" && x.callee.kind === "MemberExpr" && TRIMS.has(x.callee.property) && code.endsWith(".to_string()");
  return "&" + (trimmed ? code.slice(0, -".to_string()".length) : code);
}

const TRIMS = new Set(["trim", "trimStart", "trimEnd"]);

export function emitRegexCall(e: CallExpr, ctx: Ctx): string | undefined {
  const call = regexCall(e, ctx);
  if (!call) return undefined;
  const { method, rest } = call;
  const known = knownRegex(call.regex, ctx);
  const flags = known && translation(known);
  // In the order of the source, which numbers the statics.
  const regex = () => {
    const literal = call.regex.kind === "RegexExpr" ? call.regex : foldedRegExp(call.regex, ctx);
    return literal ? staticOf(literal, ctx) : wrap(call.regex, ctx, ATOM);
  };
  const first = call.text.pos < call.regex.pos ? text(call.text, ctx) : undefined;
  const re = regex();
  const s = first ?? text(call.text, ctx);
  const none = (what: string) => {
    if (rest.length) fail(`${what} takes no other argument`, rest[0]!.pos);
  };
  switch (method) {
    case "test": case "exec":
      none(method);
      if (flags?.global)
        fail(`${method} with the g flag depends on lastIndex, the state of the object in JavaScript`, known!.pos, "remove the g flag");
      return `${re}.${method}(${s})`;
    case "match": case "search":
      none(method);
      return `${re}.${method === "match" ? "matches" : "search"}(${s})`;
    case "split":
      if (rest.length) fail("the limit of split is not supported with a regular expression yet", rest[0]!.pos, "slice the result: .slice(0, n)");
      return `${re}.split(${s})`;
    case "replace": case "replaceAll": {
      const all = method === "replaceAll";
      if (all && flags && !flags.global) fail("replaceAll needs a regular expression with the g flag", known!.pos, "add the g flag, or call replace");
      const [by, ...more] = rest;
      if (!by) fail(`${method} expects a replacement`, e.pos);
      if (more.length) fail(`${method} takes two arguments`, more[0]!.pos);
      const name = all ? "replace_all" : "replace";
      if (by.kind === "ArrowExpr") return `${re}.${name}_with(${s}, ${replacer(by, flags?.groups, ctx)})`;
      if (!isString(inferType(by, ctx))) fail("the replacement must be a string or an arrow function", by.pos, "s.replace(/x/g, m => ...)");
      return `${re}.${name}(${s}, ${text(by, ctx)})`;
    }
    case "matchAll":
      return fail("matchAll is not supported yet", e.pos, "match with the g flag gives every match");
    default:
      return undefined;
  }
}

function uses(body: ArrowExpr["body"], name: string): boolean {
  let used = false;
  forEachExpr(body.kind === "Block" ? body : [{ kind: "ExprStmt", expr: body, pos: 0 }], x => {
    if (x.kind === "Identifier" && x.name === name) used = true;
  });
  return used;
}

/** `(m, year) => ...` → `|groups| { let m = groups.get(0); let year = groups.get(1); ... }`. */
function replacer(arrow: ArrowExpr, groups: number | undefined, ctx: Ctx): string {
  if (arrow.async) fail("the callback of replace cannot be async", arrow.pos);
  if (groups !== undefined && arrow.params.length > groups + 1)
    fail(`the callback receives the match and ${groups} group(s)`, arrow.params[groups + 1]!.pos,
      "the position and the whole text are not supported yet");
  const types = arrow.params.map(() => STRING);
  if (!isString(callbackType(arrow, types, ctx))) fail("the callback of replace must return a string", arrow.pos);
  const bindings = arrow.params.flatMap((p, i) => uses(arrow.body, p.name) ? [`let ${rustName(p.name)} = groups.get(${i});`] : []);
  const lines: string[] = [];
  applyComments(lines, arrow.comments);
  lines.push(...bindings);
  const body = callbackScope(arrow, types, ctx, () => arrow.body.kind === "Block"
    ? ctx.emitArmBlock!(arrow.body, STRING, false, { label: false }).join("\n")
    : emitOwned(arrow.body, ctx, STRING));
  lines.push(body);
  applyComments(lines, arrow.after);
  const param = bindings.length ? "groups" : "_";
  if (lines.length === 1 && arrow.body.kind !== "Block") return `|${param}| ${body}`;
  const code = lines.join("\n").split("\n").map(l => (l ? "    " + l : l)).join("\n");
  return `|${param}| {\n${code}\n}`;
}

/** rust_ts/regex.rs, when the program uses a regular expression. */
export function regexRuntime(rust: string): string | undefined {
  return /\bRustTsRegExp\b/.test(rust) ? REGEX_RUNTIME + regexParseRuntime(rust) : undefined;
}

const REGEX_RUNTIME = String.raw`/// A regular expression: a pattern of the regex crate, translated from JavaScript by
/// rust-ts. Cloning it shares the compiled pattern.
#[derive(Clone)]
pub struct RustTsRegExp {
    regex: std::sync::Arc<::regex::Regex>,
    global: bool,
}

/// The groups of a match, for the callback of replace: "" for a group that did not match.
#[allow(dead_code)]
pub struct RustTsGroups<'a, 't>(&'a ::regex::Captures<'t>);

#[allow(dead_code)]
impl RustTsGroups<'_, '_> {
    pub fn get(&self, group: usize) -> &str {
        self.0.get(group).map_or("", |m| m.as_str())
    }
}

/// The start of the next character: after an empty match, JavaScript searches one character further.
#[allow(dead_code)]
fn after(text: &str, at: usize) -> usize {
    at + text[at..].chars().next().map_or(1, char::len_utf8)
}

#[allow(dead_code)]
impl RustTsRegExp {
    pub fn new(pattern: &str, global: bool) -> RustTsRegExp {
        let regex = ::regex::Regex::new(pattern).expect("rust-ts translated this regular expression");
        RustTsRegExp { regex: std::sync::Arc::new(regex), global }
    }

    /// re.test(text).
    pub fn test(&self, text: &str) -> bool {
        self.regex.is_match(text)
    }

    /// re.exec(text): the match, then its groups.
    pub fn exec(&self, text: &str) -> Option<Vec<String>> {
        let groups = self.regex.captures(text)?;
        Some(groups.iter().map(|g| g.map_or_else(String::new, |m| m.as_str().to_string())).collect())
    }

    /// text.match(re): every match with the g flag, otherwise the first one and its groups.
    pub fn matches(&self, text: &str) -> Option<Vec<String>> {
        if !self.global {
            return self.exec(text);
        }
        let mut found = Vec::new();
        self.each(text, true, |m| found.push(m.as_str().to_string()));
        if found.is_empty() { None } else { Some(found) }
    }

    /// text.search(re): the index of the first match in UTF-16 units, or -1.
    pub fn search(&self, text: &str) -> i32 {
        self.regex.find(text).map_or(-1, |m| text[..m.start()].encode_utf16().count() as i32)
    }

    /// text.replace(re, with): every match with the g flag, otherwise the first one.
    /// with can name the match ($&), a group ($1, $<name>), or the text before or after the match.
    pub fn replace(&self, text: &str, with: &str) -> String {
        self.replace_text(text, self.global, with)
    }

    /// text.replaceAll(re, with): the g flag is required, as in JavaScript.
    pub fn replace_all(&self, text: &str, with: &str) -> String {
        self.require_global();
        self.replace_text(text, true, with)
    }

    /// text.replace(re, (match, ...groups) => ...).
    pub fn replace_with(&self, text: &str, by: impl FnMut(&RustTsGroups) -> String) -> String {
        self.replace_by(text, self.global, by)
    }

    pub fn replace_all_with(&self, text: &str, by: impl FnMut(&RustTsGroups) -> String) -> String {
        self.require_global();
        self.replace_by(text, true, by)
    }

    /// text.split(re): the groups of each separator come between the parts.
    pub fn split(&self, text: &str) -> Vec<String> {
        if text.is_empty() {
            return if self.regex.is_match(text) { Vec::new() } else { vec![String::new()] };
        }
        // Without groups, the search needs only where each separator is.
        let groups = self.regex.captures_len() > 1;
        let mut parts = Vec::new();
        let (mut start, mut at) = (0, 0);
        while at < text.len() {
            let found = if groups { self.regex.captures_at(text, at) } else { None };
            let Some(m) = (if groups { found.as_ref().and_then(|g| g.get(0)) } else { self.regex.find_at(text, at) }) else { break };
            // A separator at the end, or an empty one where the part starts, splits nothing.
            if m.start() >= text.len() {
                break;
            }
            if m.end() == start {
                at = after(text, m.start());
                continue;
            }
            parts.push(text[start..m.start()].to_string());
            if let Some(found) = &found {
                parts.extend(found.iter().skip(1).map(|g| g.map_or_else(String::new, |g| g.as_str().to_string())));
            }
            start = m.end();
            at = start;
        }
        parts.push(text[start..].to_string());
        parts
    }

    fn require_global(&self) {
        if !self.global {
            panic!("TypeError: replaceAll must be called with a global RegExp");
        }
    }

    /// The matches in the order JavaScript finds them, the empty ones included.
    fn each<'t>(&self, text: &'t str, all: bool, mut found: impl FnMut(::regex::Match<'t>)) {
        let mut at = 0;
        while let Some(m) = self.regex.find_at(text, at) {
            found(m);
            at = if m.is_empty() { after(text, m.end()) } else { m.end() };
            if !all || at > text.len() {
                return;
            }
        }
    }

    fn each_groups<'t>(&self, text: &'t str, all: bool, mut found: impl FnMut(&::regex::Captures<'t>)) {
        let mut at = 0;
        while let Some(groups) = self.regex.captures_at(text, at) {
            let Some(m) = groups.get(0) else { return };
            found(&groups);
            at = if m.is_empty() { after(text, m.end()) } else { m.end() };
            if !all || at > text.len() {
                return;
            }
        }
    }

    fn replace_text(&self, text: &str, all: bool, with: &str) -> String {
        let mut out = String::with_capacity(text.len());
        let mut last = 0;
        if with.contains('$') {
            let named = self.regex.capture_names().flatten().next().is_some();
            self.each_groups(text, all, |groups| {
                let Some(m) = groups.get(0) else { return };
                out.push_str(&text[last..m.start()]);
                substitute(groups, text, with, named, &mut out);
                last = m.end();
            });
        } else {
            self.each(text, all, |m| {
                out.push_str(&text[last..m.start()]);
                out.push_str(with);
                last = m.end();
            });
        }
        out.push_str(&text[last..]);
        out
    }

    fn replace_by(&self, text: &str, all: bool, mut by: impl FnMut(&RustTsGroups) -> String) -> String {
        let mut out = String::with_capacity(text.len());
        let mut last = 0;
        self.each_groups(text, all, |groups| {
            let Some(m) = groups.get(0) else { return };
            out.push_str(&text[last..m.start()]);
            out.push_str(&by(&RustTsGroups(groups)));
            last = m.end();
        });
        out.push_str(&text[last..]);
        out
    }
}

/// The replacement of one match, with the $ patterns of JavaScript.
#[allow(dead_code)]
fn substitute(groups: &::regex::Captures, text: &str, with: &str, named: bool, out: &mut String) {
    let Some(m) = groups.get(0) else { return };
    let count = groups.len() - 1;
    let group = |n: usize, out: &mut String| out.push_str(groups.get(n).map_or("", |g| g.as_str()));
    let bytes = with.as_bytes();
    let mut i = 0;
    while let Some(k) = with[i..].find('$') {
        out.push_str(&with[i..i + k]);
        i += k;
        let one = bytes.get(i + 1).copied();
        match one {
            Some(b'$') => { out.push('$'); i += 2; }
            Some(b'&') => { out.push_str(m.as_str()); i += 2; }
            Some(b'\x60') => { out.push_str(&text[..m.start()]); i += 2; }
            Some(b'\'') => { out.push_str(&text[m.end()..]); i += 2; }
            Some(d) if d.is_ascii_digit() => {
                let first = (d - b'0') as usize;
                let two = bytes.get(i + 2).filter(|x| x.is_ascii_digit()).map(|x| first * 10 + (x - b'0') as usize);
                if let Some(n) = two.filter(|n| (1..=count).contains(n)) {
                    group(n, out);
                    i += 3;
                } else if (1..=count).contains(&first) {
                    group(first, out);
                    i += 2;
                } else {
                    out.push('$');
                    i += 1;
                }
            }
            Some(b'<') if named => match with[i + 2..].find('>') {
                Some(end) => {
                    out.push_str(groups.name(&with[i + 2..i + 2 + end]).map_or("", |g| g.as_str()));
                    i += end + 3;
                }
                None => { out.push('$'); i += 1; }
            },
            _ => { out.push('$'); i += 1; }
        }
    }
    out.push_str(&with[i..]);
}
`;
