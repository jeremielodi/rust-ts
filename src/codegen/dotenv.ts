// dotenv: the variables of a .env file added to process.env, with the rules of the dotenv
// package (version 16): `KEY=value`, `export KEY=value`, `KEY: value`, comments after `#`,
// values in quotes ', " or ` (on several lines, `\n` and `\r` expanded between "), no
// expansion of `${VAR}`. A variable that the environment already defines is kept, unless
// `override: true`. A missing file adds nothing, as with dotenv.
//   import dotenv from "dotenv";  dotenv.config();               → crate::rust_ts_dotenv("", false);
//   import { config } from "dotenv"; config({ path: "app.env" }); → crate::rust_ts_dotenv("app.env", false);
//   import "dotenv/config";                                       → the same, when the program starts
// The reader is rust-ts runtime code without a dependency (`rust_ts/env.rs`).

import type { CallExpr, Expr, ImportDecl, ObjectExpr, Program } from "../ast.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { inferType } from "./expr.js";
import { regexText } from "./regex.js";
import { isKnown, isString, UNIT } from "./types.js";

const CONFIG = "dotenv:config";

/** The call that loads the .env file at startup, for `import "dotenv/config"`. */
export const DOTENV_AT_START = `crate::rust_ts_dotenv("", false);`;

export function isDotenvImport(imp: ImportDecl): boolean {
  return imp.source === "dotenv" || imp.source === "dotenv/config";
}

/**
 * Checks an import of dotenv and marks its calls of `config`. True for `import "dotenv/config"`,
 * which loads the file when the program starts.
 */
export function lowerDotenv(program: Program, imp: ImportDecl): boolean {
  if (imp.source === "dotenv/config") {
    if (imp.bindings.length) fail("dotenv/config exports nothing", imp.pos, 'import "dotenv/config";');
    return true;
  }
  const namespaces = new Set<string>();
  const functions = new Set<string>();
  for (const b of imp.bindings) {
    if (b.typeOnly) continue;
    if (b.name === "default") namespaces.add(b.local);
    else if (b.name === "config") functions.add(b.local);
    else fail(`dotenv.${b.name} is not supported yet`, b.pos, 'import dotenv from "dotenv"; then dotenv.config()');
  }
  const isConfig = (e: CallExpr): boolean =>
    (e.callee.kind === "Identifier" && functions.has(e.callee.name)) ||
    (e.callee.kind === "MemberExpr" && e.callee.property === "config" && e.callee.object.kind === "Identifier" && namespaces.has(e.callee.object.name));
  const visit = (node: unknown, statement: boolean): void => {
    if (Array.isArray(node)) { node.forEach(n => visit(n, false)); return; }
    if (!node || typeof node !== "object") return;
    const n = node as { kind?: string };
    if (n.kind === "CallExpr" && isConfig(n as CallExpr)) {
      const call = n as CallExpr;
      if (!statement) fail("the result of dotenv.config() is not supported yet", call.pos, "call it as a statement: dotenv.config();");
      call.callee = { kind: "Identifier", name: CONFIG, pos: call.callee.pos };
    }
    const id = n as { kind?: string; name: string; pos: number };
    if (id.kind === "Identifier" && (namespaces.has(id.name) || functions.has(id.name)))
      fail(`use ${id.name} only to call ${functions.has(id.name) ? id.name : id.name + ".config"}(...)`, id.pos);
    const stmt = n.kind === "ExprStmt";
    for (const [key, value] of Object.entries(node)) if (key !== "comments" && key !== "after") visit(value, stmt && key === "expr");
  };
  visit(program.body, false);
  return false;
}

function isConfigCall(e: CallExpr): boolean {
  return e.callee.kind === "Identifier" && e.callee.name === CONFIG;
}

/** The values of the options of a config call, which it only reads. */
export function dotenvOptions(e: CallExpr): Expr[] | undefined {
  if (!isConfigCall(e)) return undefined;
  return e.args.flatMap(a => (a.kind === "ObjectExpr" ? a.fields.map(f => f.value) : [a]));
}

export function dotenvSig(e: CallExpr): FnSig | undefined {
  return isConfigCall(e) ? { params: [], ret: UNIT } : undefined;
}

const literal = (e: Expr, kind: "boolean" | "string"): boolean => e.kind === "Literal" && e.litKind === kind;

/** `config({ path, override })` → `crate::rust_ts_dotenv(path, override)`. */
export function emitDotenvConfig(e: CallExpr, ctx: Ctx): string | undefined {
  if (!isConfigCall(e)) return undefined;
  if (e.args.length > 1) fail("dotenv.config takes one object of options", e.args[1]!.pos);
  const [options] = e.args;
  let path = '""';
  let override = "false";
  if (options) {
    if (options.kind !== "ObjectExpr") fail("the options of dotenv.config are an object literal", options.pos, 'dotenv.config({ path: ".env" })');
    for (const f of (options as ObjectExpr).fields) {
      const v = f.value;
      if (f.name === "path") {
        if (v.kind === "ArrayExpr") fail("several paths are not supported yet", v.pos, "call dotenv.config once per file");
        const t = inferType(v, ctx);
        if (isKnown(t) && !isString(t)) fail("the path of the .env file is a string", v.pos);
        path = regexText(v, ctx);
      } else if (f.name === "override") {
        if (!literal(v, "boolean")) fail("override is true or false", v.pos);
        override = String((v as Expr & { kind: "Literal" }).value);
      } else if (f.name === "quiet") {
        // dotenv 16 is quiet by default; it prints a message only with quiet: false.
        if (!literal(v, "boolean") || (v as Expr & { kind: "Literal" }).value !== true)
          fail("only quiet: true is supported: rust-ts does not print the message of dotenv", v.pos);
      } else if (f.name === "debug") {
        if (!literal(v, "boolean") || (v as Expr & { kind: "Literal" }).value !== false)
          fail("the debug messages of dotenv are not supported", v.pos);
      } else if (f.name === "encoding") {
        if (!literal(v, "string") || !["utf8", "utf-8"].includes(String((v as Expr & { kind: "Literal" }).value).toLowerCase()))
          fail('only the encoding "utf8" is supported', v.pos);
      } else {
        fail(`the option ${f.name} of dotenv.config is not supported`, f.pos, "supported: path, override, quiet, debug, encoding");
      }
    }
  }
  return `crate::rust_ts_dotenv(${path}, ${override})`;
}

// The parse of dotenv 16 is the regular expression below, run with lastIndex over the text
// whose line breaks became \n. The reader follows its matches step by step, alternatives and
// backtracking included, so that a .env file gives the same variables in rust-ts:
//   /(?:^|^)\s*(?:export\s+)?([\w.-]+)(?:\s*=\s*?|:\s+?)(\s*'(?:\\'|[^'])*'|\s*"(?:\\"|[^"])*"|\s*`(?:\\`|[^`])*`|[^#\r\n]+)?\s*(?:#.*)?(?:$|$)/mg
export const dotenvRuntime = String.raw`
/// ${"`dotenv.config({ path, override })`"}: the variables of the file that the environment does not
/// define yet (all of them with override). An empty path is .env; a missing file adds nothing.
pub fn rust_ts_dotenv(path: &str, override_: bool) {
    let path = if path.is_empty() { std::path::PathBuf::from(".env") } else { dotenv_home(path) };
    let Ok(bytes) = std::fs::read(&path) else { return };
    let mut found: Vec<(String, String)> = Vec::new();
    let mut index: HashMap<String, usize> = HashMap::new();
    for (key, value) in dotenv_parse(&String::from_utf8_lossy(&bytes)) {
        match index.get(&key) {
            Some(&i) => found[i].1 = value,
            None => {
                index.insert(key.clone(), found.len());
                found.push((key, value));
            }
        }
    }
    for (key, value) in found {
        if override_ || rust_ts_env(&key).is_none() { rust_ts_set_env(&key, value); }
    }
}

/// ~ is the home folder, as in dotenv.
fn dotenv_home(path: &str) -> std::path::PathBuf {
    match path.strip_prefix('~') {
        Some(rest) => {
            let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).unwrap_or_default();
            std::path::Path::new(&home).join(rest.trim_start_matches(['/', '\\']))
        }
        None => std::path::PathBuf::from(path),
    }
}

/// \s of JavaScript.
fn dotenv_space(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{B}' | '\u{C}' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'..='\u{200A}'
        | '\u{2028}' | '\u{2029}' | '\u{202F}' | '\u{205F}' | '\u{3000}' | '\u{FEFF}')
}

fn dotenv_line_end(c: char) -> bool {
    matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}')
}

/// The pairs of the text, in their order (a later one replaces an earlier one with the same key).
fn dotenv_parse(text: &str) -> Vec<(String, String)> {
    let s: Vec<char> = text.replace("\r\n", "\n").replace('\r', "\n").chars().collect();
    let mut pairs = Vec::new();
    let mut at = 0;
    'search: while at < s.len() {
        for p in at..s.len() {
            if p > 0 && !dotenv_line_end(s[p - 1]) { continue; }
            if let Some((key, raw, end)) = dotenv_match(&s, p) {
                pairs.push((key, dotenv_value(&raw)));
                at = end;
                continue 'search;
            }
        }
        break;
    }
    pairs
}

/// A match that starts at a line start: the key, the raw value and the end.
fn dotenv_match(s: &[char], p: usize) -> Option<(String, String, usize)> {
    let mut i = p;
    while i < s.len() && dotenv_space(s[i]) { i += 1; }
    let export: Vec<char> = "export".chars().collect();
    if s[i..].starts_with(&export) && s.get(i + 6).is_some_and(|&c| dotenv_space(c)) {
        let mut k = i + 6;
        while k < s.len() && dotenv_space(s[k]) { k += 1; }
        if let Some(found) = dotenv_pair(s, k) { return Some(found); }
    }
    dotenv_pair(s, i)
}

fn dotenv_pair(s: &[char], k: usize) -> Option<(String, String, usize)> {
    let mut e = k;
    while e < s.len() && (s[e].is_ascii_alphanumeric() || matches!(s[e], '_' | '.' | '-')) { e += 1; }
    if e == k { return None; }
    let key: String = s[k..e].iter().collect();
    // \s*=\s*?
    let mut i = e;
    while i < s.len() && dotenv_space(s[i]) { i += 1; }
    if s.get(i) == Some(&'=') {
        if let Some((raw, end)) = dotenv_after(s, i + 1, 0) { return Some((key, raw, end)); }
    }
    // :\s+?
    if s.get(e) == Some(&':') {
        if let Some((raw, end)) = dotenv_after(s, e + 1, 1) { return Some((key, raw, end)); }
    }
    None
}

/// The value after the separator, its spaces taken lazily (at least ${"`min`"}).
fn dotenv_after(s: &[char], a: usize, min: usize) -> Option<(String, usize)> {
    let mut run = a;
    while run < s.len() && dotenv_space(s[run]) { run += 1; }
    (a + min..=run).find_map(|v| dotenv_group(s, v))
}

fn dotenv_group(s: &[char], v: usize) -> Option<(String, usize)> {
    for quote in ['\'', '"', '${"`"}'] {
        if let Some(found) = dotenv_quoted(s, v, quote) { return Some(found); }
    }
    // [^#\r\n]+
    let mut e = v;
    while e < s.len() && !matches!(s[e], '#' | '\r' | '\n') { e += 1; }
    for c in (v + 1..=e).rev() {
        if let Some(end) = dotenv_tail(s, c) { return Some((s[v..c].iter().collect(), end)); }
    }
    // No value.
    dotenv_tail(s, v).map(|end| (String::new(), end))
}

/// \s*'(?:\\'|[^'])*': the closing quote where the body stops, then each escaped quote from the last.
fn dotenv_quoted(s: &[char], v: usize, quote: char) -> Option<(String, usize)> {
    let mut i = v;
    while i < s.len() && dotenv_space(s[i]) { i += 1; }
    if s.get(i) != Some(&quote) { return None; }
    let mut escaped = Vec::new();
    let mut j = i + 1;
    loop {
        if s.get(j) == Some(&'\\') && s.get(j + 1) == Some(&quote) {
            escaped.push(j + 1);
            j += 2;
        } else if j < s.len() && s[j] != quote {
            j += 1;
        } else {
            break;
        }
    }
    let last = (j < s.len()).then_some(j);
    last.into_iter().chain(escaped.into_iter().rev())
        .find_map(|c| dotenv_tail(s, c + 1).map(|end| (s[v..=c].iter().collect(), end)))
}

/// \s*(?:#.*)?$ with the m flag.
fn dotenv_tail(s: &[char], i: usize) -> Option<usize> {
    let mut n = i;
    while n < s.len() && dotenv_space(s[n]) { n += 1; }
    for k in (i..=n).rev() {
        if s.get(k) == Some(&'#') {
            let mut e = k + 1;
            while e < s.len() && !dotenv_line_end(s[e]) { e += 1; }
            return Some(e);
        }
        if k == s.len() || dotenv_line_end(s[k]) { return Some(k); }
    }
    None
}

/// The value: trimmed, without its quotes, with \n and \r expanded between double quotes.
fn dotenv_value(raw: &str) -> String {
    let value: Vec<char> = raw.trim_matches(dotenv_space).chars().collect();
    let double = value.first() == Some(&'"');
    // value.replace(/^(['"${"`"}])([\s\S]*)\1$/mg, '$2')
    let mut out = String::new();
    let mut i = 0;
    while i < value.len() {
        let start = i == 0 || dotenv_line_end(value[i - 1]);
        if start && matches!(value[i], '\'' | '"' | '${"`"}') {
            let quote = value[i];
            let end = (i + 1..value.len()).rev()
                .find(|&e| value[e] == quote && (e + 1 == value.len() || dotenv_line_end(value[e + 1])));
            if let Some(e) = end {
                out.extend(&value[i + 1..e]);
                i = e + 1;
                continue;
            }
        }
        out.push(value[i]);
        i += 1;
    }
    if double { out.replace("\\n", "\n").replace("\\r", "\r") } else { out }
}
`;
