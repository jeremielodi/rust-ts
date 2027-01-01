// The runtime of express.static and res.sendFile: the `send` package (0.19) that both use,
// with the defaults of serve-static 1.16. Appended to the express runtime module, which
// keeps the fields of ExpressResponse and ExpressIncoming private.
//
//   app.use(express.static("public"))  → .layer(from_fn_with_state(ExpressStatic::new("public", "/", &[]), express_static))
//   res.sendFile(path)                 → res.send_file(&incoming, &path, None).await
//
// A file gets Accept-Ranges, Cache-Control (public, max-age=0), Last-Modified, a weak ETag
// (size and modification time) and the Content-Type of its extension (mime 1.6, with
// charset=UTF-8 for text). Conditional requests answer 304 or 412, a single byte range
// 206 and an unsatisfiable one 416. A path that ends with / serves its index.html; a
// directory without the slash redirects (express.static) or goes on to the next route
// (res.sendFile). A name that starts with "." at the end of the path is not served.
// express.static passes the requests it cannot serve to the next middleware and routes;
// the errors found once a file exists use finalhandler's page, as with NODE_ENV=production.

import { MIME_TYPES } from "./mimeTypes.js";

export function sendRuntime(rust: string): string {
  if (!/\b(ExpressStatic|send_(?:file|download)(?:_options)?|send_file_then|download_then|express_decode_path)\b/.test(rust)) return "";
  return RUNTIME + mimeTable();
}

/** The types of the extensions. */
export function mimeTable(): string {
  const table = MIME_TYPES.trim().split("\n").map(line => {
    const [ext, type] = line.split(" ");
    return `    ("${ext}", "${type}"),`;
  });
  return `
/// The MIME types of mime 1.6 by extension, sorted for a binary search.
#[allow(dead_code)]
const EXPRESS_MIME_TYPES: &[(&str, &str)] = &[
${table.join("\n")}
];`;
}

const ENCODE_URL = String.raw`/// encodeurl: the characters a URL cannot hold as %XX, the escapes already there kept.
#[allow(dead_code)]
fn express_encode_url(text: &str) -> String {
    let mut out = String::new();
    let bytes = text.as_bytes();
    for (i, &byte) in bytes.iter().enumerate() {
        let encoded = byte == b'%'
            && !(i + 2 < bytes.len() && bytes[i + 1].is_ascii_hexdigit() && bytes[i + 2].is_ascii_hexdigit());
        let allowed = matches!(byte, 0x21 | 0x23..=0x3B | 0x3D | 0x3F..=0x5F | 0x61..=0x7A | 0x7C | 0x7E);
        if allowed && !encoded {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}`;

const ESCAPE_HTML = String.raw`#[allow(dead_code)]
fn express_escape_html(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&#39;")
}`;

/** The addresses and the texts of a page, for the modules that do not have this runtime. */
export const URL_TEXTS = ENCODE_URL + "\n\n" + ESCAPE_HTML;

const RUNTIME = String.raw`

/// express.static(root): the files of a directory, with the defaults of serve-static.
#[derive(Clone)]
#[allow(dead_code)]
pub struct ExpressStatic {
    options: FileOptions,
    root: std::path::PathBuf,
    mount: &'static str,
    /// The GET routes declared before express.static: Express answers them first.
    before: &'static [&'static str],
}

#[allow(dead_code)]
impl ExpressStatic {
    /// The root is resolved once, from the current directory, as serve-static does.
    pub fn new(root: &str, mount: &'static str, before: &'static [&'static str]) -> Self {
        Self { root: express_resolve(root), mount, before, options: FileOptions::default() }
    }

    pub fn options(mut self, options: FileOptions) -> Self {
        self.options = options;
        self
    }
}

#[derive(Clone, Copy)]
pub struct FileOptions {
    pub max_age: u64,
    pub etag: bool,
    pub dotfiles: &'static str,
    pub fallthrough: bool,
}

impl Default for FileOptions {
    fn default() -> Self {
        Self { max_age: 0, etag: true, dotfiles: "", fallthrough: true }
    }
}

/// The layer of app.use(express.static(root)): a file under the root answers GET and HEAD;
/// the requests it cannot serve go on to the next middleware and the routes.
#[allow(dead_code)]
pub async fn express_static(
    axum::extract::State(files): axum::extract::State<ExpressStatic>,
    request: axum::extract::Request,
    next: axum::middleware::Next,
) -> axum::response::Response {
    use axum::response::IntoResponse;
    let head = request.method() == axum::http::Method::HEAD;
    let original = request.uri().path();
    let mount = files.mount.len();
    let under = files.mount == "/"
        || (original.len() >= mount
            && original.as_bytes()[..mount].eq_ignore_ascii_case(files.mount.as_bytes())
            && matches!(original.as_bytes().get(mount), None | Some(b'/')));
    if !under || files.before.iter().any(|route| express_matches(route, original)) {
        return next.run(request).await;
    }
    if !head && request.method() != axum::http::Method::GET {
        if files.options.fallthrough { return next.run(request).await; }
        let mut res = ExpressResponse::new();
        res.status = 405;
        res.set_header("allow", "GET, HEAD");
        res.set_header("content-length", "0");
        res.body = Some(axum::body::Body::empty());
        return res.into_response();
    }
    // The path below the mount path: empty at the mount path itself, which then redirects.
    let path = if files.mount == "/" { original } else { &original[mount..] };
    let trailing = path.ends_with('/');
    let Some(target) = express_decode_uri_component(path) else {
        if !files.options.fallthrough { return ExpressResponse::error(400).into_response(); }
        return next.run(request).await;
    };
    let mut res = ExpressResponse::new();
    match express_send(&mut res, request.headers(), head, &target, trailing, Some(&files.root), files.options).await {
        Ok(()) => res.into_response(),
        Err(ExpressMissing::Directory) if !trailing => express_redirect_slash(request.uri()).into_response(),
        Err(ExpressMissing::Status(status, error)) if status >= 500 || !files.options.fallthrough => {
            eprintln!("{error}");
            res.fail(status, "", &[]);
            res.into_response()
        }
        Err(_) => next.run(request).await,
    }
}

/// The layer of the catch-all route: Express decodes its parameter, the whole path, and
/// answers 400 when an escape is invalid.
#[allow(dead_code)]
pub async fn express_decode_path(request: axum::extract::Request, next: axum::middleware::Next) -> axum::response::Response {
    use axum::response::IntoResponse;
    let path = request.uri().path();
    if express_decode_uri_component(path).is_none() {
        eprintln!("URIError: Failed to decode param '{path}'");
        return ExpressResponse::error(400).into_response();
    }
    next.run(request).await
}

#[allow(dead_code)]
impl ExpressResponse {
    /// res.sendFile(path) and res.sendFile(name, { root }): the file, as send answers it.
    pub async fn send_file(&mut self, incoming: &ExpressIncoming, path: &str, root: Option<&str>) {
        self.send_file_options(incoming, path, root, FileOptions::default()).await;
    }

    pub async fn send_file_options(&mut self, incoming: &ExpressIncoming, path: &str, root: Option<&str>, options: FileOptions) {
        // Express's isAbsolute, the same on every system.
        let bytes = path.as_bytes();
        let absolute = bytes.first() == Some(&b'/')
            || (bytes.get(1) == Some(&b':') && matches!(bytes.get(2), Some(b'\\' | b'/')))
            || path.starts_with("\\\\");
        if root.is_none() && !absolute {
            eprintln!("TypeError: path must be absolute or specify root to res.sendFile");
            return self.fail(500, "", &[]);
        }
        let root = root.map(express_resolve);
        let head = incoming.method == axum::http::Method::HEAD;
        match express_send(self, &incoming.headers, head, path, path.ends_with('/'), root.as_deref(), options).await {
            Ok(()) => {}
            // A directory: Express goes on to the next route, and none is left.
            Err(ExpressMissing::Directory) => {
                let message = format!("Cannot {} {}", incoming.method, express_encode_url(incoming.uri.path()));
                self.fail(404, &message, &[]);
            }
            Err(ExpressMissing::Status(status, error)) => {
                eprintln!("{error}");
                self.fail(status, "", &[]);
            }
        }
    }

    /// finalhandler's page for an error passed on with next(err): the headers set before
    /// stay, except those of the content. An empty message is the reason of the status.
    fn fail(&mut self, status: u16, message: &str, headers: &[(&str, &str)]) {
        self.headers.retain(|(name, _)| !matches!(name.as_str(), "content-encoding" | "content-language" | "content-range" | "content-length"));
        self.body = None;
        for (name, value) in headers {
            self.set_header(name, value);
        }
        self.set_header("content-security-policy", "default-src 'none'");
        self.set_header("x-content-type-options", "nosniff");
        self.set_header("content-type", "text/html; charset=utf-8");
        let reason = axum::http::StatusCode::from_u16(status).ok().and_then(|code| code.canonical_reason()).unwrap_or("");
        self.status = i32::from(status);
        self.error = None;
        self.body = Some(express_html_document("Error", &express_escape_html(if message.is_empty() { reason } else { message })).into_bytes().into());
    }
}

/// Why send found no file to answer with.
#[allow(dead_code)]
enum ExpressMissing {
    /// 400 for a bad path, 403 for a path that leaves the root, 404 for a missing or hidden
    /// file..., with the error that Express logs when it passes it on.
    Status(u16, String),
    /// A directory, without a slash at the end of the path.
    Directory,
}

/// send(req, target).pipe(res): target is the decoded path, below root when there is one.
#[allow(dead_code)]
async fn express_send(
    res: &mut ExpressResponse,
    headers: &axum::http::HeaderMap,
    head: bool,
    target: &str,
    trailing: bool,
    root: Option<&std::path::Path>,
    options: FileOptions,
) -> Result<(), ExpressMissing> {
    if target.contains('\0') {
        return Err(express_http_error(400));
    }
    let separator = |c: char| c == '/' || (cfg!(windows) && c == '\\');
    // path.normalize: "." goes, ".." removes the part before it; below a root, a ".." left over leaves it.
    let mut parts: Vec<&str> = Vec::new();
    let mut up = false;
    for part in target.split(separator) {
        match part {
            "" | "." => {}
            ".." if root.is_some() => up |= parts.pop().is_none(),
            ".." => up = true,
            _ => parts.push(part),
        }
    }
    if up {
        return Err(express_http_error(403));
    }
    // A dotfile at the end of the path is ignored (a dot directory before it is not).
    if matches!(options.dotfiles, "ignore" | "deny") && parts.iter().any(|p| p.starts_with('.')) {
        return Err(express_http_error(if options.dotfiles == "deny" { 403 } else { 404 }));
    }
    if options.dotfiles.is_empty() && !target.ends_with(separator) && parts.last().is_some_and(|part| part.len() > 1 && part.starts_with('.')) {
        return Err(express_http_error(404));
    }
    let path = match root {
        // Joined as text, as path.join: a part such as "C:" stays below the root.
        Some(root) => {
            let mut path = root.as_os_str().to_owned();
            for part in &parts {
                path.push(std::path::MAIN_SEPARATOR_STR);
                path.push(part);
            }
            std::path::PathBuf::from(path)
        }
        None => std::path::PathBuf::from(target),
    };
    if trailing {
        let index = path.join("index.html");
        return match express_stat(&index).await {
            Ok(meta) if !meta.is_dir() => express_send_found(res, headers, head, &index, &meta, options).await,
            Ok(_) => Err(express_http_error(404)),
            Err(missing) => Err(missing),
        };
    }
    match express_stat(&path).await {
        Ok(meta) if meta.is_dir() => Err(ExpressMissing::Directory),
        Ok(meta) => express_send_found(res, headers, head, &path, &meta, options).await,
        Err(missing) => Err(missing),
    }
}

/// The reply of a file: its headers, then 412, 304, 416, a range (206) or the whole file.
#[allow(dead_code)]
async fn express_send_found(
    res: &mut ExpressResponse,
    headers: &axum::http::HeaderMap,
    head: bool,
    path: &std::path::Path,
    meta: &std::fs::Metadata,
    options: FileOptions,
) -> Result<(), ExpressMissing> {
    if res.body.is_some() {
        eprintln!("Error: Can't set headers after they are sent.");
        return Ok(());
    }
    let size = meta.len();
    // stat.mtime in milliseconds, rounded as Node.js rounds it.
    let modified = meta
        .modified()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |time| (time.as_secs() as f64 * 1000.0 + f64::from(time.subsec_nanos()) / 1e6).round() as u64);
    let defaults = [
        ("accept-ranges", "bytes".to_owned()),
        ("cache-control", format!("public, max-age={}", options.max_age)),
        ("last-modified", express_http_date((modified / 1000) as i64)),
        ("etag", format!("W/\"{size:x}-{modified:x}\"")),
        ("content-type", express_mime_type(path)),
    ];
    for (name, value) in defaults {
        if (name != "etag" || options.etag) && res.header(name).is_none() {
            res.set_header(name, &value);
        }
    }
    let request = |name: &str| express_request_header(headers, name);
    let etag = res.header("etag").map(str::to_owned);
    let last_modified = res.header("last-modified").and_then(express_parse_http_date);
    let conditional = ["if-match", "if-unmodified-since", "if-none-match", "if-modified-since"];
    if conditional.iter().any(|name| request(name).is_some()) {
        if express_precondition_failed(request("if-match").as_deref(), request("if-unmodified-since").as_deref(), etag.as_deref(), last_modified) {
            express_log(412);
            res.fail(412, "", &[]);
            return Ok(());
        }
        let cachable = (200..300).contains(&res.status) || res.status == 304;
        let fresh = express_fresh(
            request("if-modified-since").as_deref(),
            request("if-none-match").as_deref(),
            request("cache-control").as_deref(),
            etag.as_deref(),
            last_modified,
        );
        if cachable && fresh {
            res.headers.retain(|(name, _)| {
                !matches!(name.as_str(), "content-encoding" | "content-language" | "content-length" | "content-range" | "content-type")
            });
            res.status = 304;
            res.body = Some(axum::body::Body::empty());
            return Ok(());
        }
    }
    let mut offset = 0;
    let mut len = size;
    let range = request("range").filter(|range| range.trim_start_matches(' ').starts_with("bytes="));
    if let Some(range) = range.filter(|_| express_range_fresh(request("if-range").as_deref(), etag.as_deref(), last_modified)) {
        match express_parse_range(size, &range) {
            None => {
                express_log(416);
                res.fail(416, "", &[("content-range", &format!("bytes */{size}"))]);
                return Ok(());
            }
            Some(ranges) if ranges.len() == 1 => {
                let (start, end) = ranges[0];
                res.status = 206;
                res.set_header("content-range", &format!("bytes {start}-{end}/{size}"));
                offset = start;
                len = end - start + 1;
            }
            // Several ranges: the whole file.
            Some(_) => {}
        }
    }
    res.set_header("content-length", &len.to_string());
    if head {
        res.body = Some(axum::body::Body::empty());
        return Ok(());
    }
    match express_read(path, offset, len).await {
        Ok(bytes) => res.body = Some(bytes),
        Err(_) => res.fail(500, "", &[]),
    }
    Ok(())
}

/// fs.stat on a blocking thread; send's status for its errors.
#[allow(dead_code)]
async fn express_stat(path: &std::path::Path) -> Result<std::fs::Metadata, ExpressMissing> {
    use std::io::ErrorKind;
    let file = path.to_path_buf();
    let error = match tokio::task::spawn_blocking(move || std::fs::metadata(file)).await {
        Ok(Ok(meta)) => return Ok(meta),
        Ok(Err(error)) => error,
        Err(error) => std::io::Error::other(error),
    };
    let shown = path.display();
    Err(match error.kind() {
        ErrorKind::NotFound => ExpressMissing::Status(404, format!("Error: ENOENT: no such file or directory, stat '{shown}'")),
        ErrorKind::NotADirectory => ExpressMissing::Status(404, format!("Error: ENOTDIR: not a directory, stat '{shown}'")),
        ErrorKind::InvalidFilename => ExpressMissing::Status(404, format!("Error: ENAMETOOLONG: name too long, stat '{shown}'")),
        _ => ExpressMissing::Status(500, format!("Error: {error}, stat '{shown}'")),
    })
}

/// An error of http-errors, as Express logs it: NotFoundError: Not Found.
#[allow(dead_code)]
fn express_http_error(status: u16) -> ExpressMissing {
    let reason = axum::http::StatusCode::from_u16(status).ok().and_then(|code| code.canonical_reason()).unwrap_or("");
    let name: String = reason.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
    ExpressMissing::Status(status, format!("{name}Error: {reason}"))
}

/// Logs an error that send passes on once it found the file (412, 416).
#[allow(dead_code)]
fn express_log(status: u16) {
    if let ExpressMissing::Status(_, error) = express_http_error(status) {
        eprintln!("{error}");
    }
}

/// Stream only the selected bytes, with backpressure from the HTTP body.
#[allow(dead_code)]
async fn express_read(path: &std::path::Path, offset: u64, len: u64) -> std::io::Result<axum::body::Body> {
    use tokio::io::{AsyncReadExt, AsyncSeekExt};
    let mut file = tokio::fs::File::open(path).await?;
    if offset != 0 {
        file.seek(std::io::SeekFrom::Start(offset)).await?;
    }
    Ok(axum::body::Body::from_stream(tokio_util::io::ReaderStream::with_capacity(file.take(len), 65536)))
}

/// path.resolve(path): absolute from the current directory, without "." and "..".
#[allow(dead_code)]
fn express_resolve(path: &str) -> std::path::PathBuf {
    use std::path::Component;
    let path = std::path::Path::new(path);
    let absolute = std::env::current_dir().map(|dir| dir.join(path)).unwrap_or_else(|_| path.to_path_buf());
    let mut out = std::path::PathBuf::new();
    for component in absolute.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other),
        }
    }
    out
}

/// Whether a route path (literal parts, :name, *) matches a request path as Express
/// matches it: whatever the case, with an optional slash at the end.
#[allow(dead_code)]
fn express_matches(route: &str, path: &str) -> bool {
    if route == "*" || route == "/*" {
        return true;
    }
    let path = if path.len() > 1 { path.strip_suffix('/').unwrap_or(path) } else { path };
    if route == "/" {
        return path == "/";
    }
    let mut parts = path.split('/').skip(1);
    let matched = route.split('/').skip(1).all(|segment| match parts.next() {
        Some(part) if segment.starts_with(':') => !part.is_empty(),
        Some(part) => segment.eq_ignore_ascii_case(part),
        None => false,
    });
    matched && parts.next().is_none()
}

/// decodeURIComponent: None where JavaScript throws (a bad escape, invalid UTF-8).
#[allow(dead_code)]
fn express_decode_uri_component(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = bytes.get(i + 1..i + 3).filter(|hex| hex.iter().all(u8::is_ascii_hexdigit))?;
            out.push(u8::from_str_radix(std::str::from_utf8(hex).ok()?, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

${ENCODE_URL}

/// The 301 of express.static for a directory: the same URL with a slash.
#[allow(dead_code)]
fn express_redirect_slash(uri: &axum::http::Uri) -> ExpressResponse {
    let path = format!("{}/", uri.path());
    let rest = path.trim_start_matches('/');
    let path = if path.len() - rest.len() > 1 { format!("/{rest}") } else { path };
    let location = express_encode_url(&match uri.query() {
        Some(query) => format!("{path}?{query}"),
        None => path,
    });
    let mut res = ExpressResponse::new();
    res.status = 301;
    res.set_header("content-type", "text/html; charset=UTF-8");
    res.set_header("content-security-policy", "default-src 'none'");
    res.set_header("x-content-type-options", "nosniff");
    res.set_header("location", &location);
    res.body = Some(express_html_document("Redirecting", &format!("Redirecting to {}", express_escape_html(&location))).into_bytes().into());
    res
}

#[allow(dead_code)]
fn express_html_document(title: &str, body: &str) -> String {
    format!("<!DOCTYPE html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n<title>{title}</title>\n</head>\n<body>\n<pre>{body}</pre>\n</body>\n</html>\n")
}

${ESCAPE_HTML}

/// A request header as Node.js gives it: repeated values joined with ", ", the first
/// date only; an empty value counts as absent.
#[allow(dead_code)]
fn express_request_header(headers: &axum::http::HeaderMap, name: &str) -> Option<String> {
    let mut values = headers.get_all(name).iter().filter_map(|value| value.to_str().ok());
    let first = values.next()?.to_owned();
    let value = if name.ends_with("-since") { first } else { values.fold(first, |all, value| all + ", " + value) };
    Some(value).filter(|value| !value.is_empty())
}

/// The entity tags of If-Match and If-None-Match.
#[allow(dead_code)]
fn express_tokens(list: &str) -> impl Iterator<Item = &str> {
    list.split(',').map(|tag| tag.trim_matches(' '))
}

/// The weak comparison of the fresh package: "x" matches W/"x".
#[allow(dead_code)]
fn express_same_tag(tag: &str, etag: &str) -> bool {
    tag == etag || tag.strip_prefix("W/") == Some(etag) || etag.strip_prefix("W/") == Some(tag)
}

/// If-Match or If-Unmodified-Since that the file does not meet: 412.
#[allow(dead_code)]
fn express_precondition_failed(if_match: Option<&str>, unmodified_since: Option<&str>, etag: Option<&str>, last_modified: Option<i64>) -> bool {
    if let Some(if_match) = if_match {
        return match etag {
            None => true,
            Some(etag) => if_match != "*" && !express_tokens(if_match).any(|tag| express_same_tag(tag, etag)),
        };
    }
    match unmodified_since.and_then(express_parse_http_date) {
        Some(since) => last_modified.is_none_or(|last| last > since),
        None => false,
    }
}

/// The fresh package: whether the client's copy is current (304).
#[allow(dead_code)]
fn express_fresh(modified_since: Option<&str>, none_match: Option<&str>, cache_control: Option<&str>, etag: Option<&str>, last_modified: Option<i64>) -> bool {
    if modified_since.is_none() && none_match.is_none() {
        return false;
    }
    if cache_control.is_some_and(|value| value.split(',').any(|directive| directive.trim() == "no-cache")) {
        return false;
    }
    if let Some(none_match) = none_match.filter(|value| *value != "*") {
        let Some(etag) = etag else {
            return false;
        };
        if !express_tokens(none_match).any(|tag| express_same_tag(tag, etag)) {
            return false;
        }
    }
    if let Some(since) = modified_since {
        if !matches!((last_modified, express_parse_http_date(since)), (Some(last), Some(since)) if last <= since) {
            return false;
        }
    }
    true
}

/// If-Range: a range applies to the file the client has (by ETag or by date).
#[allow(dead_code)]
fn express_range_fresh(if_range: Option<&str>, etag: Option<&str>, last_modified: Option<i64>) -> bool {
    match if_range {
        None => true,
        Some(if_range) if if_range.contains('"') => etag.is_some_and(|etag| if_range.contains(etag)),
        Some(if_range) => matches!((last_modified, express_parse_http_date(if_range)), (Some(last), Some(date)) if last <= date),
    }
}

/// range-parser with combine: the satisfiable ranges, merged; None when there is none.
#[allow(dead_code)]
fn express_parse_range(size: u64, header: &str) -> Option<Vec<(u64, u64)>> {
    let (_, list) = header.split_once('=')?;
    // JavaScript numbers, as range-parser computes with them.
    let size = size as f64;
    let mut ranges: Vec<(f64, f64, usize)> = Vec::new();
    for item in list.split(',') {
        let mut bounds = item.split('-');
        let mut start = express_parse_int(bounds.next().unwrap_or(""));
        let mut end = express_parse_int(bounds.next().unwrap_or(""));
        if start.is_nan() {
            start = size - end;
            end = size - 1.0;
        } else if end.is_nan() {
            end = size - 1.0;
        }
        if end > size - 1.0 {
            end = size - 1.0;
        }
        if start.is_nan() || end.is_nan() || start > end || start < 0.0 {
            continue;
        }
        ranges.push((start, end, ranges.len()));
    }
    if ranges.is_empty() {
        return None;
    }
    ranges.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut merged: Vec<(f64, f64, usize)> = Vec::new();
    for range in ranges {
        match merged.last_mut() {
            Some(current) if range.0 <= current.1 + 1.0 => {
                if range.1 > current.1 {
                    current.1 = range.1;
                    current.2 = current.2.min(range.2);
                }
            }
            _ => merged.push(range),
        }
    }
    merged.sort_by_key(|range| range.2);
    Some(merged.into_iter().map(|(start, end, _)| (start as u64, end as u64)).collect())
}

/// parseInt(text, 10): NaN without digits.
#[allow(dead_code)]
fn express_parse_int(text: &str) -> f64 {
    let text = text.trim_start();
    let (sign, digits) = match text.strip_prefix('-') {
        Some(rest) => (-1.0, rest),
        None => (1.0, text.strip_prefix('+').unwrap_or(text)),
    };
    let end = digits.find(|c: char| !c.is_ascii_digit()).unwrap_or(digits.len());
    if end == 0 {
        return f64::NAN;
    }
    sign * digits[..end].parse::<f64>().unwrap_or(f64::NAN)
}

#[allow(dead_code)]
const EXPRESS_MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/// Date.toUTCString of a time in seconds: "Tue, 22 Dec 2026 10:00:00 GMT".
#[allow(dead_code)]
fn express_http_date(seconds: i64) -> String {
    let days = seconds.div_euclid(86400);
    let time = seconds.rem_euclid(86400);
    let weekday = ["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"][days.rem_euclid(7) as usize];
    // The civil date of a day count (Howard Hinnant's algorithm).
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z.rem_euclid(146097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{weekday}, {day:02} {} {year:04} {:02}:{:02}:{:02} GMT", EXPRESS_MONTHS[(month - 1) as usize], time / 3600, time % 3600 / 60, time % 60)
}

/// Date.parse of an HTTP date, in milliseconds: "Tue, 22 Dec 2026 10:00:00 GMT" or
/// "Tuesday, 22-Dec-26 10:00:00 GMT". None for the other forms.
#[allow(dead_code)]
fn express_parse_http_date(text: &str) -> Option<i64> {
    let rest = text.split_once(',').map_or(text, |(_, rest)| rest);
    let fields: Vec<&str> = rest.split([' ', '-']).filter(|field| !field.is_empty()).collect();
    let [day, month, year, time, zone] = fields.as_slice() else {
        return None;
    };
    if !zone.eq_ignore_ascii_case("GMT") && !zone.eq_ignore_ascii_case("UTC") {
        return None;
    }
    let number = |text: &str| Some(text).filter(|text| !text.is_empty() && text.bytes().all(|b| b.is_ascii_digit())).and_then(|text| text.parse::<i64>().ok());
    let day = number(day)?;
    let month = EXPRESS_MONTHS.iter().position(|name| name.eq_ignore_ascii_case(month))? as i64 + 1;
    // Two digits: 00-49 are 20xx, 50-99 are 19xx.
    let year = match (number(year)?, year.len()) {
        (short, 2) if short < 50 => short + 2000,
        (short, 2) => short + 1900,
        (year, _) => year,
    };
    let mut clock = time.split(':').map(number);
    let (hour, minute, second) = (clock.next()??, clock.next()??, clock.next().unwrap_or(Some(0))?);
    if clock.next().is_some() || !(1..=31).contains(&day) || hour > 23 || minute > 59 || second > 59 {
        return None;
    }
    // The day count of a civil date.
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = if month > 2 { month - 3 } else { month + 9 };
    let doy = (153 * mp + 2) / 5 + day - 1;
    let days = era * 146097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719468;
    Some((days * 86400 + hour * 3600 + minute * 60 + second) * 1000)
}

/// mime.lookup and mime.charsets.lookup of send: the type of the extension, with
/// charset=UTF-8 for text and JSON.
#[allow(dead_code)]
fn express_mime_type(path: &std::path::Path) -> String {
    let name = path.to_string_lossy();
    let extension = name.rsplit(['.', '/', '\\']).next().unwrap_or("").to_ascii_lowercase();
    let mime = EXPRESS_MIME_TYPES
        .binary_search_by(|(known, _)| known.cmp(&extension.as_str()))
        .map_or("application/octet-stream", |i| EXPRESS_MIME_TYPES[i].1);
    if mime.starts_with("text/") || mime.starts_with("application/javascript") || mime.starts_with("application/json") {
        format!("{mime}; charset=UTF-8")
    } else {
        mime.to_owned()
    }
}
`;
