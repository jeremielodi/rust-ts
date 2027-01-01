// The Rust code that reads an .xlsx file into the model of excelRuntime.ts: the end of rust_ts/excel.rs, for a
// program that reads a workbook or the style of a cell. The rules are those of exceljs: the same values, the
// same styles, and the same message for a file that is not a workbook.

/** From the XML of a style to the option objects of exceljs: the inverse of font_xml, fill_xml... */
export const STYLE_READER = String.raw`
/// The places of an XML document, one after the other.
struct Xml<'a> {
    text: &'a str,
    at: usize,
}

enum Part<'a> {
    /// The name without its prefix, the attributes, and whether the element is closed at once.
    Open(&'a str, &'a str, bool),
    Close(&'a str),
    Text(std::borrow::Cow<'a, str>),
}

impl<'a> Xml<'a> {
    fn next(&mut self) -> Option<Part<'a>> {
        loop {
            let rest = &self.text[self.at..];
            if rest.is_empty() {
                return None;
            }
            if !rest.starts_with('<') {
                let end = rest.find('<').unwrap_or(rest.len());
                self.at += end;
                return Some(Part::Text(plain(&rest[..end])));
            }
            if let Some(text) = rest.strip_prefix("<![CDATA[") {
                let end = text.find("]]>")?;
                self.at += end + 12;
                return Some(Part::Text(std::borrow::Cow::Borrowed(&text[..end])));
            }
            if rest.starts_with("<!--") {
                self.at += rest.find("-->")? + 3;
                continue;
            }
            // A ">" in the value of an attribute does not end the element.
            let mut quote = None;
            let end = rest.bytes().position(|b| match quote {
                Some(q) => { if b == q { quote = None; } false }
                None => { if b == b'"' || b == b'\'' { quote = Some(b); } b == b'>' }
            })?;
            self.at += end + 1;
            let inside = &rest[1..end];
            if inside.starts_with(['?', '!']) {
                continue;
            }
            let local = |name: &'a str| name.rsplit_once(':').map_or(name, |(_, name)| name);
            if let Some(name) = inside.strip_prefix('/') {
                return Some(Part::Close(local(name.trim_end())));
            }
            let (inside, closed) = inside.strip_suffix('/').map_or((inside, false), |inside| (inside, true));
            let (name, attributes) = inside.split_once(|c: char| c.is_ascii_whitespace()).unwrap_or((inside, ""));
            return Some(Part::Open(local(name), attributes, closed));
        }
    }

    /// The element that was just opened, with all that it holds.
    fn node(&mut self, name: &'a str, attributes: &'a str, closed: bool) -> Node<'a> {
        let mut node = Node { name, attributes, children: Vec::new(), text: String::new() };
        while !closed {
            match self.next() {
                Some(Part::Open(name, attributes, closed)) => {
                    let child = self.node(name, attributes, closed);
                    node.children.push(child);
                }
                Some(Part::Text(text)) => node.text.push_str(&text),
                Some(Part::Close(_)) | None => break,
            }
        }
        node
    }
}

/// A text with its characters in place of their names.
fn plain(text: &str) -> std::borrow::Cow<'_, str> {
    if !text.contains(['&', '\r']) {
        return std::borrow::Cow::Borrowed(text);
    }
    let text = text.replace("\r\n", "\n").replace('\r', "\n");
    let mut out = String::with_capacity(text.len());
    let mut rest = text.as_str();
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        rest = &rest[at..];
        let Some(end) = rest.find(';') else { break };
        let found = match &rest[1..end] {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            code => code.strip_prefix('#').and_then(|n| n.strip_prefix(['x', 'X']).map_or_else(|| n.parse().ok(), |n| u32::from_str_radix(n, 16).ok())).and_then(char::from_u32),
        };
        match found {
            Some(c) => out.push(c),
            None => out.push_str(&rest[..=end]),
        }
        rest = &rest[end + 1..];
    }
    out.push_str(rest);
    std::borrow::Cow::Owned(out)
}

/// The attributes of an element: a="1" r:id="rId1"
fn attributes(mut text: &str) -> impl Iterator<Item = (&str, &str)> {
    std::iter::from_fn(move || {
        let (name, rest) = text.split_once('=')?;
        let rest = rest.trim_start();
        let quote = rest.chars().next().filter(|c| *c == '"' || *c == '\'')?;
        let (value, next) = rest[1..].split_once(quote)?;
        text = next;
        Some((name.trim(), value))
    })
}

struct Node<'a> {
    name: &'a str,
    attributes: &'a str,
    children: Vec<Node<'a>>,
    text: String,
}

impl<'a> Node<'a> {
    fn of(text: &'a str) -> Node<'a> {
        let mut xml = Xml { text, at: 0 };
        while let Some(part) = xml.next() {
            if let Part::Open(name, attributes, closed) = part {
                return xml.node(name, attributes, closed);
            }
        }
        Node { name: "", attributes: "", children: Vec::new(), text: String::new() }
    }

    fn get(&self, name: &str) -> Option<std::borrow::Cow<'a, str>> {
        attributes(self.attributes).find(|(n, _)| *n == name).map(|(_, value)| plain(value))
    }

    fn number(&self, name: &str) -> Option<f64> {
        self.get(name)?.trim().parse().ok()
    }

    fn flag(&self, name: &str) -> bool {
        self.get(name).map_or(false, |v| v == "1" || v == "true")
    }

    fn child(&self, name: &str) -> Option<&Node<'a>> {
        self.children.iter().find(|c| c.name == name)
    }

    fn all<'b>(&'b self, name: &'b str) -> impl Iterator<Item = &'b Node<'a>> {
        self.children.iter().filter(move |c| c.name == name)
    }
}

/// A number as the program writes it: 11, not 11.0.
fn count(n: f64) -> Value {
    if n.fract() == 0.0 && n.abs() < 9e15 { Value::from(n as i64) } else { Value::from(n) }
}

type Fields = serde_json::Map<String, Value>;

fn put(fields: &mut Fields, name: &str, value: Option<Value>) {
    if let Some(value) = value {
        fields.insert(name.to_string(), value);
    }
}

fn color_json(node: Option<&Node>) -> Option<Value> {
    let node = node?;
    let mut color = Fields::new();
    if let Some(rgb) = node.get("rgb") {
        put(&mut color, "argb", Some(Value::from(rgb.into_owned())));
    } else if let Some(theme) = node.number("theme") {
        put(&mut color, "theme", Some(count(theme)));
        put(&mut color, "tint", node.number("tint").map(count));
    } else {
        put(&mut color, "indexed", Some(count(node.number("indexed")?)));
    }
    Some(Value::Object(color))
}

fn font_json(node: &Node) -> Value {
    let mut font = Fields::new();
    for part in &node.children {
        let value = part.get("val").map(std::borrow::Cow::into_owned);
        let (key, value) = match part.name {
            "b" | "i" | "strike" | "outline" => {
                if matches!(value.as_deref(), Some("0" | "false")) {
                    continue;
                }
                (match part.name { "b" => "bold", "i" => "italic", name => name }, Some(Value::Bool(true)))
            }
            "u" => ("underline", Some(value.map_or(Value::Bool(true), Value::from))),
            "sz" => ("size", part.number("val").map(count)),
            "family" | "charset" => (part.name, part.number("val").map(count)),
            "vertAlign" | "scheme" => (part.name, value.map(Value::from)),
            "name" | "rFont" => ("name", value.map(Value::from)),
            "color" => ("color", color_json(Some(part))),
            _ => continue,
        };
        put(&mut font, key, value);
    }
    Value::Object(font)
}

fn fill_json(node: &Node) -> Option<Value> {
    let mut fill = Fields::new();
    if let Some(pattern) = node.child("patternFill") {
        put(&mut fill, "type", Some(Value::from("pattern")));
        put(&mut fill, "pattern", pattern.get("patternType").map(|p| Value::from(p.into_owned())));
        put(&mut fill, "fgColor", color_json(pattern.child("fgColor")));
        put(&mut fill, "bgColor", color_json(pattern.child("bgColor")));
    } else {
        let gradient = node.child("gradientFill")?;
        put(&mut fill, "type", Some(Value::from("gradient")));
        if gradient.get("type").as_deref() == Some("path") {
            put(&mut fill, "gradient", Some(Value::from("path")));
            let mut center = Fields::new();
            for (side, other) in [("left", ""), ("top", ""), ("right", "left"), ("bottom", "top")] {
                if other.is_empty() || gradient.get(side) != gradient.get(other) {
                    put(&mut center, side, Some(count(gradient.number(side).unwrap_or(0.0))));
                }
            }
            put(&mut fill, "center", Some(Value::Object(center)));
        } else {
            put(&mut fill, "gradient", Some(Value::from("angle")));
            put(&mut fill, "degree", Some(count(gradient.number("degree").unwrap_or(0.0))));
        }
        let stops = gradient.all("stop").map(|stop| {
            let mut fields = Fields::new();
            put(&mut fields, "position", stop.number("position").map(count));
            put(&mut fields, "color", color_json(stop.child("color")));
            Value::Object(fields)
        });
        put(&mut fill, "stops", Some(stops.collect()));
    }
    Some(Value::Object(fill))
}

fn border_json(node: &Node) -> Value {
    let mut border = Fields::new();
    for side in &node.children {
        let mut edge = Fields::new();
        put(&mut edge, "style", side.get("style").map(|s| Value::from(s.into_owned())));
        put(&mut edge, "color", color_json(side.child("color")));
        if edge.is_empty() {
            continue;
        }
        if side.name == "diagonal" {
            put(&mut edge, "up", Some(Value::Bool(node.flag("diagonalUp"))));
            put(&mut edge, "down", Some(Value::Bool(node.flag("diagonalDown"))));
        }
        put(&mut border, side.name, Some(Value::Object(edge)));
    }
    Value::Object(border)
}

fn alignment_json(node: &Node) -> Option<Value> {
    let mut alignment = Fields::new();
    for key in ["horizontal", "vertical"] {
        put(&mut alignment, key, node.get(key).map(|v| Value::from(if key == "vertical" && v == "center" { "middle" } else { &v })));
    }
    for key in ["wrapText", "shrinkToFit"] {
        put(&mut alignment, key, node.get(key).map(|_| Value::Bool(node.flag(key))));
    }
    put(&mut alignment, "indent", node.number("indent").map(count));
    put(&mut alignment, "textRotation", node.number("textRotation").and_then(|n| match n {
        n if n == 255.0 => Some(Value::from("vertical")),
        n if n <= 90.0 => Some(count(n)),
        n if n <= 180.0 => Some(count(90.0 - n)),
        _ => None,
    }));
    put(&mut alignment, "readingOrder", node.get("readingOrder").map(|v| Value::from(if v == "2" { "rtl" } else { "ltr" })));
    (!alignment.is_empty()).then_some(Value::Object(alignment))
}

fn protection_json(node: &Node) -> Option<Value> {
    let (locked, hidden) = (node.get("locked").as_deref() != Some("0"), node.flag("hidden"));
    (!locked || hidden).then(|| serde_json::json!({ "locked": locked, "hidden": hidden }))
}

/// { ...options, name: value }
pub fn rust_ts_options<const N: usize>(parts: [Value; N]) -> Value {
    Value::Object(parts.into_iter().flat_map(object).collect())
}

impl Book {
    /// The option object of one part of a style: null when it has none.
    fn part_json(&self, part: usize, number: u32) -> Value {
        let Some(text) = (number as usize).checked_sub(1).and_then(|at| self.texts[part].list.get(at)) else { return Value::Null };
        if part == NUMBER_FORMAT {
            return Value::from(text.as_str());
        }
        let node = Node::of(text);
        match part {
            FONT => font_json(&node),
            ALIGNMENT => alignment_json(&node).unwrap_or(Value::Null),
            BORDER => border_json(&node),
            FILL => fill_json(&node).unwrap_or(Value::Null),
            _ => protection_json(&node).unwrap_or(Value::Null),
        }
    }
}

macro_rules! style_read {
    ($($name:ident)*) => {$(
        #[allow(dead_code)]
        impl $name {
            fn part_json(&self, part: usize) -> Value {
                let number = self.parts().parts[part];
                self.sheet.book.open().part_json(part, number)
            }

            pub fn num_fmt(&self) -> Option<String> {
                // exceljs reads a backslash and a space as a space; the file keeps its text.
                let text = self.part_json(NUMBER_FORMAT);
                let mut code = String::new();
                let mut characters = text.as_str()?.chars();
                while let Some(c) = characters.next() {
                    code.push(if c == '\\' { characters.next().unwrap_or(c) } else { c });
                }
                Some(code)
            }

            pub fn font(&self) -> Value {
                self.part_json(FONT)
            }

            pub fn alignment(&self) -> Value {
                self.part_json(ALIGNMENT)
            }

            pub fn border(&self) -> Value {
                self.part_json(BORDER)
            }

            pub fn fill(&self) -> Value {
                self.part_json(FILL)
            }

            pub fn protection(&self) -> Value {
                self.part_json(PROTECTION)
            }

            /// The parts that the style has.
            pub fn style(&self) -> Value {
                let mut style = Fields::new();
                for (part, name) in PARTS.iter().enumerate() {
                    put(&mut style, name, Some(self.part_json(part)).filter(|v| !v.is_null()));
                }
                Value::Object(style)
            }
        }
    )*};
}
style_read!(RustTsRow RustTsColumn RustTsCell);

#[allow(dead_code)]
impl RustTsRow {
    fn parts(&self) -> Style {
        self.with(|r| r.style)
    }
}

#[allow(dead_code)]
impl RustTsColumn {
    fn parts(&self) -> Style {
        self.with(|c| c.style)
    }
}

#[allow(dead_code)]
impl RustTsCell {
    fn parts(&self) -> Style {
        self.sheet.with(|s| s.cell(self.row, self.column).style)
    }
}
`;

/** book.xlsx.readFile(path) and book.xlsx.load(buffer). */
export const FILE_READER = String.raw`
/// The documents of the file, by their names.
struct Files {
    zip: ::zip::ZipArchive<std::io::Cursor<Vec<u8>>>,
}

impl Files {
    fn bytes(&mut self, name: &str) -> Option<Vec<u8>> {
        use std::io::Read as _;
        let found = self.zip.file_names().find(|n| n.trim_start_matches('/') == name)?.to_string();
        let mut bytes = Vec::new();
        self.zip.by_name(&found).ok()?.read_to_end(&mut bytes).ok()?;
        Some(bytes)
    }

    fn text(&mut self, name: &str) -> Option<String> {
        self.bytes(name).map(|bytes| String::from_utf8_lossy(&bytes).trim_start_matches('\u{feff}').to_string())
    }

    /// The documents that a document names: their number, kind and place.
    fn relations(&mut self, name: &str) -> HashMap<String, (String, String)> {
        let (folder, file) = name.rsplit_once('/').unwrap_or(("", name));
        let text = self.text(&format!("{folder}/_rels/{file}.rels")).unwrap_or_default();
        let get = |node: &Node, name: &str| node.get(name).map_or(String::new(), |v| v.into_owned());
        Node::of(&text).all("Relationship").map(|r| {
            let (kind, target) = (get(r, "Type"), get(r, "Target"));
            let outside = get(r, "TargetMode") == "External";
            let kind = kind.rsplit('/').next().unwrap_or("").to_string();
            (get(r, "Id"), (kind, if outside { target } else { inside(folder, &target) }))
        }).collect()
    }
}

/// "../media/image1.png", seen from "xl/drawings" → "xl/media/image1.png"
fn inside(folder: &str, target: &str) -> String {
    let target = target.trim_start();
    if let Some(whole) = target.strip_prefix('/') {
        return whole.to_string();
    }
    let mut parts: Vec<&str> = folder.split('/').collect();
    for part in target.split('/') {
        match part {
            ".." => { parts.pop(); }
            "." | "" => {}
            part => parts.push(part),
        }
    }
    parts.join("/")
}

/// "_x000D_" is a character that XML cannot hold.
fn decoded(text: String) -> String {
    if !text.contains("_x") {
        return text;
    }
    let mut out = String::with_capacity(text.len());
    let mut rest = text.as_str();
    while let Some(at) = rest.find("_x") {
        let code = rest.get(at + 2..at + 6).filter(|c| c.bytes().all(|b| b.is_ascii_digit() || (b'A'..=b'F').contains(&b)) && rest.as_bytes().get(at + 6) == Some(&b'_'));
        let found = code.and_then(|c| u32::from_str_radix(c, 16).ok()).and_then(char::from_u32);
        let end = at + if found.is_some() { 7 } else { 2 };
        out.push_str(&rest[..if found.is_some() { at } else { end }]);
        out.extend(found);
        rest = &rest[end..];
    }
    out.push_str(rest);
    out
}

/// A shared or written text: <t>, or the parts <r> of a rich one.
fn string_value(node: &Node) -> RustTsCellValue {
    let text = |n: &Node| n.child("t").map_or(String::new(), |t| decoded(t.text.clone()));
    if node.child("r").is_none() {
        return RustTsCellValue::Text(text(node));
    }
    RustTsCellValue::Rich(node.all("r").map(|r| (text(r), r.child("rPr").map_or(String::new(), |f| font_xml(&font_json(f), "rPr", "rFont")))).collect())
}

/// Does this format show a date?
fn date_format(format: &str) -> bool {
    let mut plain = String::new();
    let mut end = None;
    let mut kept = 0;
    // The colors and the units in brackets, then the texts in quotes, are not parts of a date.
    for c in format.chars() {
        match end {
            None if c == '[' && format[kept..].contains(']') || c == '"' && format[kept + 1..].contains('"') => end = Some(if c == '[' { ']' } else { '"' }),
            None => plain.push(c),
            Some(e) if c == e => end = None,
            Some(_) => {}
        }
        kept += c.len_utf8();
    }
    plain.contains(['y', 'm', 'd', 'h', 'M', 's', 'b'])
}

/// The days of a date of the file: a whole number of milliseconds, as a Date of JavaScript.
fn file_day(days: f64, moved: f64) -> f64 {
    25_569.0 + ((days - 25_569.0 + moved) * 86_400_000.0 + 0.5).floor() / 86_400_000.0
}

/// The styles of the file, by their number, and the changes of the conditional formats.
#[derive(Default)]
struct FileStyles {
    list: Vec<(Style, bool)>,
    changes: Vec<Value>,
    /// The number formats of the file, by their number.
    formats: HashMap<u32, String>,
}

impl FileStyles {
    fn get(&self, number: Option<usize>) -> (Style, bool) {
        // The first style is that of a cell without style.
        number.filter(|n| *n > 0).and_then(|n| self.list.get(n)).copied().unwrap_or_default()
    }
}

fn read_styles(text: &str, book: &mut Book) -> FileStyles {
    let root = Node::of(text);
    let list = |name: &str| root.child(name).map_or(&[][..], |n| &n.children[..]);
    let written: HashMap<u32, String> = list("numFmts").iter().filter_map(|n| Some((n.number("numFmtId")? as u32, n.get("formatCode")?.into_owned()))).collect();
    let fonts: Vec<u32> = list("fonts").iter().map(|n| book.part(FONT, &font_json(n))).collect();
    let fills: Vec<u32> = list("fills").iter().map(|n| match fill_json(n) {
        Some(fill) if text_of(&fill, "pattern") != "none" => book.part(FILL, &fill),
        _ => 0,
    }).collect();
    let borders: Vec<u32> = list("borders").iter().map(|n| match border_json(n) {
        Value::Object(fields) if fields.is_empty() => 0,
        border => book.part(BORDER, &border),
    }).collect();
    let at = |numbers: &[u32], n: &Node, name: &str| n.number(name).and_then(|at| numbers.get(at as usize)).copied().unwrap_or(0);
    let list_of = |book: &mut Book| list("cellXfs").iter().map(|xf| {
        let id = xf.number("numFmtId").unwrap_or(0.0) as u32;
        let format = written.get(&id).cloned().or_else(|| FORMATS.iter().find(|(n, _)| *n == id && id != 0).map(|(_, f)| f.to_string()));
        let date = format.as_deref().map_or(false, date_format);
        let mut style = Style::default();
        style.parts[NUMBER_FORMAT] = format.map_or(0, |f| book.part(NUMBER_FORMAT, &Value::from(f)));
        style.parts[FONT] = at(&fonts, xf, "fontId");
        style.parts[FILL] = at(&fills, xf, "fillId");
        style.parts[BORDER] = at(&borders, xf, "borderId");
        style.parts[ALIGNMENT] = xf.child("alignment").and_then(alignment_json).map_or(0, |a| book.part(ALIGNMENT, &a));
        style.parts[PROTECTION] = xf.child("protection").and_then(protection_json).map_or(0, |p| book.part(PROTECTION, &p));
        (style, date)
    }).collect();
    let styles = list_of(book);
    let changes = list("dxfs").iter().map(|n| {
        let mut change = Fields::new();
        put(&mut change, "font", n.child("font").map(font_json));
        put(&mut change, "numFmt", n.child("numFmt").and_then(|f| f.get("formatCode")).map(|f| Value::from(f.into_owned())));
        put(&mut change, "fill", n.child("fill").and_then(fill_json));
        put(&mut change, "alignment", n.child("alignment").and_then(alignment_json));
        put(&mut change, "border", n.child("border").map(border_json));
        put(&mut change, "protection", n.child("protection").and_then(protection_json));
        Value::Object(change)
    }).collect();
    FileStyles { list: styles, changes, formats: written }
}

/// A formula for another cell: its relative places move.
fn moved_formula(formula: &str, rows: i64, columns: i64) -> String {
    let bytes = formula.as_bytes();
    let mut out = String::with_capacity(formula.len());
    let mut at = 0;
    while at < bytes.len() {
        // "a text" and 'a sheet' are kept.
        if bytes[at] == b'"' || bytes[at] == b'\'' {
            let end = formula[at + 1..].find(bytes[at] as char).map_or(bytes.len(), |n| at + n + 2);
            out.push_str(&formula[at..end]);
            at = end;
            continue;
        }
        let word = bytes[at..].iter().take_while(|b| b.is_ascii_alphanumeric() || matches!(b, b'$' | b'_' | b'.') || **b >= 128).count();
        if word == 0 {
            let end = at + formula[at..].chars().next().map_or(1, char::len_utf8);
            out.push_str(&formula[at..end]);
            at = end;
            continue;
        }
        let text = &formula[at..at + word];
        at += word;
        // SUM( and Sheet1! are names, not places.
        let place = if matches!(bytes.get(at), Some(b'(' | b'!')) { None } else { moved_place(text, rows, columns) };
        out.push_str(place.as_deref().unwrap_or(text));
    }
    out
}

fn moved_place(text: &str, rows: i64, columns: i64) -> Option<String> {
    let (fixed_column, rest) = text.strip_prefix('$').map_or((false, text), |t| (true, t));
    let split = rest.find(|c: char| !c.is_ascii_alphabetic())?;
    let (column, rest) = rest.split_at(split);
    let (fixed_row, row) = rest.strip_prefix('$').map_or((false, rest), |t| (true, t));
    if column.is_empty() || column.len() > 3 || row.is_empty() || !row.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let column = i64::from(column_of(&column.to_ascii_uppercase()).ok()?) + if fixed_column { 0 } else { columns };
    let row = row.parse::<i64>().ok()? + if fixed_row { 0 } else { rows };
    if column < 1 || row < 1 {
        return Some(String::from("#REF!"));
    }
    Some(format!("{}{}{}{row}", if fixed_column { "$" } else { "" }, letters(column as u32), if fixed_row { "$" } else { "" }))
}

struct FileSheet<'a> {
    strings: &'a [RustTsCellValue],
    styles: &'a FileStyles,
    moved: f64,
    /// The formulas that several cells share: their text and the place of their first cell.
    shared: HashMap<String, (String, u32, u32)>,
}

impl FileSheet<'_> {
    fn rows<'a>(&mut self, xml: &mut Xml<'a>, sheet: &mut Sheet) -> Result<(), RustTsError> {
        let mut number = 0;
        let mut column = 0;
        while let Some(part) = xml.next() {
            match part {
                Part::Close("sheetData") => break,
                Part::Open("row", given, _) => {
                    number += 1;
                    column = 0;
                    let node = Node { name: "row", attributes: given, children: Vec::new(), text: String::new() };
                    if let Some(row) = node.number("r") {
                        number = row_number(row as i64)?;
                    }
                    let row = sheet.row(number);
                    row.style = self.styles.get(node.number("s").map(|s| s as usize)).0;
                    row.hidden = node.flag("hidden");
                    row.height = node.number("ht");
                    row.outline = node.number("outlineLevel").unwrap_or(0.0) as u32;
                }
                Part::Open("c", given, closed) => {
                    column += 1;
                    let (mut style, mut kind) = (None, "");
                    for (name, value) in attributes(given) {
                        match name {
                            "r" => (number, column) = place_of(value)?,
                            "s" => style = value.parse().ok(),
                            "t" => kind = value,
                            _ => {}
                        }
                    }
                    let (style, date) = self.styles.get(style);
                    let value = if closed { None } else { self.cell(xml, kind, date, number, column) };
                    if value.is_none() && style == Style::default() {
                        continue;
                    }
                    let row = sheet.row(number);
                    if row.cells.len() < column as usize {
                        row.cells.resize_with(column as usize, || None);
                    }
                    row.cells[column as usize - 1] = Some(Cell { value, style });
                }
                _ => {}
            }
        }
        Ok(())
    }

    /// The value of a cell, up to its end.
    fn cell(&mut self, xml: &mut Xml, kind: &str, date: bool, row: u32, column: u32) -> Option<RustTsCellValue> {
        let mut written: Option<String> = None;
        let mut formula: Option<String> = None;
        let mut text = None;
        while let Some(part) = xml.next() {
            match part {
                Part::Open(name @ ("v" | "f" | "is"), given, closed) => {
                    let node = xml.node(name, given, closed);
                    match name {
                        "v" => written = Some(node.text),
                        "is" => text = Some(string_value(&node)),
                        _ => {
                            let shared = node.get("si").filter(|_| node.get("t").as_deref() == Some("shared"));
                            formula = match shared {
                                Some(si) if node.text.is_empty() => self.shared.get(&*si).map(|(f, r, c)| moved_formula(f, i64::from(row) - i64::from(*r), i64::from(column) - i64::from(*c))),
                                shared => {
                                    if let Some(si) = shared {
                                        self.shared.insert(si.into_owned(), (node.text.clone(), row, column));
                                    }
                                    Some(node.text)
                                }
                            }.filter(|f| !f.is_empty());
                        }
                    }
                }
                Part::Open(name, given, closed) => { xml.node(name, given, closed); }
                Part::Close(_) => break,
                Part::Text(_) => {}
            }
        }
        let number = |text: &str| text.trim().parse::<f64>().unwrap_or(f64::NAN);
        let value = match (kind, written) {
            ("inlineStr", _) => text,
            (_, None) => None,
            (_, Some(v)) if v.is_empty() && kind != "str" => None,
            ("s", Some(v)) => v.trim().parse::<usize>().ok().and_then(|n| self.strings.get(n)).cloned(),
            ("str", Some(v)) => Some(RustTsCellValue::Text(v)),
            ("b", Some(v)) => Some(RustTsCellValue::Bool(number(&v) != 0.0)),
            ("e", Some(v)) => Some(RustTsCellValue::Error(v)),
            (_, Some(v)) if date => Some(RustTsCellValue::Date(file_day(number(&v), self.moved))),
            (_, Some(v)) => Some(RustTsCellValue::Number(number(&v))),
        };
        match formula {
            Some(formula) => Some(RustTsCellValue::Formula(Box::new((formula, value)))),
            None => value,
        }
    }
}

/// The attributes that the program sees under the same name: as numbers, or as texts.
fn options(node: &Node, numbers: &[&str], texts: &[&str]) -> Fields {
    let mut fields = Fields::new();
    for name in numbers {
        put(&mut fields, name, node.number(name).map(count));
    }
    for name in texts {
        put(&mut fields, name, node.get(name).map(|v| Value::from(v.into_owned())));
    }
    fields
}

fn view_json(node: &Node) -> Value {
    let mut view = options(node, &["zoomScale", "zoomScaleNormal"], &[]);
    for name in ["rightToLeft", "tabSelected"] {
        put(&mut view, name, Some(Value::Bool(node.flag(name))));
    }
    for name in ["showRuler", "showRowColHeaders", "showGridLines"] {
        put(&mut view, name, Some(Value::Bool(node.get(name).as_deref() != Some("0"))));
    }
    put(&mut view, "style", node.get("view").map(|v| Value::from(v.into_owned())));
    let mut active = String::from("topLeft");
    if let Some(pane) = node.child("pane") {
        let frozen = matches!(pane.get("state").as_deref(), Some("frozen" | "frozenSplit"));
        active = pane.get("activePane").map_or(active, |p| p.into_owned());
        view.extend(options(pane, &["xSplit", "ySplit"], &["topLeftCell"]));
        put(&mut view, "state", Some(Value::from(if frozen { "frozen" } else { "split" })));
        if !frozen {
            put(&mut view, "activePane", Some(Value::from(active.as_str())));
        }
    } else {
        put(&mut view, "state", Some(Value::from("normal")));
    }
    let selection = node.all("selection").filter(|s| s.get("pane").as_deref().unwrap_or("topLeft") == active).last();
    put(&mut view, "activeCell", selection.and_then(|s| s.get("activeCell")).map(|c| Value::from(c.into_owned())));
    Value::Object(view)
}

fn rule_json(node: &Node, styles: &FileStyles) -> Value {
    let mut rule = options(node, &["priority", "rank"], &["operator", "timePeriod", "text"]);
    let kind = node.get("type").unwrap_or_default().into_owned();
    // These kinds are the operators of one kind of exceljs.
    let named = ["containsText", "containsBlanks", "notContainsBlanks", "containsErrors", "notContainsErrors"].contains(&kind.as_str());
    if named {
        put(&mut rule, "operator", Some(Value::from(kind.as_str())));
    }
    put(&mut rule, "type", Some(Value::from(if named { "containsText" } else { &kind })));
    for name in ["percent", "bottom", "aboveAverage"] {
        put(&mut rule, name, node.get(name).map(|_| Value::Bool(node.flag(name))));
    }
    put(&mut rule, "style", node.number("dxfId").and_then(|n| styles.changes.get(n as usize)).cloned());
    let formulas: Vec<Value> = node.all("formula").map(|f| Value::from(f.text.as_str())).collect();
    put(&mut rule, "formulae", (!formulas.is_empty()).then_some(Value::Array(formulas)));
    if let Some(shape) = node.children.iter().find(|c| ["colorScale", "dataBar", "iconSet"].contains(&c.name)) {
        let limits = shape.all("cfvo").map(|c| {
            let mut limit = options(c, &[], &["type"]);
            put(&mut limit, "value", c.get("val").map(|v| v.parse().map_or_else(|_| Value::from(v.as_ref()), count)));
            Value::Object(limit)
        });
        put(&mut rule, "cfvo", Some(limits.collect()));
        let mut colors = shape.all("color").filter_map(|c| color_json(Some(c)));
        put(&mut rule, "color", if shape.name == "colorScale" { Some(colors.collect()) } else { colors.next() });
        put(&mut rule, "iconSet", shape.get("iconSet").map(|v| Value::from(v.into_owned())));
        for name in ["reverse", "showValue"] {
            put(&mut rule, name, shape.get(name).map(|_| Value::Bool(shape.flag(name))));
        }
    }
    Value::Object(rule)
}

/// The rule of some cells, and their ranges.
fn validation_json(node: &Node, moved: f64) -> (Value, Vec<Area>) {
    let mut rule = options(node, &[], &["promptTitle", "prompt", "errorStyle", "errorTitle", "error"]);
    let kind = node.get("type").unwrap_or_default().into_owned();
    for name in ["allowBlank", "showInputMessage", "showErrorMessage"] {
        put(&mut rule, name, (node.flag(name) && (name != "allowBlank" || !kind.is_empty())).then_some(Value::Bool(true)));
    }
    let formulas: Vec<Value> = node.children.iter().filter(|c| c.name.starts_with("formula")).map(|f| match (kind.as_str(), f.text.trim().parse::<f64>()) {
        ("whole" | "textLength" | "decimal", Ok(n)) => count(n),
        // The number of a day is written as it is read.
        ("date", Ok(n)) => count(file_day(n, moved) - moved),
        _ => Value::from(f.text.as_str()),
    }).collect();
    if !formulas.is_empty() {
        put(&mut rule, "formulae", Some(Value::Array(formulas)));
        if !["", "list", "custom"].contains(&kind.as_str()) {
            put(&mut rule, "operator", Some(Value::from(node.get("operator").unwrap_or("between".into()).into_owned())));
        }
    }
    put(&mut rule, "type", (!kind.is_empty()).then(|| Value::from(kind)));
    let places = node.get("sqref").unwrap_or_default();
    (Value::Object(rule), places.split_whitespace().filter_map(|p| area_of(p).ok()).collect())
}

fn page_json(node: &Node) -> Fields {
    let mut page = options(node, &["paperSize", "scale", "fitToWidth", "fitToHeight"], &["orientation", "pageOrder", "cellComments", "errors"]);
    for name in ["blackAndWhite", "draft"] {
        put(&mut page, name, node.flag(name).then_some(Value::Bool(true)));
    }
    if node.flag("useFirstPageNumber") {
        put(&mut page, "firstPageNumber", node.number("firstPageNumber").map(count));
    }
    page
}

fn read_sheet(text: &str, sheet: &mut Sheet, mut file: FileSheet, links: &HashMap<String, (String, String)>) -> Result<(), RustTsError> {
    let mut xml = Xml { text, at: 0 };
    let mut merges = Vec::new();
    let mut targets = Vec::new();
    while let Some(part) = xml.next() {
        let Part::Open(name, given, closed) = part else { continue };
        if name == "worksheet" {
            continue;
        }
        if name == "sheetData" {
            if !closed {
                file.rows(&mut xml, sheet)?;
            }
            continue;
        }
        let node = xml.node(name, given, closed);
        match name {
            "sheetPr" => {
                put(&mut sheet.properties, "tabColor", color_json(node.child("tabColor")));
                put(&mut sheet.page, "fitToPage", node.child("pageSetUpPr").filter(|p| p.flag("fitToPage")).map(|_| Value::Bool(true)));
                if let Some(outline) = node.child("outlinePr") {
                    let sides = ["summaryBelow", "summaryRight"].map(|n| (n.to_string(), Value::Bool(outline.get(n).is_none() || outline.flag(n))));
                    put(&mut sheet.properties, "outlineProperties", Some(Value::Object(sides.into_iter().collect())));
                }
            }
            "sheetFormatPr" => sheet.properties.extend(options(&node, &["defaultRowHeight", "defaultColWidth", "outlineLevelRow", "outlineLevelCol"], &[])),
            "sheetViews" => sheet.views = node.all("sheetView").map(view_json).collect(),
            "cols" => for col in node.all("col") {
                let (first, last) = (col.number("min").unwrap_or(1.0) as i64, col.number("max").unwrap_or(0.0) as i64);
                for number in first..=last {
                    let column = sheet.column(column_number(number)?);
                    column.width = col.number("width");
                    column.hidden = col.flag("hidden");
                    column.outline = col.number("outlineLevel").unwrap_or(0.0) as u32;
                    column.style = file.styles.get(col.number("style").map(|s| s as usize)).0;
                }
            },
            "autoFilter" => sheet.filter = node.get("ref").map(|r| r.into_owned()),
            "mergeCells" => merges = node.all("mergeCell").filter_map(|m| area_of(&m.get("ref")?).ok()).collect(),
            "conditionalFormatting" => {
                let mut format = Fields::new();
                put(&mut format, "ref", node.get("sqref").map(|r| Value::from(r.into_owned())));
                put(&mut format, "rules", Some(node.all("cfRule").map(|r| rule_json(r, file.styles)).collect()));
                sheet.formats.push(Value::Object(format));
            }
            "dataValidations" => for node in node.all("dataValidation") {
                let (rule, places) = validation_json(node, file.moved);
                let rule = Arc::new(rule);
                for [top, left, bottom, right] in places {
                    for column in left..=right {
                        sheet.validations.extend((top..=bottom).map(|row| ((column, row), rule.clone())));
                    }
                }
            },
            "hyperlinks" => for link in node.all("hyperlink") {
                let target = attributes(link.attributes).find(|(n, _)| n.ends_with(":id")).and_then(|(_, id)| links.get(id));
                let place = link.get("ref").and_then(|r| place_of(r.split(':').next()?).ok());
                if let (Some((_, target)), Some(place)) = (target, place) {
                    targets.push((place, target.clone(), link.get("tooltip").map(|t| t.into_owned())));
                }
            },
            "printOptions" => for (name, key) in [("headings", "showRowColHeaders"), ("gridLines", "showGridLines"), ("horizontalCentered", "horizontalCentered"), ("verticalCentered", "verticalCentered")] {
                put(&mut sheet.page, key, node.flag(name).then_some(Value::Bool(true)));
            },
            "pageMargins" => put(&mut sheet.page, "margins", Some(Value::Object(options(&node, &["left", "right", "top", "bottom", "header", "footer"], &[])))),
            "pageSetup" => sheet.page.extend(page_json(&node)),
            "headerFooter" => {
                for name in ["differentFirst", "differentOddEven"] {
                    put(&mut sheet.header_footer, name, node.flag(name).then_some(Value::Bool(true)));
                }
                for part in &node.children {
                    put(&mut sheet.header_footer, part.name, Some(Value::from(part.text.as_str())));
                }
            }
            "sheetProtection" => sheet.parts.protection = Some(protection_rules(&node)),
            "rowBreaks" => sheet.breaks = node.all("brk").map(|b| (b.number("id").unwrap_or(0.0) as u32, b.number("min").unwrap_or(0.0) as u32, b.number("max").unwrap_or(16_383.0) as u32)).collect(),
            _ => {}
        }
    }
    for ((row, column), target, tooltip) in targets {
        let Some(cell) = sheet.rows.get_mut(&row).and_then(|r| r.cells.get_mut(column as usize - 1)).and_then(Option::as_mut) else { continue };
        let text = cell.value.as_ref().map_or(String::new(), RustTsCellValue::text);
        cell.value = Some(RustTsCellValue::Link(Box::new((text, target, tooltip))));
    }
    for area in merges {
        let [top, left, bottom, right] = area;
        sheet.cell(top, left);
        for row in top..=bottom {
            for column in left..=right {
                if (row, column) != (top, left) {
                    sheet.cell(row, column).value = Some(RustTsCellValue::Merged(top, left));
                }
            }
        }
        sheet.merges.push(area);
    }
    Ok(())
}

/// The areas and the titles to print, which the file keeps as names.
fn read_names(names: &Node, book: &mut Book) {
    for name in names.all("definedName") {
        let Some(sheet) = name.number("localSheetId").and_then(|at| book.sheets.get_mut(at as usize)) else { continue };
        let ranges = name.text.split(',').filter_map(|r| r.rsplit_once('!')).map(|(_, r)| r.replace('$', ""));
        match name.get("name").as_deref() {
            Some("_xlnm.Print_Area") => put(&mut sheet.page, "printArea", Some(Value::from(ranges.collect::<Vec<_>>().join("&&")))),
            Some("_xlnm.Print_Titles") => for range in ranges {
                let key = if range.starts_with(|c: char| c.is_ascii_digit()) { "printTitlesRow" } else { "printTitlesColumn" };
                put(&mut sheet.page, key, Some(Value::from(range)));
            },
            _ => {}
        }
    }
}

fn read_properties(files: &mut Files, book: &mut Book) {
    let core = files.text("docProps/core.xml").unwrap_or_default();
    for node in &Node::of(&core).children {
        const NAMES: [&str; 12] = ["title", "subject", "description", "language", "keywords", "category", "contentStatus", "creator", "lastModifiedBy", "lastPrinted", "created", "modified"];
        if let Some(name) = NAMES.iter().find(|n| **n == node.name) {
            book.properties.insert(name, node.text.clone());
        }
    }
    let app = files.text("docProps/app.xml").unwrap_or_default();
    for node in &Node::of(&app).children {
        if let Some(name) = ["company", "manager"].into_iter().find(|n| node.name.eq_ignore_ascii_case(n)) {
            book.properties.insert(name, node.text.clone());
        }
    }
}

fn read_book(bytes: Vec<u8>) -> Result<Book, RustTsError> {
    let zip = ::zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|_| {
        failure(String::from("Can't find end of central directory : is this a zip file ? If it is, see https://stuk.github.io/jszip/documentation/howto/read_zip.html"))
    })?;
    let mut files = Files { zip };
    let mut book = Book::empty();
    let Some(workbook) = files.text("xl/workbook.xml") else { return Err(failure(String::from("The file has no workbook"))) };
    let root = Node::of(&workbook);
    let relations = files.relations("xl/workbook.xml");
    book.date1904 = root.child("workbookPr").map_or(false, |p| p.flag("date1904"));
    book.views = root.child("bookViews").into_iter().flat_map(|v| v.all("workbookView")).map(|v| {
        let mut view = options(v, &["firstSheet", "activeTab"], &["visibility"]);
        for (name, key, usual) in [("xWindow", "x", 0.0), ("yWindow", "y", 0.0), ("windowWidth", "width", 25_000.0), ("windowHeight", "height", 10_000.0)] {
            put(&mut view, key, Some(count(v.number(name).unwrap_or(usual))));
        }
        Value::Object(view)
    }).collect();
    read_properties(&mut files, &mut book);
    let styles = files.text("xl/styles.xml").map_or_else(FileStyles::default, |text| read_styles(&text, &mut book));
    book.theme = files.text("xl/theme/theme1.xml");
    let strings = files.text("xl/sharedStrings.xml").unwrap_or_default();
    let mut texts = Vec::new();
    let mut xml = Xml { text: &strings, at: 0 };
    while let Some(part) = xml.next() {
        if let Part::Open("si", given, closed) = part {
            texts.push(string_value(&xml.node("si", given, closed)));
        }
    }
    let moved = if book.date1904 { 1462.0 } else { 0.0 };
    let media = read_media(&mut files, &mut book);
    for node in root.child("sheets").into_iter().flat_map(|s| s.all("sheet")) {
        let id = attributes(node.attributes).find(|(n, _)| n.ends_with(":id")).map(|(_, id)| id);
        // A sheet that holds only a chart is not a worksheet.
        let Some((_, place)) = id.and_then(|id| relations.get(id)).filter(|(kind, _)| kind == "worksheet") else { continue };
        let Some(text) = files.text(place) else { continue };
        let mut sheet = Sheet {
            id: node.number("sheetId").unwrap_or(0.0) as u32,
            name: node.get("name").unwrap_or_default().into_owned(),
            state: node.get("state").unwrap_or_default().into_owned(),
            ..Sheet::default()
        };
        let links = files.relations(place);
        read_sheet(&text, &mut sheet, FileSheet { strings: &texts, styles: &styles, moved, shared: HashMap::new() }, &links)?;
        read_parts(&mut files, &mut sheet, &links, &media, &styles);
        book.sheets.push(sheet);
    }
    if let Some(names) = root.child("definedNames") {
        read_names(names, &mut book);
        read_given_names(names, &mut book);
    }
    Ok(book)
}

#[allow(dead_code)]
impl RustTsWorkbook {
    /// book.xlsx.load(buffer): the workbook takes the place of what the book holds.
    pub fn try_load(&self, file: &[u8]) -> Result<RustTsWorkbook, RustTsError> {
        let book = read_book(file.to_vec())?;
        *self.open() = book;
        Ok(self.clone())
    }

    pub fn load(&self, file: &[u8]) -> RustTsWorkbook {
        self.try_load(file).unwrap_or_else(|error| error.uncaught())
    }

    pub fn try_read_file(&self, path: &str) -> Result<RustTsWorkbook, RustTsError> {
        let file = std::fs::read(path).map_err(|_| failure(format!("File not found: {path}")))?;
        *self.open() = read_book(file)?;
        Ok(self.clone())
    }

    pub fn read_file(&self, path: &str) -> RustTsWorkbook {
        self.try_read_file(path).unwrap_or_else(|error| error.uncaught())
    }
}
`;

/** What a program does with the value of a cell. */
export const VALUE_READER = String.raw`
/// A number with the digits of JavaScript.
fn number_text(n: f64) -> String {
    super::double::rust_ts_double_text(n).to_string()
}

/// Number(text)
fn text_number(text: &str) -> f64 {
    let text = text.trim();
    let base = |base: u32| u64::from_str_radix(&text[2..], base).map_or(f64::NAN, |n| n as f64);
    match text.get(..2).map(str::to_ascii_lowercase).as_deref() {
        _ if text.is_empty() => 0.0,
        Some("0x") => base(16),
        Some("0o") => base(8),
        Some("0b") => base(2),
        _ if text.trim_start_matches(['+', '-']) == "Infinity" => if text.starts_with('-') { f64::NEG_INFINITY } else { f64::INFINITY },
        // Rust reads "inf" and "nan" too.
        _ if text.bytes().any(|b| b.is_ascii_alphabetic() && !matches!(b, b'e' | b'E')) => f64::NAN,
        _ => text.parse().unwrap_or(f64::NAN),
    }
}

/// The ISO text of a number of days of Excel.
fn day_text(days: f64) -> String {
    let time = ((days - 25_569.0) * 86_400_000.0 + 0.5).floor();
    if !time.is_finite() {
        return String::from("Invalid Date");
    }
    let (days, time) = ((time / 86_400_000.0).floor(), time.rem_euclid(86_400_000.0) as u64);
    let z = days as i64 + 719_468;
    let (era, of_era) = (z.div_euclid(146_097), z.rem_euclid(146_097));
    let year_of_era = (of_era - of_era / 1460 + of_era / 36_524 - of_era / 146_096) / 365;
    let day_of_year = of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let shifted = (5 * day_of_year + 2) / 153;
    let (day, month) = (day_of_year - (153 * shifted + 2) / 5 + 1, if shifted < 10 { shifted + 3 } else { shifted - 9 });
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z", time / 3_600_000, time / 60_000 % 60, time / 1000 % 60, time % 1000)
}

#[allow(dead_code)]
impl RustTsCellValue {
    /// A value of the program in a variable that holds any value of a cell.
    pub fn of(value: &dyn RustTsCellData) -> Self {
        value.cell().unwrap_or(Self::Empty)
    }

    fn kind(&self) -> &'static str {
        match self {
            Self::Empty => "nothing",
            Self::Number(_) => "a number",
            Self::Text(_) => "a text",
            Self::Bool(_) => "a boolean",
            Self::Date(_) => "a date",
            Self::Formula(_) => "a formula",
            Self::Link(_) => "a link",
            Self::Rich(_) => "a rich text",
            Self::Error(_) => "an error",
            Self::Merged(..) => "a merged cell",
        }
    }

    /// typeof value === name
    pub fn is_type(&self, name: &str) -> bool {
        let found = match self {
            Self::Number(_) => "number",
            Self::Text(_) => "string",
            Self::Bool(_) => "boolean",
            _ => "object",
        };
        found == name
    }

    pub fn is_empty(&self) -> bool {
        matches!(self, Self::Empty)
    }

    pub fn is_date(&self) -> bool {
        matches!(self, Self::Date(_))
    }

    /// The value in a condition.
    pub fn is_true(&self) -> bool {
        match self {
            Self::Empty => false,
            Self::Number(n) => *n != 0.0 && !n.is_nan(),
            Self::Text(text) => !text.is_empty(),
            Self::Bool(flag) => *flag,
            _ => true,
        }
    }

    /// value === other
    pub fn equals(&self, other: &dyn RustTsCellData) -> bool {
        match (self, other.cell()) {
            (Self::Number(a), Some(Self::Number(b))) => *a == b,
            (Self::Text(a), Some(Self::Text(b))) => *a == b,
            (Self::Bool(a), Some(Self::Bool(b))) => *a == b,
            _ => false,
        }
    }

    /// value?.toString(): nothing for an empty cell.
    pub fn present(self) -> Option<Self> {
        (!self.is_empty()).then_some(self)
    }

    /// value ?? other
    pub fn or(self, other: &dyn RustTsCellData) -> Self {
        if self.is_empty() { other.cell().unwrap_or(Self::Empty) } else { self }
    }

    /// value || other
    pub fn or_else(self, other: &dyn RustTsCellData) -> Self {
        if self.is_true() { self } else { other.cell().unwrap_or(Self::Empty) }
    }

    /// The text that the cell shows, as cell.text. That of a date is its ISO text.
    pub fn text(&self) -> String {
        match self {
            Self::Empty | Self::Merged(..) => String::new(),
            Self::Number(n) => number_text(*n),
            Self::Text(text) | Self::Error(text) => text.clone(),
            Self::Bool(flag) => flag.to_string(),
            Self::Date(days) => day_text(*days),
            Self::Link(link) => link.0.clone(),
            Self::Rich(texts) => texts.iter().map(|t| t.0.as_str()).collect(),
            Self::Formula(formula) => match &formula.1 {
                Some(Self::Error(_)) => String::from("[object Object]"),
                Some(result) if result.is_true() => result.text(),
                _ => String::new(),
            },
        }
    }

    /// String(value)
    pub fn string(&self) -> String {
        match self {
            Self::Empty => String::from("null"),
            Self::Number(_) | Self::Text(_) | Self::Bool(_) | Self::Date(_) => self.text(),
            _ => String::from("[object Object]"),
        }
    }

    /// Number(value)
    pub fn number(&self) -> f64 {
        match self {
            Self::Empty => 0.0,
            Self::Number(n) => *n,
            Self::Text(text) => text_number(text),
            Self::Bool(flag) => f64::from(u8::from(*flag)),
            Self::Date(days) => ((days - 25_569.0) * 86_400_000.0 + 0.5).floor(),
            _ => f64::NAN,
        }
    }

    /// The value with the type that the program gives it: another one is an error.
    fn wrong<T>(&self, wanted: &str) -> Result<T, RustTsError> {
        Err(failure(format!("the cell holds {}, not {wanted}", self.kind())))
    }

    pub fn try_as_text(&self) -> Result<String, RustTsError> {
        if let Self::Text(text) = self { Ok(text.clone()) } else { self.wrong("a text") }
    }

    pub fn try_as_number(&self) -> Result<f64, RustTsError> {
        if let Self::Number(n) = self { Ok(*n) } else { self.wrong("a number") }
    }

    pub fn try_as_int(&self) -> Result<i32, RustTsError> {
        match self {
            Self::Number(n) if *n == f64::from(*n as i32) => Ok(*n as i32),
            Self::Number(n) => Err(failure(format!("the cell holds {}, not an int", number_text(*n)))),
            _ => self.wrong("an int"),
        }
    }

    pub fn try_as_long(&self) -> Result<i64, RustTsError> {
        match self {
            Self::Number(n) if *n == n.trunc() && n.abs() < 9.3e18 => Ok(*n as i64),
            Self::Number(n) => Err(failure(format!("the cell holds {}, not a long", number_text(*n)))),
            _ => self.wrong("a long"),
        }
    }

    pub fn try_as_bool(&self) -> Result<bool, RustTsError> {
        if let Self::Bool(flag) = self { Ok(*flag) } else { self.wrong("a boolean") }
    }
/*DATE_READ*/
    /// The fields of the objects: undefined for the other values.
    pub fn formula_text(&self) -> Option<String> {
        if let Self::Formula(formula) = self { Some(formula.0.clone()) } else { None }
    }

    pub fn result(&self) -> Self {
        if let Self::Formula(formula) = self { formula.1.clone().unwrap_or(Self::Empty) } else { Self::Empty }
    }

    pub fn try_as_formula(&self) -> Result<String, RustTsError> {
        self.formula_text().map_or_else(|| self.wrong("a formula"), Ok)
    }

    pub fn try_as_hyperlink(&self) -> Result<String, RustTsError> {
        self.hyperlink().map_or_else(|| self.wrong("a link"), Ok)
    }

    pub fn try_as_error(&self) -> Result<String, RustTsError> {
        self.error_text().map_or_else(|| self.wrong("an error"), Ok)
    }

    pub fn hyperlink(&self) -> Option<String> {
        if let Self::Link(link) = self { Some(link.1.clone()) } else { None }
    }

    pub fn tooltip(&self) -> Option<String> {
        if let Self::Link(link) = self { link.2.clone() } else { None }
    }

    pub fn error_text(&self) -> Option<String> {
        if let Self::Error(error) = self { Some(error.clone()) } else { None }
    }

    fn type_number(&self) -> i32 {
        match self {
            Self::Empty => 0,
            Self::Merged(..) => 1,
            Self::Number(_) => 2,
            Self::Text(_) => 3,
            Self::Date(_) => 4,
            Self::Link(_) => 5,
            Self::Formula(_) => 6,
            Self::Rich(_) => 8,
            Self::Bool(_) => 9,
            Self::Error(_) => 10,
        }
    }
}

macro_rules! value_as {
    ($($name:ident $form:ident $type:ty),*) => {
        #[allow(dead_code)]
        impl RustTsCellValue {$(
            pub fn $name(&self) -> $type {
                self.$form().unwrap_or_else(|error| error.uncaught())
            }
        )*}
    };
}
value_as!(as_text try_as_text String, as_number try_as_number f64, as_int try_as_int i32, as_long try_as_long i64, as_bool try_as_bool bool,
    as_formula try_as_formula String, as_hyperlink try_as_hyperlink String, as_error try_as_error String);

#[allow(dead_code)]
impl RustTsCell {
    fn held(&self) -> RustTsCellValue {
        self.sheet.with(|s| s.cell(self.row, self.column).value.clone()).unwrap_or(RustTsCellValue::Empty)
    }

    /// A cell of a merged range has the value of its first cell.
    pub fn value(&self) -> RustTsCellValue {
        self.sheet.with(|s| {
            let (row, column) = s.master(self.row, self.column);
            s.cell(row, column).value.clone()
        }).unwrap_or(RustTsCellValue::Empty)
    }

    pub fn text(&self) -> String {
        self.value().text()
    }

    pub fn formula(&self) -> Option<String> {
        self.held().formula_text()
    }

    pub fn result(&self) -> RustTsCellValue {
        self.held().result()
    }

    pub fn hyperlink(&self) -> Option<String> {
        self.held().hyperlink()
    }

    /// cell.type: a number of ExcelJS.ValueType.
    pub fn value_type(&self) -> i32 {
        self.held().type_number()
    }

    pub fn effective_type(&self) -> i32 {
        match self.value() {
            RustTsCellValue::Formula(formula) => match formula.1 {
                Some(RustTsCellValue::Number(_) | RustTsCellValue::Text(_) | RustTsCellValue::Date(_)) => formula.1.map_or(0, |r| r.type_number()),
                _ => 0,
            },
            value => value.type_number(),
        }
    }
}

fn shown_values(cells: Vec<Option<RustTsCellValue>>) -> Vec<RustTsCellValue> {
    // The numbers of the rows and of the columns start at 1.
    std::iter::once(RustTsCellValue::Empty).chain(cells.into_iter().map(|v| v.unwrap_or(RustTsCellValue::Empty))).collect()
}

#[allow(dead_code)]
impl RustTsRow {
    /// row.values: the first one has the index 1.
    pub fn values(&self) -> Vec<RustTsCellValue> {
        let count = self.cell_count() as u32;
        shown_values((1..=count).map(|column| self.sheet.with(|s| {
            let (row, column) = s.master(self.row, column);
            s.found(row, column).and_then(|c| c.value.clone())
        })).collect())
    }
}

#[allow(dead_code)]
impl RustTsColumn {
    pub fn values(&self) -> Vec<RustTsCellValue> {
        let cells = self.sheet.with(|s| {
            let last = s.rows.iter().rev().find(|(_, r)| r.cells.get(self.column as usize - 1).and_then(Option::as_ref).map_or(false, |c| c.value.is_some())).map_or(0, |(row, _)| *row);
            (1..=last).map(|row| {
                let (row, column) = s.master(row, self.column);
                s.found(row, column).and_then(|c| c.value.clone())
            }).collect()
        });
        shown_values(cells)
    }
}
`;

export const DATE_READ = String.raw`
    pub fn try_as_date(&self) -> Result<super::date::RustTsDate, RustTsError> {
        if let Self::Date(_) = self { Ok(super::date::RustTsDate::from_time(self.number())) } else { self.wrong("a date") }
    }

    pub fn as_date(&self) -> super::date::RustTsDate {
        self.try_as_date().unwrap_or_else(|error| error.uncaught())
    }
`;
