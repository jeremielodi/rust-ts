// The runtime of Handlebars templates (handlebars.ts): rust_ts/template.rs.
//
// It follows the lexer, the grammar, the whitespace rules and the helpers of handlebars 4.7, so that a
// template gives the same text in Rust and in Node.js. What it does not have (block helpers of the
// program, partial blocks, decorators, raw blocks) is an error with a message.

export const templateRuntime = `use super::error::RustTsError;
use serde_json::Value;
use std::collections::HashMap;
use std::rc::Rc;
use std::sync::{Arc, LazyLock, Mutex};

fn error(message: String) -> RustTsError {
    RustTsError::new("Error", message)
}

// ---------- the parts of a template ----------

#[derive(Debug, Clone, Copy, Default, PartialEq)]
struct Strip {
    open: bool,
    close: bool,
}

#[derive(Debug, Clone)]
struct Path {
    original: String,
    parts: Vec<String>,
    data: bool,
    depth: usize,
    /// "this.name" and "./name" are never helpers.
    scoped: bool,
}

#[derive(Debug, Clone)]
enum Arg {
    Path(Path),
    Literal(Value),
    Undefined,
    Call(Box<Call>),
}

#[derive(Debug, Clone)]
struct Call {
    path: Path,
    params: Vec<Arg>,
    hash: Vec<(String, Arg)>,
}

#[derive(Debug, Clone, Default)]
struct Program {
    body: Vec<Node>,
    params: Vec<String>,
    chained: bool,
}

#[derive(Debug, Clone)]
struct Block {
    call: Call,
    program: Option<Program>,
    inverse: Option<Program>,
    open_strip: Strip,
    inverse_strip: Strip,
    close_strip: Strip,
}

#[derive(Debug, Clone)]
enum Node {
    Content { original: String, value: String, left: bool, right: bool },
    Comment(Strip),
    Mustache { call: Call, escaped: bool, strip: Strip },
    Partial { name: Arg, context: Option<Arg>, hash: Vec<(String, Arg)>, indent: String, strip: Strip },
    Block(Box<Block>),
}

// ---------- the lexer ----------

#[derive(Debug, Clone, PartialEq)]
enum Token {
    Content(String),
    Comment(Strip),
    Open { kind: Open, strip: bool },
    Close { triple: bool, strip: bool },
    /// {{else}} and {{^}}
    Inverse(Strip),
    Equals,
    Id(String, bool),
    Sep(char),
    Text(String),
    Number(String),
    Boolean(bool),
    Undefined,
    Null,
    Data,
    OpenParen,
    CloseParen,
    OpenParams,
    CloseParams,
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Open {
    Mustache,
    Raw,
    Ampersand,
    Partial,
    Block,
    End,
    Inverse,
    InverseChain,
}

struct Located {
    token: Token,
    at: usize,
}

/// The white space of JavaScript regular expressions.
fn is_space(c: char) -> bool {
    c == '\\u{feff}' || (c.is_whitespace() && c != '\\u{85}')
}

fn syntax(source: &str, at: usize, message: &str) -> RustTsError {
    let line = source[..at].matches('\\n').count();
    let start = source[..at].rfind('\\n').map_or(0, |i| i + 1);
    let end = source[at..].find('\\n').map_or(source.len(), |i| at + i);
    error(format!("Parse error on line {}:\\n{}\\n{}^\\n{message}", line + 1, &source[start..end], "-".repeat(source[start..at].chars().count())))
}

fn lex(source: &str) -> Result<Vec<Located>, RustTsError> {
    let mut tokens = Vec::new();
    let mut at = 0;
    while at < source.len() {
        let rest = &source[at..];
        let Some(open) = rest.find("{{") else {
            tokens.push(Located { token: Token::Content(rest.to_owned()), at });
            break;
        };
        let before = &rest[..open];
        // \\{{name}} is the text "{{name}}"; \\\\{{name}} is a backslash and the value.
        if before.ends_with('\\\\') && !before.ends_with("\\\\\\\\") {
            if open > 1 {
                tokens.push(Located { token: Token::Content(before[..open - 1].to_owned()), at });
            }
            let from = at + open;
            let tail = &source[from..];
            let next = tail[2..].find("{{").map_or(tail.len(), |i| {
                let mut end = i + 2;
                for _ in 0..2 {
                    if end > 2 && tail[..end].ends_with('\\\\') {
                        end -= 1;
                    }
                }
                end
            });
            tokens.push(Located { token: Token::Content(tail[..next].to_owned()), at: from });
            at = from + next;
            continue;
        }
        let text = before.strip_suffix('\\\\').unwrap_or(before);
        if !text.is_empty() {
            tokens.push(Located { token: Token::Content(text.to_owned()), at });
        }
        at = mustache(source, at + open, &mut tokens)?;
    }
    Ok(tokens)
}

/// The tokens of {{...}}, and the position after it.
fn mustache(source: &str, start: usize, tokens: &mut Vec<Located>) -> Result<usize, RustTsError> {
    let text = &source[start..];
    if text.starts_with("{{{{") {
        return Err(syntax(source, start, "raw blocks are not supported by rust-ts"));
    }
    let mut at = 2;
    let strip = text[at..].starts_with('~');
    at += usize::from(strip);
    if text[at..].starts_with("!--") {
        let mut from = at + 1;
        while let Some(found) = text[from..].find("--") {
            let end = from + found + 2;
            for (close, strips) in [("}}", false), ("~}}", true)] {
                if text[end..].starts_with(close) {
                    tokens.push(Located { token: Token::Comment(Strip { open: strip, close: strips }), at: start });
                    return Ok(start + end + close.len());
                }
            }
            from += found + 1;
        }
        return Err(syntax(source, start, "the comment is not closed: --}}"));
    }
    if text[at..].starts_with('!') {
        let Some(end) = text[at..].find("}}") else { return Err(syntax(source, start, "the comment is not closed: }}")) };
        let close = text[..at + end].ends_with('~');
        tokens.push(Located { token: Token::Comment(Strip { open: strip, close }), at: start });
        return Ok(start + at + end + 2);
    }
    let skip = |from: usize| from + text[from..].find(|c: char| !is_space(c)).unwrap_or(text.len() - from);
    let closes = |from: usize| text[from..].starts_with("}}").then_some(false).or_else(|| text[from..].starts_with("~}}").then_some(true));
    if text[at..].starts_with('^') {
        let after = skip(at + 1);
        if let Some(close) = closes(after) {
            tokens.push(Located { token: Token::Inverse(Strip { open: strip, close }), at: start });
            return Ok(start + after + 2 + usize::from(close));
        }
    }
    let word = skip(at);
    if text[word..].starts_with("else") {
        let after = skip(word + 4);
        if let Some(close) = closes(after) {
            tokens.push(Located { token: Token::Inverse(Strip { open: strip, close }), at: start });
            return Ok(start + after + 2 + usize::from(close));
        }
    }
    let kind = match text[at..].chars().next() {
        Some('>') => Open::Partial,
        Some('#') if text[at + 1..].starts_with('>') => return Err(syntax(source, start, "partial blocks {{#> ...}} are not supported by rust-ts")),
        Some('#') if text[at + 1..].starts_with('*') => return Err(syntax(source, start, "decorators {{#*...}} are not supported by rust-ts")),
        Some('*') => return Err(syntax(source, start, "decorators {{*...}} are not supported by rust-ts")),
        Some('#') => Open::Block,
        Some('/') => Open::End,
        Some('^') => Open::Inverse,
        Some('{') => Open::Raw,
        Some('&') => Open::Ampersand,
        _ if text[word..].starts_with("else") && !text[word + 4..].starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_') => {
            at = word + 3;
            Open::InverseChain
        }
        _ => {
            at -= 1;
            Open::Mustache
        }
    };
    at += 1;
    tokens.push(Located { token: Token::Open { kind, strip }, at: start });
    loop {
        at = skip(at);
        let rest = &text[at..];
        let Some(c) = rest.chars().next() else { return Err(syntax(source, source.len(), "the expression is not closed: }}")) };
        let (from, here) = (at, start + at);
        let mut push = |token: Token, length: usize| {
            tokens.push(Located { token, at: here });
            at += length;
        };
        if rest.starts_with("}}}") || rest.starts_with("}~}}") {
            let strip = rest.starts_with("}~");
            push(Token::Close { triple: true, strip }, 3 + usize::from(strip));
            return Ok(start + at);
        }
        if let Some(strip) = closes(from) {
            push(Token::Close { triple: false, strip }, 2 + usize::from(strip));
            return Ok(start + at);
        }
        let ends = |length: usize, of: &str| rest[length..].chars().next().is_some_and(|c| is_space(c) || of.contains(c));
        match c {
            '(' => push(Token::OpenParen, 1),
            ')' => push(Token::CloseParen, 1),
            '=' => push(Token::Equals, 1),
            '@' => push(Token::Data, 1),
            '|' => push(Token::CloseParams, 1),
            '.' if rest.starts_with("..") => push(Token::Id("..".to_owned(), false), 2),
            '.' if ends(1, "=~}/.)|") => push(Token::Id(".".to_owned(), false), 1),
            '.' | '/' => push(Token::Sep(c), 1),
            '"' | '\\'' => {
                let mut value = String::new();
                let mut chars = rest.char_indices().skip(1).peekable();
                let mut end = None;
                while let Some((i, d)) = chars.next() {
                    if d == '\\\\' && chars.peek().is_some_and(|(_, next)| *next == c) {
                        value.push(c);
                        chars.next();
                    } else if d == c {
                        end = Some(i + 1);
                        break;
                    } else {
                        value.push(d);
                    }
                }
                let Some(end) = end else { return Err(syntax(source, here, "the text is not closed")) };
                push(Token::Text(value), end);
            }
            '[' => {
                let mut value = String::new();
                let mut chars = rest.char_indices().skip(1).peekable();
                let mut end = None;
                while let Some((i, d)) = chars.next() {
                    if d == '\\\\' && chars.peek().is_some_and(|(_, next)| *next == ']' || *next == '\\\\') {
                        value.extend(chars.next().map(|(_, next)| next));
                    } else if d == ']' {
                        end = Some(i + 1);
                        break;
                    } else {
                        value.push(d);
                    }
                }
                let Some(end) = end else { return Err(syntax(source, here, "the name is not closed: ]")) };
                push(Token::Id(value, true), end);
            }
            _ => {
                let length = rest.find(|d: char| is_space(d) || "!\\"#%&'()*+,./;<=>@[\\\\]^\`{|}~".contains(d)).unwrap_or(rest.len());
                let name = &rest[..length];
                if rest.starts_with("as") && rest[2..].starts_with(is_space) && text[skip(from + 2)..].starts_with('|') {
                    let length = skip(from + 2) + 1 - from;
                    push(Token::OpenParams, length);
                    continue;
                }
                let number = number(rest);
                if let Some(number) = number.filter(|n| ends(n.len(), "~})")) {
                    push(Token::Number(number.to_owned()), number.len());
                    continue;
                }
                if length == 0 || !ends(length, "=~}/.)|") {
                    return Err(syntax(source, here, &format!("unexpected character: {c}")));
                }
                let value = ends(length, "~})");
                push(match name {
                    "true" | "false" if value => Token::Boolean(name == "true"),
                    "undefined" if value => Token::Undefined,
                    "null" if value => Token::Null,
                    _ => Token::Id(name.to_owned(), false),
                }, length);
            }
        }
    }
}

/// -12.5 at the start of the text.
fn number(text: &str) -> Option<&str> {
    let digits = |from: usize| text[from..].bytes().take_while(u8::is_ascii_digit).count();
    let start = usize::from(text.starts_with('-'));
    let whole = digits(start);
    if whole == 0 {
        return None;
    }
    let mut end = start + whole;
    if text[end..].starts_with('.') && digits(end + 1) > 0 {
        end += 1 + digits(end + 1);
    }
    Some(&text[..end])
}

// ---------- the parser ----------

struct Parser<'a> {
    source: &'a str,
    tokens: Vec<Located>,
    at: usize,
}

struct Inverse {
    strip: Strip,
    program: Program,
    chain: bool,
}

impl Parser<'_> {
    fn peek(&self) -> Option<&Token> {
        self.tokens.get(self.at).map(|t| &t.token)
    }

    fn place(&self) -> usize {
        self.tokens.get(self.at).map_or(self.source.len(), |t| t.at)
    }

    fn fail<T>(&self, message: &str) -> Result<T, RustTsError> {
        Err(syntax(self.source, self.place(), message))
    }

    fn take(&mut self, token: &Token) -> bool {
        let found = self.peek() == Some(token);
        self.at += usize::from(found);
        found
    }

    fn close(&mut self, triple: bool) -> Result<bool, RustTsError> {
        if let Some(Token::Close { triple: found, strip }) = self.peek() {
            let strip = *strip;
            if *found == triple {
                self.at += 1;
                return Ok(strip);
            }
        }
        self.fail(if triple { "expected }}}" } else { "expected }}" })
    }

    fn program(&mut self) -> Result<Program, RustTsError> {
        let mut body = Vec::new();
        loop {
            match self.peek() {
                Some(Token::Content(text)) => {
                    let text = text.clone();
                    self.at += 1;
                    body.push(Node::Content { value: text.clone(), original: text, left: false, right: false });
                }
                Some(Token::Comment(strip)) => {
                    body.push(Node::Comment(*strip));
                    self.at += 1;
                }
                Some(Token::Open { kind, strip }) => {
                    let (kind, open) = (*kind, *strip);
                    match kind {
                        Open::End | Open::InverseChain => break,
                        Open::Mustache | Open::Raw | Open::Ampersand => {
                            self.at += 1;
                            let (call, _) = self.call(false)?;
                            let close = self.close(kind == Open::Raw)?;
                            body.push(Node::Mustache { call, escaped: kind == Open::Mustache, strip: Strip { open, close } });
                        }
                        Open::Partial => {
                            self.at += 1;
                            let name = if self.peek() == Some(&Token::OpenParen) { self.arg()? } else { self.head()?.0 };
                            let (mut params, hash) = self.params()?;
                            if params.len() > 1 {
                                return Err(error(format!("Unsupported number of partial arguments: {}", params.len())));
                            }
                            let close = self.close(false)?;
                            body.push(Node::Partial { name, context: params.pop(), hash, indent: String::new(), strip: Strip { open, close } });
                        }
                        Open::Block | Open::Inverse => body.push(self.block(kind == Open::Inverse)?),
                    }
                }
                Some(Token::Inverse(_)) | None => break,
                Some(_) => return self.fail("unexpected expression"),
            }
        }
        Ok(Program { body, ..Program::default() })
    }

    fn block(&mut self, inverted: bool) -> Result<Node, RustTsError> {
        let (open, start, call, params) = self.open_block()?;
        let mut program = self.program()?;
        program.params = params;
        let inverse = self.inverse(!inverted)?;
        let Some(Token::Open { kind: Open::End, strip }) = self.peek() else { return self.fail("expected the end of the block: {{/...}}") };
        let open_strip = *strip;
        self.at += 1;
        let name = self.head()?;
        let close = Strip { open: open_strip, close: self.close(false)? };
        let name = match &name.0 { Arg::Path(path) => path.original.clone(), _ => String::new() };
        if name != call.path.original {
            let line = self.source[..start].matches('\\n').count() + 1;
            let column = self.source[self.source[..start].rfind('\\n').map_or(0, |i| i + 1)..start].encode_utf16().count();
            return Err(error(format!("{} doesn't match {name} - {line}:{column}", call.path.original)));
        }
        Ok(Node::Block(Box::new(Self::prepare(open, call, program, inverse, close, inverted))))
    }

    /// {{#name params as |x|}}: its strip, the place of its name, and its parts.
    fn open_block(&mut self) -> Result<(Strip, usize, Call, Vec<String>), RustTsError> {
        let Some(Token::Open { strip, .. }) = self.peek() else { return self.fail("expected a block") };
        let open = *strip;
        self.at += 1;
        let start = self.place();
        let (call, params) = self.call(true)?;
        Ok((Strip { open, close: self.close(false)? }, start, call, params))
    }

    fn prepare(open: Strip, call: Call, program: Program, inverse: Option<Inverse>, close: Strip, inverted: bool) -> Block {
        let inverse_strip = inverse.as_ref().map_or_else(Strip::default, |i| i.strip);
        let other = inverse.map(|mut i| {
            if let (true, Some(Node::Block(first))) = (i.chain, i.program.body.first_mut()) {
                first.close_strip = close;
            }
            i.program
        });
        let (program, inverse) = if inverted { (other, Some(program)) } else { (Some(program), other) };
        Block { call, program, inverse, open_strip: open, inverse_strip, close_strip: close }
    }

    fn inverse(&mut self, chains: bool) -> Result<Option<Inverse>, RustTsError> {
        if let Some(Token::Inverse(strip)) = self.peek() {
            let strip = *strip;
            self.at += 1;
            return Ok(Some(Inverse { strip, program: self.program()?, chain: false }));
        }
        if !chains || !matches!(self.peek(), Some(Token::Open { kind: Open::InverseChain, .. })) {
            return Ok(None);
        }
        let (strip, _, call, params) = self.open_block()?;
        let mut program = self.program()?;
        program.params = params;
        let next = self.inverse(true)?;
        let close = next.as_ref().map_or_else(Strip::default, |n| n.strip);
        let block = Self::prepare(strip, call, program, next, close, false);
        Ok(Some(Inverse { strip, program: Program { body: vec![Node::Block(Box::new(block))], params: Vec::new(), chained: true }, chain: true }))
    }

    fn call(&mut self, block: bool) -> Result<(Call, Vec<String>), RustTsError> {
        let path = match self.head()?.0 {
            Arg::Path(path) => path,
            _ => return self.fail("expected a name"),
        };
        let (params, hash) = self.params()?;
        let mut names = Vec::new();
        if block && self.take(&Token::OpenParams) {
            while let Some(Token::Id(name, _)) = self.peek() {
                names.push(name.clone());
                self.at += 1;
            }
            if names.is_empty() || !self.take(&Token::CloseParams) {
                return self.fail("expected as |name|");
            }
        }
        Ok((Call { path, params, hash }, names))
    }

    /// The name of an expression: a literal there is the name of a property.
    fn head(&mut self) -> Result<(Arg, usize), RustTsError> {
        let at = self.place();
        let name = match self.peek() {
            Some(Token::Text(text)) => text.clone(),
            Some(Token::Number(text)) => js_number(text.parse().unwrap_or(f64::NAN)),
            Some(Token::Boolean(value)) => value.to_string(),
            Some(Token::Undefined) => "undefined".to_owned(),
            Some(Token::Null) => "null".to_owned(),
            _ => return Ok((Arg::Path(self.path()?), at)),
        };
        self.at += 1;
        Ok((Arg::Path(Path { original: name.clone(), parts: vec![name], data: false, depth: 0, scoped: false }), at))
    }

    fn params(&mut self) -> Result<(Vec<Arg>, Vec<(String, Arg)>), RustTsError> {
        let (mut params, mut hash) = (Vec::new(), Vec::new());
        loop {
            match self.peek() {
                Some(Token::Close { .. } | Token::CloseParen | Token::OpenParams) => return Ok((params, hash)),
                Some(Token::Id(name, _)) if self.tokens.get(self.at + 1).map(|t| &t.token) == Some(&Token::Equals) => {
                    let name = name.clone();
                    self.at += 2;
                    hash.push((name, self.arg()?));
                }
                _ if !hash.is_empty() => return self.fail("expected name=value"),
                _ => params.push(self.arg()?),
            }
        }
    }

    fn arg(&mut self) -> Result<Arg, RustTsError> {
        let value = match self.peek() {
            Some(Token::Text(text)) => Arg::Literal(Value::from(text.as_str())),
            Some(Token::Number(text)) => Arg::Literal(text.parse::<i64>().map_or_else(|_| Value::from(text.parse::<f64>().unwrap_or(f64::NAN)), Value::from)),
            Some(Token::Boolean(value)) => Arg::Literal(Value::Bool(*value)),
            Some(Token::Undefined) => Arg::Undefined,
            Some(Token::Null) => Arg::Literal(Value::Null),
            Some(Token::OpenParen) => {
                self.at += 1;
                let (call, _) = self.call(false)?;
                if !self.take(&Token::CloseParen) {
                    return self.fail("expected )");
                }
                return Ok(Arg::Call(Box::new(call)));
            }
            _ => return Ok(Arg::Path(self.path()?)),
        };
        self.at += 1;
        Ok(value)
    }

    fn path(&mut self) -> Result<Path, RustTsError> {
        let data = self.take(&Token::Data);
        let mut path = Path { original: if data { "@".to_owned() } else { String::new() }, parts: Vec::new(), data, depth: 0, scoped: false };
        loop {
            let Some(Token::Id(name, quoted)) = self.peek() else { return self.fail("expected a name") };
            let (name, quoted) = (name.clone(), *quoted);
            path.original.push_str(&name);
            if !quoted && matches!(name.as_str(), ".." | "." | "this") {
                if !path.parts.is_empty() {
                    let (line, column) = (self.source[..self.place()].matches('\\n').count() + 1, self.place());
                    return Err(error(format!("Invalid path: {} - {line}:{column}", path.original)));
                }
                path.depth += usize::from(name == "..");
                path.scoped = true;
            } else {
                path.parts.push(name);
            }
            self.at += 1;
            let Some(Token::Sep(c)) = self.peek() else { return Ok(path) };
            path.original.push(*c);
            self.at += 1;
        }
    }
}

// ---------- the lines that hold only a block ----------

fn trailing(text: &str) -> &str {
    &text[text.trim_end_matches(is_space).len()..]
}

fn leading(text: &str) -> &str {
    &text[..text.len() - text.trim_start_matches(is_space).len()]
}

/// The node at this place ends a line: \`i\` is the place of the node after it.
fn ends_line(body: &[Node], i: usize, root: bool) -> bool {
    match i.checked_sub(1).map(|i| &body[i]) {
        None => root,
        Some(Node::Content { original, .. }) => trailing(original).contains('\\n') || (i == 1 && root && trailing(original).len() == original.len()),
        Some(_) => false,
    }
}

fn starts_line(body: &[Node], i: usize, root: bool) -> bool {
    match body.get(i) {
        None => root,
        Some(Node::Content { original, .. }) => leading(original).contains('\\n') || (i + 1 == body.len() && root && leading(original).len() == original.len()),
        Some(_) => false,
    }
}

fn omit_right(node: Option<&mut Node>, all: bool) {
    let Some(Node::Content { value, right, .. }) = node else { return };
    if !all && *right {
        return;
    }
    let rest = if all {
        value.trim_start_matches(is_space)
    } else {
        let rest = value.trim_start_matches([' ', '\\t']);
        let rest = match rest.strip_prefix('\\r') {
            Some(line) => line,
            None => rest,
        };
        rest.strip_prefix('\\n').unwrap_or(rest)
    };
    *right = rest.len() != value.len();
    *value = rest.to_owned();
}

fn omit_left(node: Option<&mut Node>, all: bool) -> bool {
    let Some(Node::Content { value, left, .. }) = node else { return false };
    if !all && *left {
        return false;
    }
    let rest = if all { value.trim_end_matches(is_space) } else { value.trim_end_matches([' ', '\\t']) }.len();
    *left = rest != value.len();
    value.truncate(rest);
    *left
}

impl Program {
    fn first(&mut self) -> Option<&mut Node> {
        self.body.first_mut()
    }

    fn last(&mut self) -> Option<&mut Node> {
        self.body.last_mut()
    }

    fn clean(&mut self, root: bool) {
        let mut i = 0;
        while i < self.body.len() {
            let (mut inline, mut opens, mut closes) = (false, false, false);
            let strip = match &mut self.body[i] {
                Node::Content { .. } => {
                    i += 1;
                    continue;
                }
                Node::Mustache { strip, .. } => *strip,
                Node::Comment(strip) | Node::Partial { strip, .. } => {
                    inline = true;
                    *strip
                }
                Node::Block(block) => {
                    (opens, closes) = block.clean();
                    Strip { open: block.open_strip.open, close: block.close_strip.close }
                }
            };
            let (before, after) = (ends_line(&self.body, i, root), starts_line(&self.body, i + 1, root));
            if strip.close {
                omit_right(self.body.get_mut(i + 1), true);
            }
            if strip.open && i > 0 {
                omit_left(self.body.get_mut(i - 1), true);
            }
            if inline && before && after {
                omit_right(self.body.get_mut(i + 1), false);
                if i > 0 && omit_left(self.body.get_mut(i - 1), false) {
                    let spaces = match &self.body[i - 1] {
                        Node::Content { original, .. } => original[original.trim_end_matches([' ', '\\t']).len()..].to_owned(),
                        _ => String::new(),
                    };
                    if let Node::Partial { indent, .. } = &mut self.body[i] {
                        *indent = spaces;
                    }
                }
            }
            if opens && before {
                if let Node::Block(block) = &mut self.body[i] {
                    omit_right(block.program.as_mut().or(block.inverse.as_mut()).and_then(Program::first), false);
                }
                if i > 0 {
                    omit_left(self.body.get_mut(i - 1), false);
                }
            }
            if closes && after {
                omit_right(self.body.get_mut(i + 1), false);
                if let Node::Block(block) = &mut self.body[i] {
                    omit_left(block.inverse.as_mut().or(block.program.as_mut()).and_then(Program::last), false);
                }
            }
            i += 1;
        }
    }

    /// The program of the first {{else if}}, or this one.
    fn first_inverse(&mut self) -> &mut Program {
        if self.chained {
            if let Some(Node::Block(block)) = self.body.first_mut() {
                return block.program.as_mut().expect("a chained block has a program");
            }
            unreachable!("a chained program is a block");
        }
        self
    }

    /// The program after the last {{else if}}.
    fn last_inverse(&mut self) -> &mut Program {
        let mut program = self;
        while program.chained {
            match program.body.last_mut() {
                Some(Node::Block(block)) => program = block.program.as_mut().expect("a chained block has a program"),
                _ => unreachable!("a chained program is a block"),
            }
        }
        program
    }
}

impl Block {
    /// Its first and its last tags are alone on their lines, as far as its content tells.
    fn clean(&mut self) -> (bool, bool) {
        for program in [self.program.as_mut(), self.inverse.as_mut()].into_iter().flatten() {
            program.clean(false);
        }
        let (program, mut inverse) = match (self.program.as_mut(), self.inverse.as_mut()) {
            (Some(program), inverse) => (program, inverse),
            (None, Some(inverse)) => (inverse, None),
            (None, None) => return (false, false),
        };
        let opens = starts_line(&program.body, 0, false);
        let closes = match inverse.as_mut() {
            Some(inverse) => {
                let first = inverse.first_inverse();
                ends_line(&first.body, first.body.len(), false)
            }
            None => ends_line(&program.body, program.body.len(), false),
        };
        if self.open_strip.close {
            omit_right(program.first(), true);
        }
        if let Some(inverse) = inverse {
            if self.inverse_strip.open {
                omit_left(program.last(), true);
            }
            if self.inverse_strip.close {
                omit_right(inverse.first_inverse().first(), true);
            }
            if self.close_strip.open {
                omit_left(inverse.last_inverse().last(), true);
            }
            let first = inverse.first_inverse();
            if ends_line(&program.body, program.body.len(), false) && starts_line(&first.body, 0, false) {
                omit_left(program.last(), false);
                omit_right(first.first(), false);
            }
        } else if self.close_strip.open {
            omit_left(program.last(), true);
        }
        (opens, closes)
    }
}

fn parse(source: &str) -> Result<Program, RustTsError> {
    let mut parser = Parser { source, tokens: lex(source)?, at: 0 };
    let mut program = parser.program()?;
    if parser.at < parser.tokens.len() {
        return parser.fail("this has no open block");
    }
    program.clean(true);
    Ok(program)
}

// ---------- the values ----------

/// A value of the data, or the one that a helper gives.
#[derive(Clone)]
enum Val<'a> {
    Undefined,
    Data(&'a Value),
    Made(Rc<Value>),
    Safe(Rc<str>),
}

impl<'a> Val<'a> {
    fn json(&self) -> Option<&Value> {
        match self {
            Val::Data(value) => Some(value),
            Val::Made(value) => Some(value),
            Val::Undefined | Val::Safe(_) => None,
        }
    }

    fn to_json(&self) -> Value {
        match self {
            Val::Safe(text) => Value::from(&**text),
            _ => self.json().cloned().unwrap_or(Value::Null),
        }
    }

    fn is_null(&self) -> bool {
        matches!(self, Val::Undefined) || matches!(self.json(), Some(Value::Null))
    }

    fn truthy(&self) -> bool {
        match self.json() {
            Some(Value::Null | Value::Bool(false)) => false,
            Some(Value::Number(n)) => n.as_f64() != Some(0.0),
            Some(Value::String(text)) => !text.is_empty(),
            Some(_) => true,
            None => matches!(self, Val::Safe(_)),
        }
    }

    /// What {{#if}} and {{#with}} call empty: 0 is a value, [] is not.
    fn is_empty(&self) -> bool {
        match self.json() {
            Some(Value::Array(items)) => items.is_empty(),
            Some(Value::Number(_)) => false,
            _ => !self.truthy(),
        }
    }

    /// context == other, as JavaScript compares them: an object is equal to itself only.
    fn same(&self, other: &Val) -> bool {
        match (self.json(), other.json()) {
            (Some(a @ (Value::Array(_) | Value::Object(_))), Some(b)) => std::ptr::eq(a, b),
            (Some(a), Some(b)) => a == b,
            (None, None) => matches!((self, other), (Val::Undefined, Val::Undefined)),
            _ => self.is_null() && other.is_null(),
        }
    }

    fn get(&self, name: &str) -> Val<'a> {
        let length = |n: usize| Val::Made(Rc::new(Value::from(n)));
        match self {
            Val::Data(Value::Object(map)) => map.get(name).map_or(Val::Undefined, Val::Data),
            Val::Data(Value::Array(items)) if name != "length" => name.parse().ok().and_then(|i: usize| items.get(i)).map_or(Val::Undefined, Val::Data),
            _ => match self.json() {
                Some(Value::Object(map)) => map.get(name).map_or(Val::Undefined, |v| Val::Made(Rc::new(v.clone()))),
                Some(Value::Array(items)) if name == "length" => length(items.len()),
                Some(Value::Array(items)) => name.parse().ok().and_then(|i: usize| items.get(i)).map_or(Val::Undefined, |v| Val::Made(Rc::new(v.clone()))),
                Some(Value::String(text)) if name == "length" => length(text.encode_utf16().count()),
                _ => Val::Undefined,
            },
        }
    }
}

/// String(value)
fn js_text(value: &Value) -> String {
    match value {
        Value::Null => "null".to_owned(),
        Value::Bool(value) => value.to_string(),
        Value::Number(n) if n.is_f64() => js_number(n.as_f64().unwrap_or(f64::NAN)),
        Value::Number(n) => n.to_string(),
        Value::String(text) => text.clone(),
        Value::Array(items) => items.iter().map(|v| if v.is_null() { String::new() } else { js_text(v) }).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".to_owned(),
    }
}

fn js_number(x: f64) -> String {
    (rust_ts_double(x + 0.0)).to_string()
}

/// Handlebars.escapeExpression(text)
#[allow(dead_code)]
pub fn rust_ts_escape_expression(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    escape(text, &mut out);
    out
}

fn escape(text: &str, out: &mut String) {
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\\'' => out.push_str("&#x27;"),
            '\`' => out.push_str("&#x60;"),
            '=' => out.push_str("&#x3D;"),
            _ => out.push(c),
        }
    }
}

// ---------- the helpers of the program ----------

/// new Handlebars.SafeString(text): written without changing its characters.
#[derive(Debug, Clone)]
#[allow(dead_code)]
pub struct RustTsSafeString(pub String);

/// The values that a template gives to a helper.
#[allow(dead_code)]
pub struct RustTsTemplateArgs<'a> {
    name: &'a str,
    values: Vec<Option<Value>>,
}

impl RustTsTemplateArgs<'_> {
    #[allow(dead_code)]
    pub fn get<T: serde::de::DeserializeOwned>(&self, index: usize, expected: &str) -> Result<T, RustTsError> {
        let value = self.values.get(index).cloned().flatten();
        let found = value.as_ref().map_or_else(|| "undefined".to_owned(), js_text);
        // 3.0 is an integer in JavaScript.
        let value = match value {
            Some(Value::Number(n)) if n.is_f64() && n.as_f64().is_some_and(|x| x.fract() == 0.0 && x.abs() < 9e15) => Value::from(n.as_f64().unwrap_or(0.0) as i64),
            value => value.unwrap_or(Value::Null),
        };
        serde_json::from_value(value).map_err(|_| error(format!("the helper {} expects {expected} as its argument {}, not {found}", self.name, index + 1)))
    }
}

/// What a helper gives back.
#[allow(dead_code)]
pub enum RustTsHelperValue {
    Json(Value),
    Safe(String),
}

type Helper = fn(&RustTsTemplateArgs) -> Result<RustTsHelperValue, RustTsError>;

// A render takes the tables as they are when it starts: registering copies them only if one is in use.
static HELPERS: LazyLock<Mutex<Arc<HashMap<String, Helper>>>> = LazyLock::new(Mutex::default);
static PARTIALS: LazyLock<Mutex<Arc<HashMap<String, RustTsTemplate>>>> = LazyLock::new(Mutex::default);

#[allow(dead_code)]
pub fn rust_ts_register_helper(name: &str, helper: Helper) {
    Arc::make_mut(&mut HELPERS.lock().unwrap()).insert(name.to_owned(), helper);
}

#[allow(dead_code)]
pub fn rust_ts_register_partial(name: &str, template: RustTsTemplate) {
    Arc::make_mut(&mut PARTIALS.lock().unwrap()).insert(name.to_owned(), template);
}

// ---------- rendering ----------

/// Handlebars.compile(source): the template is read once, its errors come when it is used, as in Node.js.
#[derive(Debug, Clone)]
#[allow(dead_code)]
pub struct RustTsTemplate {
    program: Arc<Result<Program, RustTsError>>,
    escapes: bool,
}

/// @index, @key, @first and @last of a loop, and the loops around it.
struct Frame<'a, 'f> {
    values: Vec<(&'static str, Value)>,
    root: Val<'a>,
    parent: Option<&'f Frame<'a, 'f>>,
}

/// The names of {{#each list as |item index|}}.
type Names<'a> = Rc<Vec<Vec<(String, Val<'a>)>>>;

#[derive(Clone)]
struct Scope<'a, 'f> {
    /// The value of \`this\`, then those of ../
    contexts: Rc<Vec<Val<'a>>>,
    frame: &'f Frame<'a, 'f>,
    names: Names<'a>,
}

impl<'a> Scope<'a, '_> {
    fn this(&self) -> &Val<'a> {
        &self.contexts[0]
    }

    /// The same value of \`this\` adds no level for ../
    fn with(&self, context: Val<'a>) -> Self {
        let mut scope = self.clone();
        if !context.same(self.this()) {
            let mut contexts = Vec::with_capacity(self.contexts.len() + 1);
            contexts.push(context);
            contexts.extend(self.contexts.iter().cloned());
            scope.contexts = Rc::new(contexts);
        }
        scope
    }

    fn naming(mut self, program: &Program, values: &[Val<'a>]) -> Self {
        if !program.params.is_empty() {
            let mut names = (*self.names).clone();
            names.insert(0, program.params.iter().cloned().zip(values.iter().cloned().chain(std::iter::repeat(Val::Undefined))).collect());
            self.names = Rc::new(names);
        }
        self
    }

    fn named(&self, path: &Path) -> Option<Val<'a>> {
        if path.data || path.scoped || path.depth > 0 {
            return None;
        }
        let name = path.parts.first()?;
        self.names.iter().flatten().find(|(n, _)| n == name).map(|(_, value)| value.clone())
    }

    fn read(&self, path: &Path) -> Val<'a> {
        let mut parts = path.parts.iter();
        let mut value = if path.data {
            let mut frame = Some(self.frame);
            for _ in 0..path.depth {
                frame = frame.and_then(|f| f.parent);
            }
            let Some(name) = parts.next() else { return Val::Undefined };
            let mut found = Val::Undefined;
            if name == "root" {
                found = self.frame.root.clone();
            } else {
                // A frame starts as a copy of the one around it.
                while let Some(f) = frame {
                    if let Some((_, v)) = f.values.iter().find(|(n, _)| n == name) {
                        found = Val::Made(Rc::new(v.clone()));
                        break;
                    }
                    frame = f.parent;
                }
            }
            found
        } else if let Some(value) = self.named(path) {
            parts.next();
            value
        } else {
            self.contexts.get(path.depth).cloned().unwrap_or(Val::Undefined)
        };
        for part in parts {
            if value.is_null() {
                break;
            }
            value = value.get(part);
        }
        value
    }
}

struct Renderer {
    helpers: Arc<HashMap<String, Helper>>,
    partials: Arc<HashMap<String, RustTsTemplate>>,
    escapes: bool,
}

const BUILT_IN: [&str; 5] = ["if", "unless", "each", "with", "lookup"];

impl Renderer {
    fn is_helper(&self, path: &Path) -> bool {
        !path.data && !path.scoped && path.depth == 0 && path.parts.len() == 1 && (self.helpers.contains_key(&path.parts[0]) || BUILT_IN.contains(&path.parts[0].as_str()))
    }

    fn arg<'a>(&self, arg: &Arg, scope: &Scope<'a, '_>) -> Result<Val<'a>, RustTsError> {
        Ok(match arg {
            Arg::Path(path) => scope.read(path),
            Arg::Literal(value) => Val::Made(Rc::new(value.clone())),
            Arg::Undefined => Val::Undefined,
            Arg::Call(call) => self.call(call, scope)?,
        })
    }

    /// A helper with its arguments: {{money price "F"}}
    fn call<'a>(&self, call: &Call, scope: &Scope<'a, '_>) -> Result<Val<'a>, RustTsError> {
        let name = call.path.original.as_str();
        if !self.is_helper(&call.path) {
            if call.params.is_empty() && call.hash.is_empty() {
                return Ok(Val::Undefined);
            }
            return Err(error(format!("Missing helper: \\"{name}\\"")));
        }
        let values = call.params.iter().map(|p| self.arg(p, scope)).collect::<Result<Vec<_>, _>>()?;
        if let Some(helper) = self.helpers.get(name) {
            if !call.hash.is_empty() {
                return Err(error(format!("rust-ts: the helper {name} takes values, not {}=...", call.hash[0].0)));
            }
            let values = values.iter().map(|v| (!matches!(v, Val::Undefined)).then(|| v.to_json())).collect();
            return Ok(match helper(&RustTsTemplateArgs { name, values })? {
                RustTsHelperValue::Json(value) => Val::Made(Rc::new(value)),
                RustTsHelperValue::Safe(text) => Val::Safe(text.into()),
            });
        }
        if name != "lookup" {
            return Err(error(format!("rust-ts: {name} is a block: {{{{#{name} ...}}}}")));
        }
        let (Some(object), Some(field)) = (values.first(), values.get(1)) else { return Ok(Val::Undefined) };
        if !object.truthy() {
            return Ok(object.clone());
        }
        Ok(object.get(&field.json().map_or_else(|| "undefined".to_owned(), js_text)))
    }

    fn render(&self, program: &Program, scope: &Scope, out: &mut String) -> Result<(), RustTsError> {
        for node in &program.body {
            match node {
                Node::Content { value, .. } => out.push_str(value),
                Node::Comment(_) => {}
                Node::Mustache { call, escaped, .. } => {
                    let named = scope.named(&call.path).is_some();
                    let value = if !call.params.is_empty() || !call.hash.is_empty() || (!named && self.is_helper(&call.path)) { self.call(call, scope)? } else { scope.read(&call.path) };
                    match &value {
                        Val::Safe(text) => out.push_str(text),
                        _ if value.is_null() => {}
                        _ => {
                            let text = value.json().map(js_text).unwrap_or_default();
                            if *escaped && self.escapes { escape(&text, out) } else { out.push_str(&text) }
                        }
                    }
                }
                Node::Partial { name, context, hash, indent, .. } => self.partial(name, context.as_ref(), hash, indent, scope, out)?,
                Node::Block(block) => self.block(block, scope, out)?,
            }
        }
        Ok(())
    }

    fn partial(&self, name: &Arg, context: Option<&Arg>, hash: &[(String, Arg)], indent: &str, scope: &Scope, out: &mut String) -> Result<(), RustTsError> {
        let name = match name {
            Arg::Path(path) => path.original.clone(),
            other => self.arg(other, scope)?.json().map_or_else(|| "undefined".to_owned(), js_text),
        };
        let Some(template) = self.partials.get(&name) else { return Err(error(format!("The partial {name} could not be found"))) };
        let mut context = context.map_or_else(|| Ok(scope.this().clone()), |c| self.arg(c, scope))?;
        if !hash.is_empty() {
            let mut object = match context.json() {
                Some(Value::Object(map)) => map.clone(),
                _ => serde_json::Map::new(),
            };
            for (name, value) in hash {
                match self.arg(value, scope)? {
                    Val::Undefined => { object.remove(name); }
                    value => { object.insert(name.clone(), value.to_json()); }
                }
            }
            context = Val::Made(Rc::new(Value::Object(object)));
        }
        let program = (*template.program).as_ref().map_err(Clone::clone)?;
        let inner = Scope { names: Rc::default(), ..scope.with(context) };
        if indent.is_empty() {
            return self.render(program, &inner, out);
        }
        let mut text = String::new();
        self.render(program, &inner, &mut text)?;
        let mut lines = text.split('\\n').peekable();
        while let Some(line) = lines.next() {
            if line.is_empty() && lines.peek().is_none() {
                break;
            }
            out.push_str(indent);
            out.push_str(line);
            if lines.peek().is_some() {
                out.push('\\n');
            }
        }
        Ok(())
    }

    fn block(&self, block: &Block, scope: &Scope, out: &mut String) -> Result<(), RustTsError> {
        let call = &block.call;
        let name = call.path.original.as_str();
        let empty = Program::default();
        let (program, inverse) = (block.program.as_ref().unwrap_or(&empty), block.inverse.as_ref().unwrap_or(&empty));
        let helper = self.is_helper(&call.path) && scope.named(&call.path).is_none();
        if !helper {
            if !call.params.is_empty() || !call.hash.is_empty() {
                return Err(error(format!("Missing helper: \\"{name}\\"")));
            }
            // {{#items}} ... {{/items}}
            let value = scope.read(&call.path);
            return match value.json() {
                Some(Value::Bool(true)) => self.render(program, scope, out),
                None | Some(Value::Null | Value::Bool(false)) => self.render(inverse, scope, out),
                Some(Value::Array(_)) => self.each(&value, program, inverse, scope, out),
                Some(_) => self.render(program, &scope.with(value.clone()).naming(program, &[]), out),
            };
        }
        if self.helpers.contains_key(name) {
            return Err(error(format!("rust-ts: the helper {name} gives a value, it cannot be a block")));
        }
        if name == "lookup" {
            return Err(error("rust-ts: lookup gives a value, it cannot be a block".to_owned()));
        }
        if call.params.len() != 1 {
            return Err(error(if name == "each" { "Must pass iterator to #each".to_owned() } else { format!("#{name} requires exactly one argument") }));
        }
        let value = self.arg(&call.params[0], scope)?;
        match name {
            "if" | "unless" => {
                let zero = match call.hash.iter().find(|(name, _)| name == "includeZero") {
                    Some((_, value)) => self.arg(value, scope)?.truthy(),
                    None => false,
                };
                let shown = !((!zero && !value.truthy()) || value.is_empty());
                self.render(if shown == (name == "if") { program } else { inverse }, scope, out)
            }
            "with" if value.is_empty() => self.render(inverse, scope, out),
            "with" => self.render(program, &scope.with(value.clone()).naming(program, &[value]), out),
            _ => self.each(&value, program, inverse, scope, out),
        }
    }

    fn each<'a>(&self, list: &Val<'a>, program: &Program, inverse: &Program, scope: &Scope<'a, '_>, out: &mut String) -> Result<(), RustTsError> {
        let keys: Vec<Value> = match list.json() {
            Some(Value::Array(items)) => (0..items.len()).map(Value::from).collect(),
            // JavaScript gives the keys that are numbers first.
            Some(Value::Object(map)) => {
                let index = |key: &str| key.parse::<u32>().ok().filter(|n| n.to_string() == key && *n != u32::MAX);
                let mut numbers: Vec<u32> = map.keys().filter_map(|k| index(k)).collect();
                numbers.sort_unstable();
                numbers.iter().map(|n| Value::from(n.to_string())).chain(map.keys().filter(|k| index(k).is_none()).map(|k| Value::from(k.as_str()))).collect()
            }
            _ => Vec::new(),
        };
        if keys.is_empty() {
            return self.render(inverse, scope, out);
        }
        let count = keys.len();
        for (i, key) in keys.into_iter().enumerate() {
            let value = list.get(&js_text(&key));
            let frame = Frame {
                values: vec![("key", key.clone()), ("index", Value::from(i)), ("first", Value::Bool(i == 0)), ("last", Value::Bool(i + 1 == count))],
                root: scope.frame.root.clone(),
                parent: Some(scope.frame),
            };
            let inner = scope.with(value.clone()).naming(program, &[value, Val::Made(Rc::new(key))]);
            self.render(program, &Scope { contexts: inner.contexts, names: inner.names, frame: &frame }, out)?;
        }
        Ok(())
    }
}

impl RustTsTemplate {
    pub fn compile(source: &str, escapes: bool) -> RustTsTemplate {
        RustTsTemplate { program: Arc::new(parse(source)), escapes }
    }

    /// template(data)
    pub fn render<T: serde::Serialize + ?Sized>(&self, data: &T) -> Result<String, RustTsError> {
        let data = serde_json::to_value(data).map_err(|e| error(e.to_string()))?;
        let program = (*self.program).as_ref().map_err(Clone::clone)?;
        let renderer = Renderer { helpers: HELPERS.lock().unwrap().clone(), partials: PARTIALS.lock().unwrap().clone(), escapes: self.escapes };
        let frame = Frame { values: Vec::new(), root: Val::Data(&data), parent: None };
        let scope = Scope { contexts: Rc::new(vec![Val::Data(&data)]), frame: &frame, names: Rc::default() };
        let mut out = String::new();
        renderer.render(program, &scope, &mut out)?;
        Ok(out)
    }
}
`;
