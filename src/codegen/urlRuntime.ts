// The Rust code of URL and URLSearchParams (urls.ts): rust_ts/url.rs and rust_ts/params.rs.

/** rust_ts/params.rs: URLSearchParams, without a crate. */
export function paramsRuntime(rust: string): string | undefined {
  const url = /\bRustTsUrl\b|\brust_ts_(?:try_)?url\b/.test(rust);
  if (!url && !/\bRustTsSearchParams\b/.test(rust)) return undefined;
  return PARAMS;
}

const PARAMS = String.raw`use std::fmt;

/// URLSearchParams: the names and the values, in their order.
#[derive(Clone, Debug, Default, PartialEq, Eq, Hash)]
pub struct RustTsSearchParams {
    pub pairs: Vec<(String, String)>,
    /// A parameter changed since the URL was read: its query is written again.
    pub edited: bool,
}

#[allow(dead_code)]
impl RustTsSearchParams {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn parse(text: &str) -> Self {
        let text = text.strip_prefix('?').unwrap_or(text);
        let pairs = text.split('&').filter(|part| !part.is_empty()).map(|part| {
            let (name, value) = match part.find('=') {
                Some(at) => (&part[..at], &part[at + 1..]),
                None => (part, ""),
            };
            (decode(name), decode(value))
        }).collect();
        RustTsSearchParams { pairs, edited: false }
    }

    pub fn from_pairs(pairs: Vec<(String, String)>) -> Self {
        RustTsSearchParams { pairs, edited: false }
    }

    pub fn get(&self, name: &str) -> Option<String> {
        self.pairs.iter().find(|pair| pair.0 == name).map(|pair| pair.1.clone())
    }

    pub fn get_all(&self, name: &str) -> Vec<String> {
        self.pairs.iter().filter(|pair| pair.0 == name).map(|pair| pair.1.clone()).collect()
    }

    pub fn has(&self, name: &str, value: Option<String>) -> bool {
        self.pairs.iter().any(|pair| pair.0 == name && value.as_ref().map_or(true, |v| *v == pair.1))
    }

    pub fn append(&mut self, name: &str, value: &str) {
        self.pairs.push((name.to_string(), value.to_string()));
        self.edited = true;
    }

    pub fn set(&mut self, name: &str, value: &str) {
        match self.pairs.iter().position(|pair| pair.0 == name) {
            Some(first) => {
                self.pairs[first].1 = value.to_string();
                let mut at = 0;
                self.pairs.retain(|pair| {
                    at += 1;
                    at <= first + 1 || pair.0 != name
                });
            }
            None => self.pairs.push((name.to_string(), value.to_string())),
        }
        self.edited = true;
    }

    pub fn delete(&mut self, name: &str, value: Option<String>) {
        self.pairs.retain(|pair| pair.0 != name || value.as_ref().map_or(false, |v| *v != pair.1));
        self.edited = true;
    }

    pub fn sort(&mut self) {
        // JavaScript compares the UTF-16 units of the names.
        self.pairs.sort_by(|a, b| a.0.encode_utf16().cmp(b.0.encode_utf16()));
        self.edited = true;
    }

    pub fn keys(&self) -> Vec<String> {
        self.pairs.iter().map(|pair| pair.0.clone()).collect()
    }

    pub fn values(&self) -> Vec<String> {
        self.pairs.iter().map(|pair| pair.1.clone()).collect()
    }

    pub fn entries(&self) -> Vec<(String, String)> {
        self.pairs.clone()
    }

    pub fn size(&self) -> i32 {
        self.pairs.len() as i32
    }
}

impl fmt::Display for RustTsSearchParams {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut text = String::new();
        for (name, value) in &self.pairs {
            if !text.is_empty() {
                text.push('&');
            }
            encode(name, &mut text);
            text.push('=');
            encode(value, &mut text);
        }
        f.write_str(&text)
    }
}

/// application/x-www-form-urlencoded: a space is +, the other bytes %XX.
fn encode(text: &str, out: &mut String) {
    for byte in text.bytes() {
        match byte {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'*' | b'-' | b'.' | b'_' => out.push(byte as char),
            b' ' => out.push('+'),
            _ => out.push_str(&format!("%{:02X}", byte)),
        }
    }
}

/// The text of + and %XX; a % without two digits stays as it is.
fn decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let digit = |at: usize| bytes.get(at).and_then(|&d| (d as char).to_digit(16));
    let mut out = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while at < bytes.len() {
        match (bytes[at], digit(at + 1), digit(at + 2)) {
            (b'%', Some(high), Some(low)) => {
                out.push((high * 16 + low) as u8);
                at += 2;
            }
            (b'+', _, _) => out.push(b' '),
            (byte, _, _) => out.push(byte),
        }
        at += 1;
    }
    String::from_utf8(out).unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned())
}
`;

const WRITES = ["href", "protocol", "username", "password", "host", "hostname", "port", "pathname", "search", "hash"];
const READS = ["origin", ...WRITES];
const reader = (name: string): string => `    pub fn ${name}(&self) -> String {\n        quirks::${name}(&self.current()).to_string()\n    }`;

/** rust_ts/url.rs: URL, on the url crate. */
export function urlRuntime(rust: string, serde: boolean): string | undefined {
  const used = (name: string): boolean => new RegExp(`\\b${name}\\(`).test(rust);
  const tests = used("rust_ts_can_parse_url"), makes = used("rust_ts_url"), tries = used("rust_ts_try_url");
  const type = makes || tries || /\bRustTsUrl\b/.test(rust);
  if (!type && !tests) return undefined;
  const parts: string[] = [];
  if (tries) parts.push("use super::error::RustTsError;");
  if (type) parts.push("use super::params::RustTsSearchParams;\nuse std::borrow::Cow;\nuse std::fmt;\nuse url::{quirks, Url};");
  else parts.push("use url::Url;");
  if (tests || makes || tries) parts.push(PARSE);
  if (makes) parts.push(`/// new URL(text, base): an invalid text ends the program, as an error that nothing catches.
pub fn rust_ts_url(text: &str, base: Option<String>) -> RustTsUrl {
    match parse(text, base) {
        Some(url) => RustTsUrl::from_url(url),
        None => panic!("TypeError: Invalid URL"),
    }
}`);
  if (tries) parts.push(`/// new URL(text, base), or the TypeError that a try catches.
pub fn rust_ts_try_url(text: &str, base: Option<String>) -> Result<RustTsUrl, RustTsError> {
    parse(text, base).map(RustTsUrl::from_url).ok_or_else(|| RustTsError::new("TypeError", "Invalid URL".to_string()))
}`);
  if (tests) parts.push(`/// URL.canParse(text, base)
pub fn rust_ts_can_parse_url(text: &str, base: Option<String>) -> bool {
    parse(text, base).is_some()
}`);
  if (type) {
    parts.push(TYPE, `#[allow(dead_code)]\nimpl RustTsUrl {\n${[FROM_URL, ...READS.map(reader), ...WRITES.map(writer), CURRENT].join("\n\n")}\n}`, DISPLAY);
    if (serde) parts.push(`impl serde::Serialize for RustTsUrl {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_str(self)
    }
}`);
  }
  return parts.join("\n\n") + "\n";
}

/** A value that JavaScript ignores changes nothing; an invalid href ends the program. */
function writer(name: string): string {
  const call = `quirks::set_${name}(&mut self.url, value)`;
  const lines = ["self.url = self.current().into_owned();",
    name === "href" ? `if ${call}.is_err() {\n            panic!("TypeError: Invalid URL");\n        }` : ["pathname", "search", "hash"].includes(name) ? call + ";" : `let _ = ${call};`];
  lines.push(name === "href" || name === "search" ? "self.search_params = RustTsSearchParams::parse(quirks::search(&self.url));" : "self.search_params.edited = false;");
  return `    pub fn set_${name}(&mut self, value: &str) {\n        ${lines.join("\n        ")}\n    }`;
}

const FROM_URL = `    fn from_url(url: Url) -> Self {
        let search_params = RustTsSearchParams::parse(quirks::search(&url));
        RustTsUrl { url, search_params }
    }

    pub fn to_json(&self) -> String {
        self.to_string()
    }`;

const PARSE = `fn parse(text: &str, base: Option<String>) -> Option<Url> {
    match base {
        Some(base) => Url::parse(&base).ok()?.join(text).ok(),
        None => Url::parse(text).ok(),
    }
}`;

const TYPE = `/// URL, as the WHATWG standard reads it.
#[derive(Clone)]
pub struct RustTsUrl {
    url: Url,
    pub search_params: RustTsSearchParams,
}`;

const CURRENT = `    /// The URL with the parameters that the program changed.
    fn current(&self) -> Cow<'_, Url> {
        if !self.search_params.edited {
            return Cow::Borrowed(&self.url);
        }
        let mut url = self.url.clone();
        quirks::set_search(&mut url, &self.search_params.to_string());
        Cow::Owned(url)
    }`;

const DISPLAY = `impl fmt::Display for RustTsUrl {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.current().as_str())
    }
}

impl fmt::Debug for RustTsUrl {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:?}", self.current().as_str())
    }
}

impl PartialEq for RustTsUrl {
    fn eq(&self, other: &Self) -> bool {
        self.current() == other.current()
    }
}`;
