// The runtime of multer (expressMulter.ts): the instance and its middleware, the file of
// req.file, and busboy 1.6's multipart parser, fed with the body as it arrives. The parser
// follows busboy step by step (the search of the boundary, the part headers, the limits and
// the charsets), and the upload follows multer 2.5: the files kept in memory, the text
// fields in req.body as append-field sets them, and the first error, as a MulterError or
// a busboy Error, on stderr with Express's error page.

/** The runtime, when the generated code uses multer. */
export function multerRuntime(rust: string): string {
  if (!/\b(ExpressMulter|ExpressFile)\b/.test(rust)) return "";
  return String.raw`

/// multer({ ... }) with memoryStorage: the limits and the options of an instance. Its
/// middleware upload.single(name), upload.array(name, maxCount) and upload.fields([...])
/// read the multipart/form-data body as multer 2.5 and busboy 1.6 read it.
#[derive(Clone, Copy)]
#[allow(dead_code)]
pub struct ExpressMulter {
    field_name_size: Option<u64>,
    field_size: u64,
    fields: Option<u64>,
    file_size: Option<u64>,
    files: Option<u64>,
    parts: Option<u64>,
    field_nesting_depth: Option<u64>,
    field_array_index_limit: Option<u64>,
    preserve_path: bool,
    param_charset: ExpressCharset,
}

/// The charsets that busboy decodes (it gives undefined for the others).
#[derive(Clone, Copy, PartialEq)]
#[allow(dead_code)]
pub enum ExpressCharset {
    Utf8,
    Latin1,
    Utf16le,
    Base64,
}

#[allow(dead_code)]
impl ExpressMulter {
    pub const fn new() -> Self {
        Self { field_name_size: None, field_size: 1024 * 1024, fields: None, file_size: None, files: None, parts: None,
            field_nesting_depth: None, field_array_index_limit: None, preserve_path: false, param_charset: ExpressCharset::Latin1 }
    }

    /// limits.fieldNameSize: checked only when given, as multer does.
    pub const fn field_name_size(mut self, limit: u64) -> Self {
        self.field_name_size = Some(limit);
        self
    }

    /// limits.fieldSize (1 MB by default).
    pub const fn field_size(mut self, limit: u64) -> Self {
        self.field_size = limit;
        self
    }

    /// limits.fields
    pub const fn max_fields(mut self, limit: u64) -> Self {
        self.fields = Some(limit);
        self
    }

    /// limits.fileSize
    pub const fn file_size(mut self, limit: u64) -> Self {
        self.file_size = Some(limit);
        self
    }

    /// limits.files
    pub const fn max_files(mut self, limit: u64) -> Self {
        self.files = Some(limit);
        self
    }

    /// limits.parts
    pub const fn max_parts(mut self, limit: u64) -> Self {
        self.parts = Some(limit);
        self
    }

    /// limits.fieldNestingDepth: the brackets of a field name, a[b][c] having 2.
    pub const fn field_nesting_depth(mut self, limit: u64) -> Self {
        self.field_nesting_depth = Some(limit);
        self
    }

    /// limits.fieldArrayIndexLimit: the largest index of a field name, 3 in a[3].
    pub const fn field_array_index_limit(mut self, limit: u64) -> Self {
        self.field_array_index_limit = Some(limit);
        self
    }

    /// preservePath: true: the file names keep their folders.
    pub const fn preserve_path(mut self) -> Self {
        self.preserve_path = true;
        self
    }

    /// defParamCharset: the charset of the names in the part headers (latin1 by default).
    pub const fn def_param_charset(mut self, charset: ExpressCharset) -> Self {
        self.param_charset = charset;
        self
    }

    /// upload.single(name): the file of the field, in req.file.
    pub fn single(&self, name: &'static str) -> ExpressSingle {
        ExpressSingle { multer: *self, name }
    }

    /// upload.array(name, maxCount): the files of the field, in req.files.
    pub fn array(&self, name: &'static str, max_count: Option<u64>) -> ExpressArray {
        ExpressArray { multer: *self, name, max_count }
    }

    /// upload.fields([{ name, maxCount }]): the files of each field, in req.files.
    pub fn fields(&self, fields: &'static [(&'static str, Option<u64>)]) -> ExpressFields {
        ExpressFields { multer: *self, fields }
    }
}

/// upload.single(name)
#[allow(dead_code)]
pub struct ExpressSingle {
    multer: ExpressMulter,
    name: &'static str,
}

#[allow(dead_code)]
impl ExpressSingle {
    /// Runs the middleware: req.file, or false after an error (its page is in res).
    pub async fn run(self, multipart: ExpressMultipart, file: &mut Option<ExpressFile>, res: &mut ExpressResponse) -> bool {
        self.upload(multipart, file, None, res).await
    }

    /// The same, the text fields in req.body.
    pub async fn run_with_body(self, multipart: ExpressMultipart, file: &mut Option<ExpressFile>, body: &mut ExpressBody,
        res: &mut ExpressResponse) -> bool {
        self.upload(multipart, file, Some(body), res).await
    }

    async fn upload(self, multipart: ExpressMultipart, file: &mut Option<ExpressFile>, body: Option<&mut ExpressBody>,
        res: &mut ExpressResponse) -> bool {
        match multer_upload(&self.multer, &[(self.name, Some(1))], multipart, body, res).await {
            MulterParsed::Files(mut files) => {
                *file = files.pop();
                true
            }
            MulterParsed::Skipped => true,
            MulterParsed::Failed => false,
        }
    }
}

/// upload.array(name, maxCount)
#[allow(dead_code)]
pub struct ExpressArray {
    multer: ExpressMulter,
    name: &'static str,
    max_count: Option<u64>,
}

#[allow(dead_code)]
impl ExpressArray {
    /// Runs the middleware: req.files, or false after an error (its page is in res).
    pub async fn run(self, multipart: ExpressMultipart, files: &mut Option<Vec<ExpressFile>>, res: &mut ExpressResponse) -> bool {
        self.upload(multipart, files, None, res).await
    }

    /// The same, the text fields in req.body.
    pub async fn run_with_body(self, multipart: ExpressMultipart, files: &mut Option<Vec<ExpressFile>>, body: &mut ExpressBody,
        res: &mut ExpressResponse) -> bool {
        self.upload(multipart, files, Some(body), res).await
    }

    async fn upload(self, multipart: ExpressMultipart, files: &mut Option<Vec<ExpressFile>>, body: Option<&mut ExpressBody>,
        res: &mut ExpressResponse) -> bool {
        match multer_upload(&self.multer, &[(self.name, self.max_count)], multipart, body, res).await {
            MulterParsed::Files(list) => {
                *files = Some(list);
                true
            }
            MulterParsed::Skipped => true,
            MulterParsed::Failed => false,
        }
    }
}

/// upload.fields([{ name, maxCount }])
#[allow(dead_code)]
pub struct ExpressFields {
    multer: ExpressMulter,
    fields: &'static [(&'static str, Option<u64>)],
}

#[allow(dead_code)]
impl ExpressFields {
    /// Runs the middleware: the files of each field, in the order of their first file, or
    /// false after an error (its page is in res).
    pub async fn run<M: FromIterator<(String, Vec<ExpressFile>)>>(self, multipart: ExpressMultipart, files: &mut Option<M>,
        res: &mut ExpressResponse) -> bool {
        self.upload(multipart, files, None, res).await
    }

    /// The same, the text fields in req.body.
    pub async fn run_with_body<M: FromIterator<(String, Vec<ExpressFile>)>>(self, multipart: ExpressMultipart, files: &mut Option<M>,
        body: &mut ExpressBody, res: &mut ExpressResponse) -> bool {
        self.upload(multipart, files, Some(body), res).await
    }

    async fn upload<M: FromIterator<(String, Vec<ExpressFile>)>>(self, multipart: ExpressMultipart, files: &mut Option<M>,
        body: Option<&mut ExpressBody>, res: &mut ExpressResponse) -> bool {
        match multer_upload(&self.multer, self.fields, multipart, body, res).await {
            MulterParsed::Files(list) => {
                let mut groups: Vec<(String, Vec<ExpressFile>)> = Vec::new();
                for file in list {
                    match groups.iter_mut().find(|(name, _)| *name == file.fieldname) {
                        Some((_, group)) => group.push(file),
                        None => groups.push((file.fieldname.clone(), vec![file])),
                    }
                }
                *files = Some(groups.into_iter().collect());
                true
            }
            MulterParsed::Skipped => true,
            MulterParsed::Failed => false,
        }
    }
}

/// A file of memoryStorage: req.file, and the files of req.files.
#[derive(Clone, Debug, PartialEq)]
#[allow(dead_code)]
pub struct ExpressFile {
    pub fieldname: String,
    pub originalname: String,
    pub encoding: String,
    pub mimetype: String,
    pub buffer: Vec<u8>,
    pub size: i32,
}

/// res.json(file): the keys of multer's file, and its Buffer as JSON.stringify gives it.
impl serde::Serialize for ExpressFile {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeMap;
        let mut map = serializer.serialize_map(Some(6))?;
        map.serialize_entry("fieldname", &self.fieldname)?;
        map.serialize_entry("originalname", &self.originalname)?;
        map.serialize_entry("encoding", &self.encoding)?;
        map.serialize_entry("mimetype", &self.mimetype)?;
        map.serialize_entry("buffer", &serde_json::json!({ "type": "Buffer", "data": self.buffer }))?;
        map.serialize_entry("size", &self.size)?;
        map.end()
    }
}

/// The body of a request whose route takes files, read by its multer middleware as it arrives.
#[allow(dead_code)]
pub struct ExpressMultipart {
    content_type: Option<String>,
    has_body: bool,
    body: axum::body::Body,
}

impl<S: Send + Sync> axum::extract::FromRequest<S> for ExpressMultipart {
    type Rejection = std::convert::Infallible;

    async fn from_request(request: axum::extract::Request, _state: &S) -> Result<Self, Self::Rejection> {
        use axum::http::header;
        let (parts, body) = request.into_parts();
        let headers = &parts.headers;
        let has_body = headers.contains_key(header::TRANSFER_ENCODING) || headers.contains_key(header::CONTENT_LENGTH);
        let content_type = headers.get(header::CONTENT_TYPE).map(|value| value.as_bytes().iter().map(|&b| b as char).collect());
        Ok(Self { content_type, has_body, body })
    }
}

enum MulterParsed {
    /// Not a multipart request: multer calls next() and sets nothing.
    Skipped,
    Files(Vec<ExpressFile>),
    /// The error page is in the response.
    Failed,
}

/// multer's middleware: the body read, its files and text fields kept, or its first error.
async fn multer_upload(multer: &ExpressMulter, accepted: &[(&str, Option<u64>)], multipart: ExpressMultipart,
    body: Option<&mut ExpressBody>, res: &mut ExpressResponse) -> MulterParsed {
    let ExpressMultipart { content_type, has_body, body: mut stream } = multipart;
    // type-is: a body of type multipart/*, else next() with nothing set.
    let Some(content_type) = content_type.filter(|value| has_body && multer_is_multipart(value)) else {
        return MulterParsed::Skipped;
    };
    let mut upload = MulterUpload::new(multer, accepted);
    let mut parser = MulterBusboy::new(&content_type, multer).map_err(|message| upload.fail("Error", &message)).ok();
    // The whole body is read, after an error too, as multer drains it before it replies.
    loop {
        let frame = std::future::poll_fn(|cx| axum::body::HttpBody::poll_frame(std::pin::Pin::new(&mut stream), cx)).await;
        match frame {
            None => break,
            Some(Err(_)) => {
                upload.fail("Error", "Request aborted");
                break;
            }
            Some(Ok(frame)) => {
                if let (Ok(data), Some(parser)) = (frame.into_data(), parser.as_mut()) {
                    if upload.error.is_none() {
                        parser.write(&data, &mut upload);
                    }
                }
            }
        }
    }
    if let Some(parser) = parser.as_mut() {
        if upload.error.is_none() {
            parser.end(&mut upload);
        }
    }
    if let Some((kind, message)) = upload.error {
        eprintln!("{kind}: {message}\n    at ExpressMulter (rust_ts/express.rs)");
        multer_failed(res);
        return MulterParsed::Failed;
    }
    if let Some(body) = body {
        *body = ExpressBody(serde_json::Value::Object(upload.body));
    }
    MulterParsed::Files(upload.files)
}

/// finalhandler's page for the error that multer passes on with next(err): the headers set
/// before stay, except those of the content.
fn multer_failed(res: &mut ExpressResponse) {
    res.headers.retain(|(name, _)| !matches!(name.as_str(), "content-encoding" | "content-language" | "content-range" | "content-length"));
    res.body = None;
    res.error = None;
    res.set_header("content-security-policy", "default-src 'none'");
    res.set_header("x-content-type-options", "nosniff");
    res.set_header("content-type", "text/html; charset=utf-8");
    res.status = 500;
    res.body = Some(b"<!DOCTYPE html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n<title>Error</title>\n</head>\n<body>\n<pre>Internal Server Error</pre>\n</body>\n</html>\n".to_vec().into());
}

/// type-is(req, ["multipart"]) with media-typer 0.3: a valid media type multipart/*.
fn multer_is_multipart(content_type: &str) -> bool {
    let tchar = |c: char| c.is_ascii_alphanumeric() || "!#$%&'*+-.^_|~\u{60}".contains(c);
    let name = |text: &str, extra: &str| {
        let mut chars = text.chars();
        chars.next().is_some_and(|c| c.is_ascii_alphanumeric()) && text.len() <= 127
            && chars.all(|c| c.is_ascii_alphanumeric() || "!#$&^_-".contains(c) || extra.contains(c))
    };
    let (media, params) = content_type.split_at(content_type.find(';').unwrap_or(content_type.len()));
    let media = media.trim_matches(' ').to_ascii_lowercase();
    let Some((kind, subtype)) = media.split_once('/') else { return false };
    if !name(kind, "") || !name(subtype, ".+") {
        return false;
    }
    // format(): the subtype without its +suffix, then the suffix.
    let (subtype, suffix) = subtype.rsplit_once('+').unwrap_or((subtype, ""));
    if !name(subtype, ".") || (!suffix.is_empty() && !name(suffix, "")) {
        return false;
    }
    // The parameters: ; name=token or ; name="quoted", each where the last one ends.
    let bytes: Vec<char> = params.chars().collect();
    let mut i = 0;
    let spaces = |i: &mut usize| while *i < bytes.len() && bytes[*i] == ' ' { *i += 1 };
    while i < bytes.len() {
        if bytes[i] != ';' {
            return false;
        }
        i += 1;
        spaces(&mut i);
        let start = i;
        while i < bytes.len() && tchar(bytes[i]) { i += 1 }
        if i == start {
            return false;
        }
        spaces(&mut i);
        if i >= bytes.len() || bytes[i] != '=' {
            return false;
        }
        i += 1;
        spaces(&mut i);
        if i < bytes.len() && bytes[i] == '"' {
            i += 1;
            loop {
                match bytes.get(i) {
                    Some('"') => break,
                    Some('\\') if bytes.get(i + 1).is_some_and(|&c| (' '..='~').contains(&c)) => i += 2,
                    Some(&c) if c == ' ' || c == '!' || ('#'..='[').contains(&c) || (']'..='~').contains(&c) || ('\u{80}'..='\u{ff}').contains(&c) => i += 1,
                    _ => return false,
                }
            }
            i += 1;
        } else {
            let start = i;
            while i < bytes.len() && tchar(bytes[i]) { i += 1 }
            if i == start {
                return false;
            }
        }
        spaces(&mut i);
    }
    kind == "multipart"
}

/// multer's side of the parser: what each part gives, and the first error.
struct MulterUpload<'a> {
    multer: &'a ExpressMulter,
    /// The files that each field can still take: None for no limit (the last of a name wins).
    left: Vec<(&'a str, Option<u64>)>,
    body: serde_json::Map<String, serde_json::Value>,
    files: Vec<ExpressFile>,
    /// The file being received, once accepted.
    file: Option<ExpressFile>,
    error: Option<(&'static str, String)>,
}

impl<'a> MulterUpload<'a> {
    fn new(multer: &'a ExpressMulter, accepted: &[(&'a str, Option<u64>)]) -> Self {
        let mut left: Vec<(&str, Option<u64>)> = Vec::new();
        for &(name, count) in accepted {
            match left.iter_mut().find(|(field, _)| *field == name) {
                Some(field) => field.1 = count,
                None => left.push((name, count)),
            }
        }
        Self { multer, left, body: serde_json::Map::new(), files: Vec::new(), file: None, error: None }
    }

    /// The first error wins, as in multer.
    fn fail(&mut self, kind: &'static str, message: &str) {
        if self.error.is_none() {
            self.error = Some((kind, message.to_owned()));
        }
    }

    fn multer_error(&mut self, message: &str) {
        self.fail("MulterError", message);
    }

    /// busboy's field event.
    fn field(&mut self, name: Option<&str>, value: Option<String>, truncated: bool) {
        let Some(raw) = name else { return self.multer_error("Field name missing") };
        let name = multer_form_name(raw);
        if truncated {
            return self.multer_error("Field value too long");
        }
        let multer = self.multer;
        if multer.field_name_size.is_some_and(|limit| raw.encode_utf16().count() as u64 > limit) {
            return self.multer_error("Field name too long");
        }
        if multer.field_nesting_depth.is_some_and(|limit| name.matches('[').count() as u64 > limit) {
            return self.multer_error("Field name nesting too deep");
        }
        if multer.field_array_index_limit.is_some_and(|limit| multer_index_above(&name, limit as f64)) {
            return self.multer_error("Field name array index too large");
        }
        let value = value.map_or(serde_json::Value::Null, serde_json::Value::String);
        if !multer_append_field(&mut self.body, &name, value) {
            self.multer_error("Field name array index too large");
        }
    }

    /// busboy's file event: the file is kept if its field takes one more.
    fn file_start(&mut self, name: Option<&str>, filename: Option<String>, encoding: &str, mimetype: &str) {
        self.file = None;
        let Some(raw) = name else { return self.multer_error("Field name missing") };
        let fieldname = multer_form_name(raw);
        // A part without a file name is not a file.
        let Some(originalname) = filename.filter(|name| !name.is_empty()).map(|name| multer_form_name(&name)) else { return };
        if self.multer.field_name_size.is_some_and(|limit| raw.encode_utf16().count() as u64 > limit) {
            return self.multer_error("Field name too long");
        }
        match self.left.iter_mut().find(|(field, _)| *field == fieldname) {
            Some((_, Some(0))) | None => return self.multer_error("Unexpected file field"),
            Some((_, Some(count))) => *count -= 1,
            Some((_, None)) => {}
        }
        self.file = Some(ExpressFile { fieldname, originalname, encoding: encoding.to_owned(), mimetype: mimetype.to_owned(),
            buffer: Vec::new(), size: 0 });
    }

    fn file_data(&mut self, data: &[u8]) {
        if let Some(file) = self.file.as_mut() {
            file.buffer.extend_from_slice(data);
        }
    }

    /// busboy's limit event: past limits.fileSize.
    fn file_limit(&mut self) {
        if self.file.is_some() {
            self.multer_error("File too large");
        }
    }

    fn file_end(&mut self) {
        if let Some(mut file) = self.file.take() {
            file.size = file.buffer.len() as i32;
            self.files.push(file);
        }
    }
}

/// decodeFormDataName: the escapes %0A, %0D and %22 of the HTML form names.
fn multer_form_name(name: &str) -> String {
    if !name.contains('%') {
        return name.to_owned();
    }
    let mut out = String::with_capacity(name.len());
    let mut rest = name;
    while let Some(at) = rest.find('%') {
        out.push_str(&rest[..at]);
        let escape = rest.get(at..at + 3).map(str::to_ascii_uppercase);
        match escape.as_deref() {
            Some("%0A") => out.push('\n'),
            Some("%0D") => out.push('\r'),
            Some("%22") => out.push('"'),
            _ => {
                out.push('%');
                rest = &rest[at + 1..];
                continue;
            }
        }
        rest = &rest[at + 3..];
    }
    out.push_str(rest);
    out
}

/// limits.fieldArrayIndexLimit, as multer checks it: a [digits] above the limit, in a name
/// that append-field reads as a path.
fn multer_index_above(name: &str, limit: f64) -> bool {
    if multer_field_path(name).is_none() {
        return false;
    }
    let bytes = name.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let digits = if bytes[i] == b'[' { bytes[i + 1..].iter().take_while(|b| b.is_ascii_digit()).count() } else { 0 };
        if digits > 0 && bytes.get(i + 1 + digits) == Some(&b']') {
            if name[i + 1..i + 1 + digits].parse::<f64>().is_ok_and(|value| value > limit) {
                return true;
            }
            i += digits + 2;
        } else {
            i += 1;
        }
    }
    false
}

/// A key of a path: a name, or the index of a[3], as parseInt gives it.
enum MulterKey {
    Name(String),
    Index(f64),
}

impl MulterKey {
    /// The key of an object: String(3) for an index.
    fn name(&self) -> String {
        match self {
            MulterKey::Name(name) => name.clone(),
            MulterKey::Index(value) if value.is_infinite() => "Infinity".to_owned(),
            MulterKey::Index(value) if *value >= 1e21 => format!("{value:e}").replacen('e', "e+", 1),
            MulterKey::Index(value) => format!("{value}"),
        }
    }
}

struct MulterStep {
    key: MulterKey,
    /// a[]: the value goes into an array.
    append: bool,
    /// The next step is an index.
    next_index: bool,
}

/// append-field's parse-path: a[b][0][] → a, b, 0 (appended). None for a name that is not
/// a path (a[]b, [0], a[b]c): append-field sets it whole.
fn multer_field_path(name: &str) -> Option<Vec<MulterStep>> {
    let first = name.find('[').unwrap_or(name.len());
    if first == 0 {
        return None;
    }
    let step = |key| MulterStep { key, append: false, next_index: false };
    let mut steps = vec![step(MulterKey::Name(name[..first].to_owned()))];
    let mut rest = &name[first..];
    while !rest.is_empty() {
        if rest == "[]" {
            steps.last_mut()?.append = true;
            break;
        }
        let close = rest.find(']').filter(|&close| rest.starts_with('[') && close > 1)?;
        let inner = &rest[1..close];
        let key = if inner.bytes().all(|b| b.is_ascii_digit()) {
            MulterKey::Index(inner.parse().unwrap_or(f64::INFINITY))
        } else {
            MulterKey::Name(inner.to_owned())
        };
        steps.last_mut()?.next_index = matches!(key, MulterKey::Index(_));
        steps.push(step(key));
        rest = &rest[close + 1..];
    }
    Some(steps)
}

/// The longest array that a[n] makes here: the arrays of JavaScript have holes, these hold them.
const MULTER_ARRAY_LIMIT: f64 = 100_000.0;

/// append-field: req.body[name] = value, a[b] in an object, a[0] in an array, a repeated
/// name in an array of its values. Null stands for undefined (a hole of an array). False
/// for an index of an array past MULTER_ARRAY_LIMIT.
fn multer_append_field(store: &mut serde_json::Map<String, serde_json::Value>, name: &str, value: serde_json::Value) -> bool {
    use serde_json::Value;
    let steps = multer_field_path(name)
        .unwrap_or_else(|| vec![MulterStep { key: MulterKey::Name(name.to_owned()), append: false, next_index: false }]);
    let mut root = Value::Object(std::mem::take(store));
    let mut context = &mut root;
    let mut fits = true;
    for (i, step) in steps.iter().enumerate() {
        let Some(slot) = multer_slot(context, &step.key) else {
            fits = false;
            break;
        };
        if i + 1 == steps.len() {
            multer_set_last(slot, step.append, value);
            break;
        }
        // setValue: the container of the next step.
        match slot {
            Value::Null => *slot = if step.next_index { Value::Array(Vec::new()) } else { Value::Object(Default::default()) },
            Value::Array(items) if !step.next_index => {
                let object = items.drain(..).enumerate().filter(|(_, item)| !item.is_null()).map(|(i, item)| (i.to_string(), item)).collect();
                *slot = Value::Object(object);
            }
            Value::String(_) => {
                let scalar = std::mem::take(slot);
                *slot = Value::Object([(String::new(), scalar)].into_iter().collect());
            }
            _ => {}
        }
        context = slot;
    }
    if let Value::Object(map) = root {
        *store = map;
    }
    fits
}

/// context[key], created as undefined (Null); None for an index past MULTER_ARRAY_LIMIT.
fn multer_slot<'v>(context: &'v mut serde_json::Value, key: &MulterKey) -> Option<&'v mut serde_json::Value> {
    use serde_json::Value;
    match (context, key) {
        (Value::Array(items), MulterKey::Index(index)) => {
            if *index > MULTER_ARRAY_LIMIT {
                return None;
            }
            let index = *index as usize;
            if items.len() <= index {
                items.resize(index + 1, Value::Null);
            }
            items.get_mut(index)
        }
        (Value::Object(map), key) => Some(map.entry(key.name()).or_insert(Value::Null)),
        _ => None,
    }
}

/// setLastValue
fn multer_set_last(slot: &mut serde_json::Value, append: bool, value: serde_json::Value) {
    use serde_json::Value;
    match slot {
        Value::Null => *slot = if append { Value::Array(vec![value]) } else { value },
        Value::Array(items) => items.push(value),
        Value::Object(map) => multer_set_last(map.entry(String::new()).or_insert(Value::Null), false, value),
        _ => {
            let previous = std::mem::take(slot);
            *slot = Value::Array(vec![previous, value]);
        }
    }
}

/// busboy's charsets, by name (any case).
fn multer_charset(name: &str) -> Option<ExpressCharset> {
    match name.to_ascii_lowercase().as_str() {
        "utf-8" | "utf8" => Some(ExpressCharset::Utf8),
        "latin1" | "ascii" | "us-ascii" | "iso-8859-1" | "iso8859-1" | "iso88591" | "iso_8859-1" | "windows-1252" | "iso_8859-1:1987"
        | "cp1252" | "x-cp1252" => Some(ExpressCharset::Latin1),
        "utf16le" | "utf-16le" | "ucs2" | "ucs-2" => Some(ExpressCharset::Utf16le),
        "base64" => Some(ExpressCharset::Base64),
        _ => None,
    }
}

/// busboy's decoders, on bytes: base64 encodes them, as Buffer.base64Slice does.
fn multer_decode(bytes: &[u8], charset: ExpressCharset) -> String {
    match charset {
        ExpressCharset::Utf8 => String::from_utf8_lossy(bytes).into_owned(),
        ExpressCharset::Latin1 => bytes.iter().map(|&b| b as char).collect(),
        ExpressCharset::Utf16le => {
            let units: Vec<u16> = bytes.chunks_exact(2).map(|pair| u16::from_le_bytes([pair[0], pair[1]])).collect();
            String::from_utf16_lossy(&units)
        }
        ExpressCharset::Base64 => {
            const DIGITS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
            let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
            for chunk in bytes.chunks(3) {
                let n = chunk.iter().enumerate().fold(0u32, |n, (i, &b)| n | (b as u32) << (16 - 8 * i));
                for i in 0..4 {
                    out.push(if i <= chunk.len() { DIGITS[(n >> (18 - 6 * i) & 63) as usize] as char } else { '=' });
                }
            }
            out
        }
    }
}

fn multer_token(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b"!#$%&'*+-.^_|~\x60".contains(&b)
}

/// QDTEXT: the characters of a quoted value.
fn multer_qdtext(b: u8) -> bool {
    b == b'\t' || b == b' ' || b == b'!' || (0x23..=0x5b).contains(&b) || (0x5d..=0x7e).contains(&b) || b >= 0x80
}

/// The value after a parameter's =: a token, or a quoted string whose escapes go (busboy
/// keeps the backslash of an escape that is not \\ or \").
fn multer_param_value(text: &[u8], i: &mut usize) -> Option<Vec<u8>> {
    if text.get(*i) != Some(&b'"') {
        let start = *i;
        while *i < text.len() && multer_token(text[*i]) {
            *i += 1;
        }
        return (*i > start).then(|| text[start..*i].to_vec());
    }
    *i += 1;
    let mut value = Vec::new();
    let mut escaping = false;
    while *i < text.len() {
        let b = text[*i];
        *i += 1;
        if escaping {
            if b != b'\\' && b != b'"' {
                value.push(b'\\');
            }
            escaping = false;
            if b == b'\\' || b == b'"' {
                value.push(b);
                continue;
            }
        } else if b == b'\\' {
            escaping = true;
            continue;
        } else if b == b'"' {
            return Some(value);
        }
        if !multer_qdtext(b) {
            return None;
        }
        value.push(b);
    }
    None
}

/// The parameters after a type: ; name=value, the first value of a name kept. busboy's
/// parseContentTypeParams, and parseDispositionParams with decode (the values of the
/// disposition, filename*=utf-8''... decoded by its charset).
fn multer_params(text: &[u8], mut i: usize, decode: Option<ExpressCharset>) -> Option<Vec<(String, String)>> {
    let mut params: Vec<(String, String)> = Vec::new();
    let blank = |b: u8| b == b' ' || b == b'\t';
    while i < text.len() {
        while i < text.len() && blank(text[i]) {
            i += 1;
        }
        if i == text.len() {
            break;
        }
        if text[i] != b';' {
            return None;
        }
        i += 1;
        while i < text.len() && blank(text[i]) {
            i += 1;
        }
        // The name can be empty, as in busboy.
        let start = i;
        while i < text.len() && multer_token(text[i]) {
            i += 1;
        }
        if i == text.len() || text[i] != b'=' {
            return None;
        }
        let name: String = text[start..i].iter().map(|&b| b as char).collect();
        i += 1;
        let value = if decode.is_some() && name.ends_with('*') {
            multer_extended_value(text, &mut i)?
        } else {
            let raw = multer_param_value(text, &mut i)?;
            match decode {
                Some(charset) => multer_decode(&raw, charset),
                None => raw.iter().map(|&b| b as char).collect(),
            }
        };
        let name = name.to_ascii_lowercase();
        if !params.iter().any(|(known, _)| *known == name) {
            params.push((name, value));
        }
    }
    Some(params)
}

/// filename*=charset'lang'value (RFC 5987), percent-decoded then decoded by its charset.
fn multer_extended_value(text: &[u8], i: &mut usize) -> Option<String> {
    let charset_char = |b: u8| b.is_ascii_alphanumeric() || b"!#$%&+-^_{}~\x60".contains(&b);
    let start = *i;
    while *i < text.len() && charset_char(text[*i]) {
        *i += 1;
    }
    if *i == text.len() || text[*i] != b'\'' {
        return None;
    }
    let charset: String = text[start..*i].iter().map(|&b| b as char).collect();
    *i += 1;
    while *i < text.len() && text[*i] != b'\'' {
        *i += 1;
    }
    *i += 1;
    if *i >= text.len() {
        return None;
    }
    let value_char = |b: u8| b.is_ascii_alphanumeric() || b"!#$&+-.^_|~\x60".contains(&b);
    let mut bytes = Vec::new();
    let mut high = false;
    while *i < text.len() {
        let b = text[*i];
        if value_char(b) {
            bytes.push(b);
            *i += 1;
        } else if b == b'%' {
            let hex = |b: Option<&u8>| b.and_then(|&b| (b as char).to_digit(16));
            let (Some(upper), Some(lower)) = (hex(text.get(*i + 1)), hex(text.get(*i + 2))) else { return None };
            let byte = (upper * 16 + lower) as u8;
            high |= byte >= 0x80;
            bytes.push(byte);
            *i += 3;
        } else {
            break;
        }
    }
    // Every decoder gives "" for nothing, even that of an unknown charset.
    if bytes.is_empty() {
        return Some(String::new());
    }
    match multer_charset(&charset)? {
        // Without bytes above 0x7f, the UTF-8 value is its Latin-1 text.
        ExpressCharset::Utf8 if !high => Some(bytes.iter().map(|&b| b as char).collect()),
        charset => Some(multer_decode(&bytes, charset)),
    }
}

/// busboy's parseContentType: type/subtype, lowercase, and the parameters as given.
fn multer_content_type(text: &[u8]) -> Option<(String, String, Vec<(String, String)>)> {
    let slash = text.iter().position(|&b| !multer_token(b))?;
    if slash == 0 || text[slash] != b'/' {
        return None;
    }
    let start = slash + 1;
    let end = text[start..].iter().position(|&b| !multer_token(b)).map_or(text.len(), |n| start + n);
    if end == start {
        return None;
    }
    let lower = |bytes: &[u8]| bytes.iter().map(|&b| (b as char).to_ascii_lowercase()).collect::<String>();
    let params = multer_params(text, end, None)?;
    Some((lower(&text[..slash]), lower(&text[start..end]), params))
}

/// busboy's parseDisposition: the type, lowercase, and the decoded parameters.
fn multer_disposition(text: &[u8], charset: ExpressCharset) -> Option<(String, Vec<(String, String)>)> {
    let end = text.iter().position(|&b| !multer_token(b)).unwrap_or(text.len());
    let params = multer_params(text, end, Some(charset))?;
    Some((text[..end].iter().map(|&b| (b as char).to_ascii_lowercase()).collect(), params))
}

/// busboy's basename: the name after the last / or \, "" for . and ..
fn multer_basename(path: &str) -> String {
    let name = path.rsplit(['/', '\\']).next().unwrap_or(path);
    if name == "." || name == ".." { String::new() } else { name.to_owned() }
}

/// busboy's HeaderParser: the headers of a part, up to 16 KB and 2000 pairs.
#[derive(Default)]
struct MulterHeaders {
    headers: Vec<(String, String)>,
    pairs: usize,
    bytes: usize,
    /// 0: name, 1: spaces before the value, 2: value.
    state: u8,
    name: Vec<u8>,
    value: Vec<u8>,
    crlf: u8,
}

enum MulterHeaderStep {
    /// The bytes read, up to the given position (which can pass the end by one, as in busboy).
    More(usize),
    /// The end of the headers, and the position after them.
    Done(usize, Vec<(String, String)>),
    Malformed,
}

impl MulterHeaders {
    fn push(&mut self, chunk: &[u8], mut pos: usize, end: usize) -> MulterHeaderStep {
        const MAX_HEADER_SIZE: usize = 16 * 1024;
        let vchar = |b: u8| b == b'\t' || (0x20..=0x7e).contains(&b) || b >= 0x80;
        let mut start = pos;
        while pos < end {
            if self.state == 0 {
                let mut done = false;
                while pos < end {
                    if self.bytes == MAX_HEADER_SIZE {
                        return MulterHeaderStep::Malformed;
                    }
                    self.bytes += 1;
                    let b = chunk[pos];
                    if !multer_token(b) {
                        if b != b':' {
                            return MulterHeaderStep::Malformed;
                        }
                        self.name.extend_from_slice(&chunk[start..pos]);
                        if self.name.is_empty() {
                            return MulterHeaderStep::Malformed;
                        }
                        pos += 1;
                        done = true;
                        self.state = 1;
                        break;
                    }
                    pos += 1;
                }
                if !done {
                    self.name.extend_from_slice(&chunk[start..pos]);
                    break;
                }
            }
            if self.state == 1 {
                let mut done = false;
                while pos < end {
                    if self.bytes == MAX_HEADER_SIZE {
                        return MulterHeaderStep::Malformed;
                    }
                    self.bytes += 1;
                    let b = chunk[pos];
                    if b != b' ' && b != b'\t' {
                        start = pos;
                        done = true;
                        self.state = 2;
                        break;
                    }
                    pos += 1;
                }
                if !done {
                    break;
                }
            }
            match self.crlf {
                0 => {
                    while pos < end {
                        if self.bytes == MAX_HEADER_SIZE {
                            return MulterHeaderStep::Malformed;
                        }
                        self.bytes += 1;
                        let b = chunk[pos];
                        if !vchar(b) {
                            if b != b'\r' {
                                return MulterHeaderStep::Malformed;
                            }
                            self.crlf += 1;
                            break;
                        }
                        pos += 1;
                    }
                    self.value.extend_from_slice(&chunk[start..pos]);
                    pos += 1;
                }
                1 => {
                    if self.bytes == MAX_HEADER_SIZE {
                        return MulterHeaderStep::Malformed;
                    }
                    self.bytes += 1;
                    if chunk[pos] != b'\n' {
                        return MulterHeaderStep::Malformed;
                    }
                    pos += 1;
                    self.crlf += 1;
                }
                2 => {
                    if self.bytes == MAX_HEADER_SIZE {
                        return MulterHeaderStep::Malformed;
                    }
                    self.bytes += 1;
                    let b = chunk[pos];
                    if b == b' ' || b == b'\t' {
                        // A folded value goes on.
                        start = pos;
                        self.crlf = 0;
                    } else {
                        self.pairs += 1;
                        if self.pairs < 2000 {
                            let name = self.name.iter().map(|&b| (b as char).to_ascii_lowercase()).collect();
                            self.headers.push((name, self.value.iter().map(|&b| b as char).collect()));
                        }
                        if b == b'\r' {
                            self.crlf += 1;
                            pos += 1;
                        } else {
                            start = pos;
                            self.crlf = 0;
                            self.state = 0;
                            self.name.clear();
                            self.value.clear();
                        }
                    }
                }
                _ => {
                    if self.bytes == MAX_HEADER_SIZE {
                        return MulterHeaderStep::Malformed;
                    }
                    self.bytes += 1;
                    let b = chunk[pos];
                    pos += 1;
                    if b != b'\n' {
                        return MulterHeaderStep::Malformed;
                    }
                    let headers = std::mem::take(&mut self.headers);
                    *self = Self::default();
                    return MulterHeaderStep::Done(pos, headers);
                }
            }
        }
        MulterHeaderStep::More(pos)
    }
}

/// busboy 1.6's multipart parser: the body cut at each \r\n--boundary, the headers and the
/// data of each part, and its limits, given to multer's MulterUpload as busboy's events.
struct MulterBusboy {
    delimiter: Vec<u8>,
    /// Boyer-Moore-Horspool shifts, as streamsearch.
    shifts: [usize; 256],
    /// The bytes that may begin a delimiter.
    pending: Vec<u8>,
    param_charset: ExpressCharset,
    preserve_path: bool,
    field_size_limit: u64,
    file_size_limit: u64,
    files_limit: u64,
    fields_limit: u64,
    parts_limit: i64,
    parts: i64,
    fields: u64,
    files: u64,
    skip_part: bool,
    complete: bool,
    /// The headers being read (busboy's _hparser).
    headers: Option<MulterHeaders>,
    after_boundary: u8,
    in_file: bool,
    file_size: u64,
    field: Option<Vec<u8>>,
    field_size: u64,
    part_charset: String,
    part_name: Option<String>,
    part_truncated: bool,
    hit_files_limit: bool,
    hit_fields_limit: bool,
}

impl MulterBusboy {
    /// Busboy({ headers }): the boundary of the content type, or busboy's error.
    fn new(content_type: &str, multer: &ExpressMulter) -> Result<Self, String> {
        let bytes: Vec<u8> = content_type.chars().map(|c| c as u32 as u8).collect();
        let Some((kind, subtype, params)) = (!bytes.is_empty()).then(|| multer_content_type(&bytes)).flatten() else {
            return Err("Malformed content type".to_owned());
        };
        if kind != "multipart" || subtype != "form-data" {
            return Err(format!("Unsupported content type: {content_type}"));
        }
        let Some((_, boundary)) = params.into_iter().find(|(name, _)| name == "boundary") else {
            return Err("Multipart: Boundary not found".to_owned());
        };
        let delimiter: Vec<u8> = [b"\r\n--".as_slice(), &boundary.chars().map(|c| c as u32 as u8).collect::<Vec<u8>>()].concat();
        let mut shifts = [delimiter.len(); 256];
        for (i, &b) in delimiter[..delimiter.len() - 1].iter().enumerate() {
            shifts[b as usize] = delimiter.len() - 1 - i;
        }
        // multer gives busboy one more than its limits: busboy reports reaching them.
        let plus_one = |limit: Option<u64>| limit.map_or(u64::MAX, |n| n.saturating_add(1));
        Ok(Self {
            delimiter,
            shifts,
            // busboy writes \r\n first, for a body without preamble.
            pending: b"\r\n".to_vec(),
            param_charset: multer.param_charset,
            preserve_path: multer.preserve_path,
            field_size_limit: multer.field_size.saturating_add(1),
            file_size_limit: plus_one(multer.file_size),
            files_limit: multer.files.unwrap_or(u64::MAX),
            fields_limit: multer.fields.unwrap_or(u64::MAX),
            parts_limit: multer.parts.map_or(i64::MAX, |n| n.saturating_add(1).min(i64::MAX as u64) as i64),
            parts: -1,
            fields: 0,
            files: 0,
            skip_part: false,
            complete: false,
            headers: None,
            after_boundary: 0,
            in_file: false,
            file_size: 0,
            field: None,
            field_size: 0,
            part_charset: String::new(),
            part_name: None,
            part_truncated: false,
            hit_files_limit: false,
            hit_fields_limit: false,
        })
    }

    /// The next delimiter at or after from.
    fn find(&self, data: &[u8], from: usize) -> Option<usize> {
        let n = self.delimiter.len();
        let mut at = from;
        while at + n <= data.len() {
            let last = data[at + n - 1];
            if last == self.delimiter[n - 1] && data[at..at + n - 1] == self.delimiter[..n - 1] {
                return Some(at);
            }
            at += self.shifts[last as usize];
        }
        None
    }

    fn write(&mut self, chunk: &[u8], upload: &mut MulterUpload) {
        let mut data = std::mem::take(&mut self.pending);
        data.extend_from_slice(chunk);
        self.search(&mut data, upload);
        self.pending = data;
    }

    fn search(&mut self, data: &mut Vec<u8>, upload: &mut MulterUpload) {
        let mut from = 0;
        loop {
            if self.complete || upload.error.is_some() {
                data.clear();
                return;
            }
            match self.find(data, from) {
                Some(at) => {
                    self.part(true, &data[from..at], upload);
                    from = at + self.delimiter.len();
                }
                None => {
                    let keep = (data.len() - from).min(self.delimiter.len() - 1);
                    let end = data.len() - keep;
                    if end > from {
                        self.part(false, &data[from..end], upload);
                    }
                    data.drain(..end);
                    return;
                }
            }
        }
    }

    /// The end of the body: what remains, then "Unexpected end of form" without the last boundary.
    fn end(&mut self, upload: &mut MulterUpload) {
        if !self.complete {
            let rest = std::mem::take(&mut self.pending);
            if !rest.is_empty() {
                self.part(false, &rest, upload);
            }
        }
        if !self.complete {
            upload.fail("Error", "Unexpected end of form");
        }
    }

    /// busboy's streamsearch callback: data before a delimiter (matched), or data alone.
    fn part(&mut self, matched: bool, data: &[u8], upload: &mut MulterUpload) {
        let mut start = 0;
        let end = data.len();
        while !data.is_empty() {
            if let Some(headers) = self.headers.as_mut() {
                match headers.push(data, start, end) {
                    MulterHeaderStep::Malformed => {
                        self.headers = None;
                        upload.fail("Error", "Malformed part header");
                        break;
                    }
                    MulterHeaderStep::More(pos) => start = pos,
                    MulterHeaderStep::Done(pos, list) => {
                        start = pos;
                        self.headers = None;
                        self.begin(&list, upload);
                    }
                }
            }
            if start == end {
                break;
            }
            if self.after_boundary == 1 {
                match data.get(start) {
                    Some(b'-') => {
                        self.after_boundary = 2;
                        start += 1;
                    }
                    Some(b'\r') => {
                        self.after_boundary = 3;
                        start += 1;
                    }
                    _ => self.after_boundary = 0,
                }
                if start == end {
                    return;
                }
            }
            if self.after_boundary == 2 {
                self.after_boundary = 0;
                if data.get(start) == Some(&b'-') {
                    // --boundary--: the end of the form; the rest is ignored.
                    self.complete = true;
                    return;
                }
                self.part(false, b"-", upload);
            } else if self.after_boundary == 3 {
                self.after_boundary = 0;
                if data.get(start) == Some(&b'\n') {
                    start += 1;
                    if self.parts >= self.parts_limit {
                        break;
                    }
                    self.headers = Some(MulterHeaders::default());
                    if start == end {
                        break;
                    }
                    continue;
                }
                self.part(false, b"\r", upload);
            }
            if !self.skip_part && start < end {
                if self.in_file {
                    let length = ((end - start) as u64).min(self.file_size_limit - self.file_size) as usize;
                    self.file_size += length as u64;
                    upload.file_data(&data[start..start + length]);
                    if self.file_size == self.file_size_limit {
                        upload.file_limit();
                        self.skip_part = true;
                    }
                } else if let Some(field) = self.field.as_mut() {
                    let length = ((end - start) as u64).min(self.field_size_limit - self.field_size) as usize;
                    self.field_size += length as u64;
                    field.extend_from_slice(&data[start..start + length]);
                    if self.field_size == self.field_size_limit {
                        self.skip_part = true;
                        self.part_truncated = true;
                    }
                }
            }
            break;
        }
        if matched {
            self.after_boundary = 1;
            if self.in_file {
                self.in_file = false;
                upload.file_end();
            } else if let Some(field) = self.field.take() {
                let value = if field.is_empty() {
                    Some(String::new())
                } else {
                    multer_charset(&self.part_charset).map(|charset| multer_decode(&field, charset))
                };
                self.field_size = 0;
                upload.field(self.part_name.as_deref(), value, self.part_truncated);
            }
            self.parts += 1;
            if self.parts == self.parts_limit {
                upload.multer_error("Too many parts");
            }
        }
    }

    /// The headers of a part: a file, a field, or a part that busboy skips.
    fn begin(&mut self, headers: &[(String, String)], upload: &mut MulterUpload) {
        let header = |name: &str| headers.iter().find(|(n, _)| n == name).map(|(_, value)| value.chars().map(|c| c as u32 as u8).collect::<Vec<u8>>());
        self.skip_part = false;
        self.part_charset = "utf8".to_owned();
        self.part_name = None;
        self.part_truncated = false;
        let mut part_type = "text/plain".to_owned();
        let mut encoding = "7bit".to_owned();
        let disposition = header("content-disposition").and_then(|value| multer_disposition(&value, self.param_charset));
        let Some((kind, params)) = disposition.filter(|(kind, _)| kind == "form-data") else {
            self.skip_part = true;
            return;
        };
        let param = |name: &str| params.iter().find(|(n, _)| n == name).map(|(_, value)| value.clone()).filter(|value| !value.is_empty());
        let _ = kind;
        self.part_name = param("name");
        let mut filename = param("filename*").or_else(|| param("filename"));
        if !self.preserve_path {
            filename = filename.map(|name| multer_basename(&name));
        }
        if let Some((kind, subtype, params)) = header("content-type").and_then(|value| multer_content_type(&value)) {
            part_type = format!("{kind}/{subtype}");
            if let Some((_, charset)) = params.iter().find(|(name, _)| name == "charset") {
                self.part_charset = charset.to_lowercase();
            }
        }
        if let Some(value) = header("content-transfer-encoding") {
            encoding = value.iter().map(|&b| b as char).collect::<String>().to_lowercase();
        }
        if part_type == "application/octet-stream" || filename.is_some() {
            if self.files == self.files_limit {
                if !self.hit_files_limit {
                    self.hit_files_limit = true;
                    upload.multer_error("Too many files");
                }
                self.skip_part = true;
                return;
            }
            self.files += 1;
            self.file_size = 0;
            self.in_file = true;
            upload.file_start(self.part_name.as_deref(), filename, &encoding, &part_type);
        } else {
            if self.fields == self.fields_limit {
                if !self.hit_fields_limit {
                    self.hit_fields_limit = true;
                    upload.multer_error("Too many fields");
                }
                self.skip_part = true;
                return;
            }
            self.fields += 1;
            self.field = Some(Vec::new());
            self.field_size = 0;
        }
    }
}`;
}
