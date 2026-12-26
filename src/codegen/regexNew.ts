// new RegExp(pattern, flags). A pattern known at compile time (constantText.ts) is compiled
// once, as a literal is:
//   new RegExp(`^/users/(${UUID})$`, "i")  → REGEX_1.clone()
// Another one is translated when the program runs, by the same rules as regexSyntax.ts
// written in Rust, and an invalid pattern throws a SyntaxError that a try catches:
//   new RegExp(term, "i")                  → crate::RustTsRegExp::parse(term, "i")
// The runtime keeps the patterns it compiled, as V8 does: building the same RegExp again
// in a loop or a route handler does not compile it again.
import type { Expr, NewExpr, RegexExpr } from "../ast.js";
import { constantText } from "./constantText.js";
import { fail, type Ctx } from "./context.js";
import { catches, propagate } from "./errors.js";
import { inferType } from "./expr.js";
import { isRegExp, regexStatic, regexText } from "./regex.js";
import { RegexError, rawString, translateRegex } from "./regexSyntax.js";
import { isString } from "./types.js";

/** `new RegExp(...)`, unless the program declares its own RegExp. */
export function isRegExpNew(e: NewExpr, ctx: Ctx): boolean {
  return e.className === "RegExp" && ctx.unbound("RegExp");
}

const folded = new WeakMap<NewExpr, RegexExpr | null>();

/** The literal that a `new RegExp` of known texts amounts to. */
function literalOf(e: NewExpr, ctx: Ctx): RegexExpr | undefined {
  const known = folded.get(e);
  if (known !== undefined) return known ?? undefined;
  const [pattern, flags] = e.args;
  const text = pattern && constantText(pattern, ctx);
  const flagText = flags ? constantText(flags, ctx) : "";
  let literal: RegexExpr | null = null;
  if (pattern && text !== undefined && flagText !== undefined) {
    try {
      translateRegex(text, flagText);
    } catch (err) {
      if (!(err instanceof RegexError)) throw err;
      fail(err.message, err.offset < 0 && flags ? flags.pos : pattern.pos, err.hint);
    }
    literal = { kind: "RegexExpr", pattern: text, flags: flagText, pos: pattern.pos };
  }
  folded.set(e, literal);
  return literal ?? undefined;
}

/** `new RegExp(...)` of known texts, as the literal it amounts to (its flags tell what match does). */
export function foldedRegExp(e: Expr, ctx: Ctx): RegexExpr | undefined {
  return e.kind === "NewExpr" && isRegExpNew(e, ctx) ? literalOf(e, ctx) : undefined;
}

/** The pattern is translated when the program runs: its errors go to a try (ownership.ts). */
export function regExpNewFails(e: NewExpr, ctx: Ctx): boolean {
  return isRegExpNew(e, ctx) && !literalOf(e, ctx);
}

function check(e: NewExpr, ctx: Ctx): void {
  const [pattern, flags, ...more] = e.args;
  if (!pattern) fail("new RegExp expects a pattern", e.pos, 'new RegExp("^\\\\d+$")');
  if (more.length) fail("new RegExp takes a pattern and flags", more[0]!.pos);
  const t = inferType(pattern, ctx);
  if (isRegExp(t)) fail("new RegExp of a RegExp is not supported yet", pattern.pos, "use the RegExp itself: it is never modified");
  if (!isString(t)) fail("the pattern of new RegExp must be a string", pattern.pos);
  if (flags && !isString(inferType(flags, ctx))) fail("the flags of new RegExp must be a string", flags.pos, '"gi"');
}

export function emitRegExpNew(e: NewExpr, ctx: Ctx): string {
  check(e, ctx);
  const literal = literalOf(e, ctx);
  if (literal) return `${regexStatic(literal, ctx)}.clone()`;
  ctx.features.add("regex");
  const [pattern, flags] = e.args as [Expr, Expr | undefined];
  const call = `crate::RustTsRegExp::parse(${regexText(pattern, ctx)}, ${flags ? regexText(flags, ctx) : '""'})`;
  if (catches(e, ctx)) return propagate(call, e, ctx);
  return `${call}.unwrap_or_else(|error| error.uncaught())`;
}

/** `const ROUTE = new RegExp(...)` at the top of a module: its static compiles the pattern. */
export function regExpNewConstant(init: Expr, ctx: Ctx): string | undefined {
  if (init.kind !== "NewExpr" || !isRegExpNew(init, ctx)) return undefined;
  check(init, ctx);
  const literal = literalOf(init, ctx);
  if (!literal) return undefined;
  const t = translateRegex(literal.pattern, literal.flags);
  ctx.features.add("regex");
  return `crate::RustTsRegExp::new(${rawString(t.rust)}, ${t.global})`;
}

/** The translation at run time: needed only by a program that calls RustTsRegExp::parse. */
export function regexParseRuntime(rust: string): string {
  return /\bRustTsRegExp::parse\b/.test(rust) ? REGEX_PARSE : "";
}

// The same translation as regexSyntax.ts, and the syntax errors of V8 for the patterns
// that JavaScript refuses. The regex crate reports the rare others.
const REGEX_PARSE = String.raw`
thread_local! {
    /// The patterns already compiled, by pattern and flags.
    static RUST_TS_REGEXPS: std::cell::RefCell<std::collections::HashMap<(String, String), RustTsRegExp>> =
        std::cell::RefCell::new(std::collections::HashMap::new());
}

#[allow(dead_code)]
impl RustTsRegExp {
    /// new RegExp(pattern, flags): a SyntaxError when JavaScript refuses the pattern, or when
    /// it needs what the regex crate does not have (lookarounds, backreferences).
    pub fn parse(pattern: &str, flags: &str) -> Result<RustTsRegExp, crate::rust_ts::error::RustTsError> {
        let key = (pattern.to_string(), flags.to_string());
        if let Some(found) = RUST_TS_REGEXPS.with(|known| known.borrow().get(&key).cloned()) {
            return Ok(found);
        }
        let syntax = |message: String| crate::rust_ts::error::RustTsError::new("SyntaxError", message);
        let mut seen = String::new();
        for flag in flags.chars() {
            if !"dgimsuvy".contains(flag) || seen.contains(flag) || (flag == 'u' && seen.contains('v')) || (flag == 'v' && seen.contains('u')) {
                return Err(syntax(format!("Invalid flags supplied to RegExp constructor '{flags}'")));
            }
            seen.push(flag);
        }
        let invalid = |message: &str| syntax(format!("Invalid regular expression: /{pattern}/{flags}: {message}"));
        for (flag, name) in [('y', "sticky"), ('d', "indices"), ('v', "unicodeSets")] {
            if flags.contains(flag) {
                return Err(invalid(&format!("the {flag} ({name}) flag is not supported by rust-ts")));
            }
        }
        let rust = RegexTranslator::new(pattern, flags).run().map_err(|message| invalid(&message))?;
        let regex = ::regex::Regex::new(&rust).map_err(|error| {
            let text = error.to_string();
            let last = text.lines().last().unwrap_or("").trim_start_matches("error: ").to_string();
            invalid(&last)
        })?;
        let compiled = RustTsRegExp { regex: std::sync::Arc::new(regex), global: flags.contains('g') };
        RUST_TS_REGEXPS.with(|known| {
            let mut known = known.borrow_mut();
            if known.len() >= 256 {
                known.clear();
            }
            known.insert(key, compiled.clone());
        });
        Ok(compiled)
    }
}

const REGEX_SPACE: &str = r"\s\x{FEFF}--\x{85}";

/// A JavaScript pattern read character by character, written for the regex crate.
struct RegexTranslator {
    p: Vec<char>,
    i: usize,
    depth: usize,
    unicode: bool,
    dot_all: bool,
    named: bool,
    flags: String,
    /// The last term is one that a quantifier can repeat.
    repeatable: bool,
}

impl RegexTranslator {
    fn new(pattern: &str, flags: &str) -> RegexTranslator {
        let p: Vec<char> = pattern.chars().collect();
        let named = p.windows(4).any(|w| w[0] == '(' && w[1] == '?' && w[2] == '<' && w[3] != '=' && w[3] != '!');
        RegexTranslator { p, i: 0, depth: 0, unicode: flags.contains('u'), dot_all: flags.contains('s'), named, flags: flags.to_string(), repeatable: false }
    }

    fn at(&self, i: usize) -> Option<char> {
        self.p.get(i).copied()
    }

    fn rest_starts(&self, text: &str) -> bool {
        let mut i = self.i;
        for c in text.chars() {
            if self.at(i) != Some(c) {
                return false;
            }
            i += 1;
        }
        true
    }

    fn run(mut self) -> Result<String, String> {
        let mut out = String::new();
        while self.i < self.p.len() {
            out.push_str(&self.term()?);
        }
        if self.depth > 0 {
            return Err("Unterminated group".to_string());
        }
        let mut modes = String::new();
        if self.flags.contains('i') {
            modes.push('i');
        }
        if self.flags.contains('m') {
            modes.push_str("mR");
        }
        Ok(if modes.is_empty() { out } else { format!("(?{modes}){out}") })
    }

    /// a{2,3}: the end of the quantifier at i and its bounds (no upper bound for {2,}), if there is one.
    fn braces(&self) -> Option<(usize, usize, Option<usize>)> {
        let number = |i: &mut usize| -> Option<usize> {
            let start = *i;
            while matches!(self.at(*i), Some('0'..='9')) {
                *i += 1;
            }
            (*i > start).then(|| self.p[start..*i].iter().collect::<String>().parse().unwrap_or(usize::MAX))
        };
        let mut i = self.i + 1;
        let low = number(&mut i)?;
        let high = if self.at(i) == Some(',') {
            i += 1;
            number(&mut i)
        } else {
            Some(low)
        };
        if self.at(i) != Some('}') {
            return None;
        }
        Some((i + 1, low, high))
    }

    fn quantifier(&mut self, text: String) -> Result<String, String> {
        if !self.repeatable {
            return Err("Nothing to repeat".to_string());
        }
        let mut out = text;
        if self.at(self.i) == Some('?') {
            self.i += 1;
            out.push('?');
        }
        self.repeatable = false;
        Ok(out)
    }

    fn term(&mut self) -> Result<String, String> {
        let c = self.p[self.i];
        match c {
            '\\' => {
                if self.i + 1 >= self.p.len() {
                    return Err("\\ at end of pattern".to_string());
                }
                let assertion = matches!(self.at(self.i + 1), Some('b' | 'B'));
                let (text, _) = self.escape(false)?;
                self.repeatable = !assertion;
                Ok(text)
            }
            '[' => {
                let text = self.class()?;
                self.repeatable = true;
                Ok(text)
            }
            '(' => {
                let text = self.group()?;
                self.depth += 1;
                self.repeatable = false;
                Ok(text)
            }
            ')' => {
                if self.depth == 0 {
                    return Err("Unmatched ')'".to_string());
                }
                self.depth -= 1;
                self.i += 1;
                self.repeatable = true;
                Ok(")".to_string())
            }
            '.' => {
                self.i += 1;
                self.repeatable = true;
                Ok(if self.dot_all { "(?s:.)".to_string() } else { r"[^\n\r\x{2028}\x{2029}]".to_string() })
            }
            '*' | '+' | '?' => {
                self.i += 1;
                self.quantifier(c.to_string())
            }
            '{' => match self.braces() {
                Some((end, low, high)) => {
                    if high.is_some_and(|high| low > high) {
                        return Err("numbers out of order in {} quantifier".to_string());
                    }
                    let text: String = self.p[self.i..end].iter().collect();
                    self.i = end;
                    self.quantifier(text)
                }
                None => {
                    if self.unicode {
                        return Err("Lone quantifier brackets".to_string());
                    }
                    self.i += 1;
                    self.repeatable = true;
                    Ok(r"\{".to_string())
                }
            },
            '}' | ']' => {
                if self.unicode {
                    return Err("Lone quantifier brackets".to_string());
                }
                self.i += 1;
                self.repeatable = true;
                Ok(format!("\\{c}"))
            }
            '^' | '$' | '|' => {
                self.i += 1;
                self.repeatable = false;
                Ok(c.to_string())
            }
            _ => {
                self.i += 1;
                self.repeatable = true;
                Ok(regex_literal(c, false))
            }
        }
    }

    fn group(&mut self) -> Result<String, String> {
        if self.rest_starts("(?:") {
            self.i += 3;
            return Ok("(?:".to_string());
        }
        for (start, what) in [("(?=", "lookahead (?=...)"), ("(?!", "lookahead (?!...)"), ("(?<=", "lookbehind (?<=...)"), ("(?<!", "lookbehind (?<!...)")] {
            if self.rest_starts(start) {
                return Err(format!("{what} is not supported by rust-ts: the Rust regex crate has no lookaround"));
            }
        }
        if self.rest_starts("(?<") {
            let start = self.i + 3;
            let mut end = start;
            while self.at(end).is_some_and(|c| c != '>') {
                end += 1;
            }
            let name: String = self.p[start..end.min(self.p.len())].iter().collect();
            let valid = name.chars().next().is_some_and(|c| c.is_ascii_alphabetic() || c == '_') && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
            if self.at(end) != Some('>') || !valid {
                return Err("Invalid capture group name".to_string());
            }
            self.i = end + 1;
            return Ok(format!("(?P<{name}>"));
        }
        if self.rest_starts("(?") {
            return Err("Invalid group".to_string());
        }
        self.i += 1;
        Ok("(".to_string())
    }

    fn class(&mut self) -> Result<String, String> {
        self.i += 1;
        let negated = self.at(self.i) == Some('^');
        if negated {
            self.i += 1;
        }
        if self.at(self.i) == Some(']') {
            self.i += 1;
            return Ok(if negated { "(?s:.)".to_string() } else { r"[^\x{0}-\x{10FFFF}]".to_string() });
        }
        let mut body = String::new();
        loop {
            match self.at(self.i) {
                None => return Err("Unterminated character class".to_string()),
                Some(']') => break,
                _ => {}
            }
            let (a, from) = self.class_atom()?;
            if self.at(self.i) == Some('-') && self.at(self.i + 1).is_some_and(|c| c != ']') {
                self.i += 1;
                let (b, to) = self.class_atom()?;
                match (from, to) {
                    (Some(from), Some(to)) => {
                        if from > to {
                            return Err("Range out of order in character class".to_string());
                        }
                        body.push_str(&format!("{a}-{b}"));
                    }
                    _ => {
                        if self.unicode {
                            return Err("Invalid character class".to_string());
                        }
                        body.push_str(&format!(r"{a}\-{b}"));
                    }
                }
                continue;
            }
            body.push_str(&a);
        }
        self.i += 1;
        Ok(format!("[{}{body}]", if negated { "^" } else { "" }))
    }

    fn class_atom(&mut self) -> Result<(String, Option<char>), String> {
        if self.at(self.i) == Some('\\') {
            if self.i + 1 >= self.p.len() {
                return Err("\\ at end of pattern".to_string());
            }
            return self.escape(true);
        }
        let c = self.p[self.i];
        self.i += 1;
        Ok((regex_literal(c, true), Some(c)))
    }

    /// The escape at i, its backslash included: its text, and its character when it is one.
    fn escape(&mut self, in_class: bool) -> Result<(String, Option<char>), String> {
        let c = self.p[self.i + 1];
        self.i += 2;
        let one = |code: u32| -> Result<(String, Option<char>), String> {
            match char::from_u32(code) {
                Some(ch) => Ok((regex_literal(ch, in_class), Some(ch))),
                None => Err("a lone surrogate cannot be matched by rust-ts: Rust strings hold whole characters".to_string()),
            }
        };
        let class = match c.to_ascii_lowercase() {
            'd' => Some("0-9"),
            'w' => Some("0-9A-Za-z_"),
            's' => Some(REGEX_SPACE),
            _ => None,
        };
        if let Some(class) = class {
            let text = if c.is_ascii_uppercase() {
                format!("[^{class}]")
            } else if in_class && c != 's' {
                class.to_string()
            } else {
                format!("[{class}]")
            };
            return Ok((text, None));
        }
        match c {
            't' => one(9),
            'n' => one(10),
            'v' => one(11),
            'f' => one(12),
            'r' => one(13),
            'b' if in_class => one(8),
            'b' => Ok((r"(?-u:\b)".to_string(), None)),
            'B' if !in_class => Ok((r"(?-u:\B)".to_string(), None)),
            '0' if !matches!(self.at(self.i), Some('0'..='9')) => one(0),
            '0'..='9' => Err(format!("backreferences and octal escapes (\\{c}) are not supported by rust-ts")),
            'k' if self.unicode || self.named => Err("backreferences (\\k<name>) are not supported by rust-ts".to_string()),
            'c' => match self.at(self.i) {
                Some(letter) if letter.is_ascii_alphabetic() => {
                    self.i += 1;
                    one(letter as u32 % 32)
                }
                _ if self.unicode => Err("Invalid Unicode escape".to_string()),
                _ => {
                    // \c without a letter: a backslash, then c.
                    self.i -= 1;
                    one(92)
                }
            },
            'x' => match self.hex(2) {
                Some(code) => one(code),
                None if self.unicode => Err("Invalid escape".to_string()),
                None => one('x' as u32),
            },
            'u' => self.unicode_escape(in_class),
            'p' | 'P' if self.unicode => {
                if self.at(self.i) != Some('{') {
                    return Err("Invalid property name".to_string());
                }
                let start = self.i + 1;
                let mut end = start;
                while self.at(end).is_some_and(|c| c != '}') {
                    end += 1;
                }
                if self.at(end).is_none() {
                    return Err("Invalid property name".to_string());
                }
                let name: String = self.p[start..end].iter().collect();
                self.i = end + 1;
                Ok((format!("\\{c}{{{name}}}"), None))
            }
            _ => {
                if self.unicode && !r"^$\.*+?()[]{}|/".contains(c) && !(in_class && c == '-') {
                    return Err("Invalid escape".to_string());
                }
                one(c as u32)
            }
        }
    }

    fn hex(&mut self, digits: usize) -> Option<u32> {
        let text: String = self.p.get(self.i..self.i + digits)?.iter().collect();
        if text.chars().all(|c| c.is_ascii_hexdigit()) {
            self.i += digits;
            u32::from_str_radix(&text, 16).ok()
        } else {
            None
        }
    }

    fn unicode_escape(&mut self, in_class: bool) -> Result<(String, Option<char>), String> {
        let one = |code: u32| -> Result<(String, Option<char>), String> {
            match char::from_u32(code) {
                Some(ch) => Ok((regex_literal(ch, in_class), Some(ch))),
                None => Err("a lone surrogate cannot be matched by rust-ts: Rust strings hold whole characters".to_string()),
            }
        };
        if self.unicode && self.at(self.i) == Some('{') {
            let start = self.i + 1;
            let mut end = start;
            while self.at(end).is_some_and(|c| c.is_ascii_hexdigit()) {
                end += 1;
            }
            let code = u32::from_str_radix(&self.p[start..end].iter().collect::<String>(), 16).ok().filter(|c| *c <= 0x10FFFF);
            if end == start || self.at(end) != Some('}') || code.is_none() {
                return Err("Invalid Unicode escape".to_string());
            }
            self.i = end + 1;
            return one(code.unwrap_or(0));
        }
        let Some(code) = self.hex(4) else {
            return if self.unicode { Err("Invalid Unicode escape".to_string()) } else { one('u' as u32) };
        };
        // \uD83D\uDE00: a surrogate pair is one character.
        if (0xD800..=0xDBFF).contains(&code) && self.at(self.i) == Some('\\') && self.at(self.i + 1) == Some('u') {
            let save = self.i;
            self.i += 2;
            match self.hex(4) {
                Some(low) if (0xDC00..=0xDFFF).contains(&low) => return one(0x10000 + ((code - 0xD800) << 10) + (low - 0xDC00)),
                _ => self.i = save,
            }
        }
        one(code)
    }
}

/// A character, escaped when the regex crate reads it as syntax.
fn regex_literal(c: char, in_class: bool) -> String {
    let meta = if in_class { r"[]\^-&~" } else { r"\.+*?()|[]{}^$" };
    let code = c as u32;
    if meta.contains(c) {
        format!("\\{c}")
    } else if code < 0x20 || (0x7F..0xA0).contains(&code) || code == 0x2028 || code == 0x2029 {
        format!("\\x{{{code:X}}}")
    } else {
        c.to_string()
    }
}
`;
