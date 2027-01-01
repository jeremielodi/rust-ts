// The Rust code of the Word files (word.ts): rust_ts/word.rs.
//
// `new Paragraph({ ... })` keeps its options as a tree of values. Packer.toBuffer reads the whole document
// once and writes the XML of each part: the elements, their order and their rules are those of docx, so
// that the files have the same content. The errors of the options come with it.

import { WORD_LAYOUT } from "./wordLayout.js";
import { WORD_PARTS } from "./wordParts.js";

/** The values, the XML elements and the measures. */
const VALUES = String.raw`use super::error::RustTsError;
use std::collections::HashMap;
use std::fmt::Write as _;
use std::io::Write as _;
use std::sync::Arc;

/// An option of docx, or an object that one of its classes made.
#[derive(Clone, Debug, PartialEq)]
pub enum RustTsWord {
    /// undefined
    Null,
    Bool(bool),
    Number(f64),
    Text(String),
    List(Vec<RustTsWord>),
    Object(Vec<(String, RustTsWord)>),
    Bytes(Arc<Vec<u8>>),
    Part(Arc<WordPart>),
}

/// "new Paragraph(options)". The same object can be used in several places.
#[derive(Debug, PartialEq)]
pub struct WordPart {
    class: &'static str,
    options: RustTsWord,
}

static NULL: RustTsWord = RustTsWord::Null;

#[allow(dead_code)]
impl RustTsWord {
    pub fn new(class: &'static str, options: impl Into<RustTsWord>) -> Self {
        Self::Part(Arc::new(WordPart { class, options: options.into() }))
    }

    pub fn list(items: Vec<RustTsWord>) -> Self {
        Self::List(items)
    }

    pub fn object(fields: Vec<(&str, RustTsWord)>) -> Self {
        Self::Object(fields.into_iter().map(|(name, value)| (name.to_string(), value)).collect())
    }

    /// The bytes of an image.
    pub fn bytes(bytes: Vec<u8>) -> Self {
        Self::Bytes(Arc::new(bytes))
    }

    /// "...more", in a list or in an object: the last value of a field wins.
    pub fn spread(mut self, more: impl Into<RustTsWord>) -> Self {
        match (&mut self, more.into()) {
            (Self::List(items), Self::List(more)) => items.extend(more),
            (Self::Object(fields), Self::Object(more)) => more.into_iter().for_each(|(name, value)| put(fields, name, value)),
            _ => {}
        }
        self
    }

    fn get(&self, name: &str) -> &RustTsWord {
        match self {
            Self::Object(fields) => fields.iter().rev().find(|(key, _)| key == name).map_or(&NULL, |(_, value)| value),
            _ => &NULL,
        }
    }

    fn given(&self) -> Option<&RustTsWord> {
        if matches!(self, Self::Null) { None } else { Some(self) }
    }

    /// The value is true in a condition of JavaScript.
    fn truthy(&self) -> bool {
        match self {
            Self::Null | Self::Bool(false) => false,
            Self::Number(n) => *n != 0.0 && !n.is_nan(),
            Self::Text(text) => !text.is_empty(),
            _ => true,
        }
    }

    fn when(&self) -> Option<&RustTsWord> {
        if self.truthy() { Some(self) } else { None }
    }

    fn items(&self) -> &[RustTsWord] {
        match self {
            Self::List(items) => items,
            _ => &[],
        }
    }

    fn number(&self) -> Option<f64> {
        match self {
            Self::Number(n) => Some(*n),
            Self::Text(text) => text.trim().parse().ok(),
            _ => None,
        }
    }

    fn text(&self) -> Option<&str> {
        if let Self::Text(text) = self { Some(text) } else { None }
    }

    /// The text of the value, as String(value) gives it.
    fn shown(&self) -> Option<String> {
        match self {
            Self::Bool(b) => Some(b.to_string()),
            Self::Number(n) => Some(n.to_string()),
            Self::Text(text) => Some(text.clone()),
            _ => None,
        }
    }

    fn part(&self, class: &str) -> Option<&Arc<WordPart>> {
        match self {
            Self::Part(part) if part.class == class => Some(part),
            _ => None,
        }
    }
}

fn put(fields: &mut Vec<(String, RustTsWord)>, name: String, value: RustTsWord) {
    match fields.iter_mut().find(|(key, _)| *key == name) {
        Some((_, old)) => *old = value,
        None => fields.push((name, value)),
    }
}

/// "{ ...first, ...then }"
fn merged(first: &RustTsWord, then: &RustTsWord) -> RustTsWord {
    if matches!(first, RustTsWord::Object(_)) { first.clone().spread(then.clone()) } else { then.clone() }
}

impl<const N: usize> From<[(&str, RustTsWord); N]> for RustTsWord {
    fn from(fields: [(&str, RustTsWord); N]) -> Self {
        Self::object(Vec::from(fields))
    }
}

impl From<&str> for RustTsWord {
    fn from(text: &str) -> Self {
        Self::Text(text.to_string())
    }
}

impl From<String> for RustTsWord {
    fn from(text: String) -> Self {
        Self::Text(text)
    }
}

impl From<bool> for RustTsWord {
    fn from(value: bool) -> Self {
        Self::Bool(value)
    }
}

macro_rules! numbers {
    ($($number:ty)*) => {
        $(impl From<$number> for RustTsWord {
            fn from(value: $number) -> Self {
                Self::Number(value as f64)
            }
        })*
    };
}
numbers!(i8 i16 i32 i64 isize u16 u32 u64 usize f32 f64);

impl<T: Into<RustTsWord>> From<Option<T>> for RustTsWord {
    fn from(value: Option<T>) -> Self {
        value.map_or(Self::Null, Into::into)
    }
}

impl<T: Into<RustTsWord>> From<Vec<T>> for RustTsWord {
    fn from(items: Vec<T>) -> Self {
        Self::List(items.into_iter().map(Into::into).collect())
    }
}

type Made<T> = Result<T, RustTsError>;

fn failed<T>(message: String) -> Made<T> {
    let report = format!("error: {message}");
    Err(RustTsError::exit("Error", message, report))
}

// ---------- the XML ----------

#[derive(Clone, Debug)]
enum Node {
    Text(String),
    Element(Xml),
}

#[derive(Clone, Debug)]
struct Xml {
    name: &'static str,
    attributes: Vec<(&'static str, String)>,
    nodes: Vec<Node>,
    /// The table of contents that this element holds: its place in Writer::contents, from 1.
    contents: usize,
}

impl Xml {
    fn new(name: &'static str) -> Self {
        Xml { name, attributes: Vec::new(), nodes: Vec::new(), contents: 0 }
    }

    /// "<w:x w:val="value"/>"
    fn val(name: &'static str, value: impl std::fmt::Display) -> Self {
        Self::new(name).with("w:val", value)
    }

    fn with(mut self, name: &'static str, value: impl std::fmt::Display) -> Self {
        self.attributes.push((name, value.to_string()));
        self
    }

    fn maybe(self, name: &'static str, value: Option<String>) -> Self {
        match value {
            Some(value) => self.with(name, value),
            None => self,
        }
    }

    fn text(mut self, text: impl Into<String>) -> Self {
        self.nodes.push(Node::Text(text.into()));
        self
    }

    fn holding(mut self, child: Xml) -> Self {
        self.push(child);
        self
    }

    fn push(&mut self, child: Xml) {
        self.nodes.push(Node::Element(child));
    }

    fn extend(&mut self, children: impl IntoIterator<Item = Xml>) {
        self.nodes.extend(children.into_iter().map(Node::Element));
    }

    /// An element of properties is left out when it is empty.
    fn push_filled(&mut self, child: Xml) {
        if !child.nodes.is_empty() || !child.attributes.is_empty() {
            self.push(child);
        }
    }

    fn children(&self) -> impl Iterator<Item = &Xml> {
        self.nodes.iter().filter_map(|node| if let Node::Element(child) = node { Some(child) } else { None })
    }

    fn child(&self, name: &str) -> Option<&Xml> {
        self.children().find(|child| child.name == name)
    }

    fn attribute(&self, name: &str) -> Option<&str> {
        self.attributes.iter().find(|(key, _)| *key == name).map(|(_, value)| value.as_str())
    }

    fn write(&self, out: &mut String) {
        let _ = write!(out, "<{}", self.name);
        for (name, value) in &self.attributes {
            let _ = write!(out, " {name}=\"");
            escape(value, true, out);
            out.push('"');
        }
        if self.nodes.is_empty() {
            out.push_str("/>");
            return;
        }
        out.push('>');
        for node in &self.nodes {
            match node {
                Node::Text(text) => escape(text, false, out),
                Node::Element(child) => child.write(out),
            }
        }
        let _ = write!(out, "</{}>", self.name);
    }
}

/// XML refuses the other control characters: docx drops them.
fn escape(text: &str, attribute: bool, out: &mut String) {
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '\t' | '\n' | '\r' if attribute => {
                let _ = write!(out, "&#{};", c as u32);
            }
            '\t' | '\n' | '\r' => out.push(c),
            '\0'..='\x1f' | '\u{fffe}' | '\u{ffff}' => {}
            _ => out.push(c),
        }
    }
}

// ---------- the measures and the colors ----------

fn whole(value: f64) -> Made<String> {
    if !value.is_finite() {
        let shown = if value.is_nan() { "NaN" } else if value > 0.0 { "Infinity" } else { "-Infinity" };
        return failed(format!("Invalid value '{shown}' specified. Must be an integer."));
    }
    Ok(value.floor().to_string())
}

fn positive(value: f64) -> Made<String> {
    let text = whole(value)?;
    if value.floor() < 0.0 {
        return failed(format!("Invalid value '{value}' specified. Must be a positive integer."));
    }
    Ok(text)
}

/// A number is rounded down, a text stays as it is.
fn whole_or_text(value: &RustTsWord) -> Made<Option<String>> {
    match value {
        RustTsWord::Number(n) => whole(*n).map(Some),
        other => Ok(other.shown()),
    }
}

/// The number at the start of the text, and what follows it.
fn split_number(text: &str) -> Option<(f64, &str)> {
    let text = text.trim_start();
    let bytes = text.as_bytes();
    let digits = |mut i: usize| {
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            i += 1;
        }
        i
    };
    let start = bytes.first().map_or(0, |b| usize::from(matches!(b, b'+' | b'-')));
    let mut end = digits(start);
    let mut found = end > start;
    if bytes.get(end) == Some(&b'.') {
        let after = digits(end + 1);
        found |= after > end + 1;
        end = after;
    }
    if !found {
        return None;
    }
    if matches!(bytes.get(end), Some(b'e' | b'E')) {
        let sign = end + 1 + bytes.get(end + 1).map_or(0, |b| usize::from(matches!(b, b'+' | b'-')));
        if digits(sign) > sign {
            end = digits(sign);
        }
    }
    Some((text[..end].parse().ok()?, text[end..].trim_start()))
}

/// "2.5cm" → (2.5, "cm")
fn measure(text: &str) -> Made<(f64, &str)> {
    match split_number(text) {
        Some((amount, unit)) if matches!(unit, "mm" | "cm" | "in" | "pt" | "pc" | "pi") => Ok((amount, unit)),
        _ => failed(format!("Invalid universal measure '{text}'. Expected a number followed by mm, cm, in, pt, pc or pi.")),
    }
}

fn measure_text(text: &str) -> Made<String> {
    measure(text).map(|(amount, unit)| format!("{amount}{unit}"))
}

/// A number of twips, or a text with its unit.
fn sized(value: &RustTsWord, signed: bool) -> Made<Option<String>> {
    let number = match value {
        RustTsWord::Number(n) => *n,
        RustTsWord::Text(text) => match split_number(text) {
            Some((n, "")) => n,
            _ if !signed && measure(text)?.0 < 0.0 => return failed(format!("Invalid value '{text}' specified. Expected a positive number.")),
            _ => return measure_text(text).map(Some),
        },
        _ => return Ok(None),
    };
    if signed { whole(number).map(Some) } else { positive(number).map(Some) }
}

fn twips(value: &RustTsWord) -> Made<f64> {
    let Some(text) = value.text() else { return Ok(value.number().unwrap_or(0.0)) };
    if let Some((n, "")) = split_number(text) {
        return Ok(n);
    }
    let (amount, unit) = measure(text)?;
    Ok(amount * match unit {
        "in" => 1440.0,
        "cm" => 1440.0 / 2.54,
        "mm" => 1440.0 / 25.4,
        "pt" => 20.0,
        _ => 240.0,
    })
}

/// A width: twips, a text with its unit or a percentage.
fn width_text(value: &RustTsWord) -> Made<Option<String>> {
    match value.text() {
        Some(text) if text.ends_with('%') => match split_number(text) {
            Some((amount, "%")) => Ok(Some(format!("{amount}%"))),
            _ => failed(format!("Invalid percentage value '{text}'. Expected a number followed by %.")),
        },
        _ => sized(value, true),
    }
}

/// convertInchesToTwip and convertMillimetersToTwip: the length is in inches.
#[allow(dead_code)]
pub fn rust_ts_word_twips(inches: f64) -> i32 {
    (inches * 72.0 * 20.0 + 1e-9).floor() as i32
}

/// "data:image/png;base64,iVBO..." → "iVBO..."
#[allow(dead_code)]
pub fn rust_ts_base64_part(text: &str) -> &str {
    text.find(";base64,").map_or(text, |i| &text[i + 8..])
}

/// Math.round
fn round(value: f64) -> f64 {
    (value + 0.5).floor()
}

/// The names of an attribute that holds a color: the color, its theme, its tint and its shade.
type ColorNames = [&'static str; 4];
const COLOR: ColorNames = ["w:color", "w:themeColor", "w:themeTint", "w:themeShade"];
const THEME_COLORS: [(&str, &str); 12] = [
    ("dark1", "000000"), ("light1", "FFFFFF"), ("dark2", "44546A"), ("light2", "E7E6E6"), ("accent1", "4472C4"), ("accent2", "ED7D31"),
    ("accent3", "A5A5A5"), ("accent4", "FFC000"), ("accent5", "5B9BD5"), ("accent6", "70AD47"), ("hyperlink", "0563C1"), ("followedHyperlink", "954F72"),
];

fn hex_color(text: &str) -> Made<String> {
    if text == "auto" {
        return Ok(text.to_string());
    }
    let digits = text.strip_prefix('#').unwrap_or(text);
    if digits.len() != 6 || !digits.bytes().all(|b| b.is_ascii_hexdigit()) {
        return failed(format!("Invalid hex value '{digits}'. Expected 6 digit hex value"));
    }
    Ok(digits.to_string())
}

/// "FF0000", "#FF0000", "auto" or { theme: "accent1", lighter: 40 }
fn colored(xml: Xml, names: ColorNames, color: &RustTsWord) -> Made<Xml> {
    if color.given().is_none() {
        return Ok(xml);
    }
    if let Some(text) = color.text() {
        return Ok(xml.with(names[0], hex_color(text)?));
    }
    let theme = color.get("theme").text().unwrap_or("");
    let Some((_, base)) = THEME_COLORS.iter().find(|(name, _)| *name == theme) else {
        return failed(format!("Invalid theme color \"{theme}\". Expected one of {}", THEME_COLORS.map(|(name, _)| name).join(", ")));
    };
    let change = |option: &str| -> Made<Option<f64>> {
        match color.get(option).number() {
            None => Ok(None),
            Some(n) if (0.0..=100.0).contains(&n) => Ok(Some(round(255.0 * (1.0 - n / 100.0))).filter(|n| *n != 255.0)),
            Some(n) => failed(format!("Invalid {option} {n}. Expected a number from 0 to 100")),
        }
    };
    if color.get("lighter").given().is_some() && color.get("darker").given().is_some() {
        return failed(String::from("Invalid theme color. Expected lighter or darker, not both"));
    }
    let (tint, shade) = (change("lighter")?, change("darker")?);
    let hex = |n: f64| format!("{:02X}", n as u8);
    Ok(xml.with(names[0], changed_color(base, tint, shade)).with(names[1], theme).maybe(names[2], tint.map(hex)).maybe(names[3], shade.map(hex)))
}

/// The color with its light changed, as Word shows it.
fn changed_color(hex: &str, tint: Option<f64>, shade: Option<f64>) -> String {
    if tint.is_none() && shade.is_none() {
        return hex.to_string();
    }
    let part = |i: usize| f64::from(u8::from_str_radix(&hex[i..i + 2], 16).unwrap_or(0)) / 255.0;
    let (red, green, blue) = (part(0), part(2), part(4));
    let (max, min) = (red.max(green).max(blue), red.min(green).min(blue));
    let (light, range) = ((max + min) / 2.0, max - min);
    let (hue, saturation) = if range == 0.0 {
        (0.0, 0.0)
    } else {
        let side = if max == red { ((green - blue) / range + 6.0) % 6.0 } else if max == green { (blue - red) / range + 2.0 } else { (red - green) / range + 4.0 };
        (side * 60.0, range / (1.0 - (2.0 * light - 1.0).abs()))
    };
    let light = match tint {
        None => light * shade.unwrap_or(255.0) / 255.0,
        Some(tint) => light * tint / 255.0 + (1.0 - tint / 255.0),
    };
    let chroma = (1.0 - (2.0 * light - 1.0).abs()) * saturation;
    let second = chroma * (1.0 - (hue / 60.0 % 2.0 - 1.0).abs());
    let rgb = match hue {
        h if h < 60.0 => [chroma, second, 0.0],
        h if h < 120.0 => [second, chroma, 0.0],
        h if h < 180.0 => [0.0, chroma, second],
        h if h < 240.0 => [0.0, second, chroma],
        h if h < 300.0 => [second, 0.0, chroma],
        _ => [chroma, 0.0, second],
    };
    rgb.iter().map(|value| format!("{:02X}", ((value + light - chroma / 2.0) * 255.0 + 1e-9).floor() as u8)).collect()
}

// ---------- the small elements ----------

/// "<w:b/>" for true, "<w:b w:val="false"/>" for false
fn on_off(name: &'static str, value: &RustTsWord) -> Option<Xml> {
    match value {
        RustTsWord::Null => None,
        RustTsWord::Bool(true) => Some(Xml::new(name)),
        other => Some(Xml::new(name).maybe("w:val", other.shown())),
    }
}

fn border(name: &'static str, options: &RustTsWord) -> Made<Xml> {
    let size = |key: &str| options.get(key).number().map(positive).transpose();
    Ok(colored(Xml::new(name).maybe("w:val", options.get("style").shown()), COLOR, options.get("color"))?.maybe("w:sz", size("size")?).maybe("w:space", size("space")?))
}

/// The borders that the options give, in the order of the sides.
fn borders(name: &'static str, options: &RustTsWord, sides: &[(&'static str, &str)]) -> Made<Xml> {
    let mut xml = Xml::new(name);
    for (element, side) in sides {
        if let Some(options) = options.get(side).when() {
            xml.push(border(element, options)?);
        }
    }
    Ok(xml)
}

fn shading(options: &RustTsWord) -> Made<Xml> {
    let filled = colored(Xml::new("w:shd"), ["w:fill", "w:themeFill", "w:themeFillTint", "w:themeFillShade"], options.get("fill"))?;
    Ok(colored(filled, COLOR, options.get("color"))?.with("w:val", options.get("type").shown().unwrap_or_else(|| String::from("clear"))))
}

fn space_preserved(name: &'static str, text: impl Into<String>) -> Xml {
    Xml::new(name).with("xml:space", "preserve").text(text)
}

fn field_char(kind: &str) -> Xml {
    Xml::new("w:fldChar").with("w:fldCharType", kind)
}

/// The text of a run: a line break of the text is a line break of Word.
fn text_lines(text: &str) -> Vec<Xml> {
    let text = text.replace("\r\n", "\n");
    let lines: Vec<&str> = text.split(['\r', '\n', '\u{b}']).collect();
    if lines.len() == 1 {
        return vec![space_preserved("w:t", text.as_str())];
    }
    let mut written = Vec::new();
    for (i, line) in lines.iter().enumerate() {
        if i > 0 {
            written.push(Xml::new("w:br"));
        }
        if !line.is_empty() {
            written.push(space_preserved("w:t", *line));
        }
    }
    written
}

fn fonts(font: &RustTsWord) -> Xml {
    let mut xml = Xml::new("w:rFonts");
    let name = if font.text().is_some() { font } else { font.get("name") };
    if let Some(name) = name.text() {
        for key in ["w:ascii", "w:cs", "w:eastAsia", "w:hAnsi"] {
            xml = xml.with(key, name);
        }
        return xml.maybe("w:hint", font.get("hint").shown());
    }
    if let Some(theme) = font.get("theme").text() {
        let theme = if theme == "headings" { "major" } else { "minor" };
        return xml.with("w:asciiTheme", format!("{theme}HAnsi")).with("w:eastAsiaTheme", format!("{theme}EastAsia")).with("w:hAnsiTheme", format!("{theme}HAnsi")).with("w:cstheme", format!("{theme}Bidi"));
    }
    for (key, option) in [("w:ascii", "ascii"), ("w:cs", "cs"), ("w:eastAsia", "eastAsia"), ("w:hAnsi", "hAnsi"), ("w:hint", "hint")] {
        xml = xml.maybe(key, font.get(option).shown());
    }
    xml
}

/// The look of a text: "<w:rPr>"
fn run_properties(options: &RustTsWord) -> Made<Xml> {
    let mut xml = Xml::new("w:rPr");
    let get = |name: &str| options.get(name);
    let or = |first: &str, then: &str| if get(first).given().is_some() { get(first).clone() } else { get(then).clone() };
    if let Some(style) = get("style").when() {
        xml.push(Xml::new("w:rStyle").maybe("w:val", style.shown()));
    }
    if let Some(font) = get("font").when() {
        xml.push(fonts(font));
    }
    xml.extend(on_off("w:b", get("bold")));
    xml.extend(on_off("w:bCs", &or("boldComplexScript", "bold")));
    xml.extend(on_off("w:i", get("italics")));
    xml.extend(on_off("w:iCs", &or("italicsComplexScript", "italics")));
    if !(get("allCaps").truthy() && get("smallCaps").truthy()) {
        xml.extend(on_off("w:caps", get("allCaps")));
    }
    for (name, option) in [
        ("w:smallCaps", "smallCaps"), ("w:strike", "strike"), ("w:dstrike", "doubleStrike"), ("w:emboss", "emboss"), ("w:imprint", "imprint"),
        ("w:noProof", "noProof"), ("w:snapToGrid", "snapToGrid"), ("w:vanish", "vanish"),
    ] {
        xml.extend(on_off(name, get(option)));
    }
    if let Some(color) = get("color").when() {
        xml.push(colored(Xml::new("w:color"), ["w:val", "w:themeColor", "w:themeTint", "w:themeShade"], color)?);
    }
    if let Some(spacing) = sized(get("characterSpacing"), true)? {
        xml.push(Xml::val("w:spacing", spacing));
    }
    if let Some(scale) = whole_or_text(get("scale"))? {
        xml.push(Xml::val("w:w", scale));
    }
    if let Some(kern) = sized(get("kern"), false)? {
        xml.push(Xml::val("w:kern", kern));
    }
    if let Some(position) = get("position").when() {
        xml.push(Xml::new("w:position").maybe("w:val", position.shown()));
    }
    if let Some(size) = sized(get("size"), false)? {
        xml.push(Xml::val("w:sz", size));
    }
    let complex = if matches!(get("sizeComplexScript"), RustTsWord::Null | RustTsWord::Bool(true)) { get("size") } else { get("sizeComplexScript") };
    if let Some(size) = complex.when() {
        xml.extend(sized(size, false)?.map(|size| Xml::val("w:szCs", size)));
    }
    if let Some(color) = get("highlight").when() {
        xml.push(Xml::new("w:highlight").maybe("w:val", color.shown()));
    }
    if let Some(line) = get("underline").when() {
        xml.push(colored(Xml::val("w:u", line.get("type").shown().unwrap_or_else(|| String::from("single"))), COLOR, line.get("color"))?);
    }
    if let Some(effect) = get("effect").when() {
        xml.push(Xml::new("w:effect").maybe("w:val", effect.shown()));
    }
    if let Some(options) = get("border").when() {
        xml.push(border("w:bdr", options)?);
    }
    if let Some(options) = get("shading").when() {
        xml.push(shading(options)?);
    }
    let (sub, sup) = (get("subScript"), get("superScript"));
    if sub.truthy() {
        xml.push(Xml::val("w:vertAlign", "subscript"));
    }
    if sup.truthy() {
        xml.push(Xml::val("w:vertAlign", "superscript"));
    }
    if !sub.truthy() && !sup.truthy() && (sub.given().is_some() || sup.given().is_some()) {
        xml.push(Xml::val("w:vertAlign", "baseline"));
    }
    xml.extend(on_off("w:rtl", get("rightToLeft")));
    xml.extend(on_off("w:cs", get("complexScript")));
    if let Some(mark) = get("emphasisMark").when() {
        xml.push(Xml::val("w:em", mark.get("type").shown().unwrap_or_else(|| String::from("dot"))));
    }
    if let Some(language) = get("language").when() {
        xml.push(Xml::new("w:lang").maybe("w:val", language.get("value").shown()).maybe("w:eastAsia", language.get("eastAsia").shown()).maybe("w:bidi", language.get("bidirectional").shown()));
    }
    xml.extend(on_off("w:specVanish", get("specVanish")));
    xml.extend(on_off("w:oMath", get("math")));
    Ok(xml)
}
`;

export const wordText = VALUES + WORD_LAYOUT + WORD_PARTS;
