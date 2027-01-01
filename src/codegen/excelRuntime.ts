// The Rust code of the Excel workbooks (excel.ts): rust_ts/excel.rs.
//
// A workbook is a model in memory, which the sheets, rows, columns and cells of the program share: they are
// handles, cheap to clone, as the objects of exceljs. The file is written from this model, with the zip crate.

import { MOVES, NAMES, NAMES_READER } from "./excelMoves.js";
import { TABLES, TABLES_READER, TABLE_CALLS } from "./excelTables.js";
import { CHARTS, CHARTS_READER, CHART_CALLS } from "./excelCharts.js";
import { PIVOTS, PIVOTS_READER, PIVOT_CALLS } from "./excelPivots.js";
import { PARTS, PARTS_READER, PROTECT } from "./excelParts.js";
import { DATE_READ, FILE_READER, STYLE_READER, VALUE_READER } from "./excelReader.js";

/** The model and its rules: those of exceljs for the styles, the columns, the keys and the merged cells. */
const MODEL = String.raw`use super::error::RustTsError;
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};
use std::fmt::Write as _;
use std::sync::{Arc, Mutex, MutexGuard};

/// The value of a cell.
#[derive(Clone, Debug)]
#[allow(dead_code)]
pub enum RustTsCellValue {
    Number(f64),
    Text(String),
    Bool(bool),
    /// The days since 1899-12-30, as Excel counts them.
    Date(f64),
    Formula(Box<(String, Option<RustTsCellValue>)>),
    /// The text, the address and the tooltip.
    Link(Box<(String, String, Option<String>)>),
    /// The texts, each with the XML of its font.
    Rich(Vec<(String, String)>),
    Error(String),
    /// A cell of a merged range, but its first one: the row and the column of that one.
    #[doc(hidden)]
    Merged(u32, u32),
    /// The value of an empty cell, when the program reads it: null in JavaScript.
    Empty,
}

#[allow(dead_code)]
impl RustTsCellValue {
    pub fn formula(formula: &str) -> Self {
        Self::Formula(Box::new((formula.trim_start_matches('=').to_string(), None)))
    }

    pub fn formula_with(formula: &str, result: &dyn RustTsCellData) -> Self {
        Self::Formula(Box::new((formula.trim_start_matches('=').to_string(), result.cell())))
    }

    pub fn link(text: &str, address: &str, tooltip: Option<&str>) -> Self {
        Self::Link(Box::new((text.to_string(), address.to_string(), tooltip.map(str::to_string))))
    }

    pub fn rich(texts: impl serde::Serialize) -> Self {
        let Value::Array(texts) = json(texts) else { return Self::Rich(Vec::new()) };
        Self::Rich(texts.iter().map(|t| (text_of(t, "text"), t.get("font").filter(|f| !f.is_null()).map_or(String::new(), |f| font_xml(f, "rPr", "rFont")))).collect())
    }

    pub fn error(error: &str) -> Self {
        Self::Error(error.to_string())
    }
}

/// A value that a cell can hold; an undefined one gives nothing.
pub trait RustTsCellData {
    fn cell(&self) -> Option<RustTsCellValue>;
}

macro_rules! number_cells {
    ($($number:ty)*) => {$(impl RustTsCellData for $number {
        fn cell(&self) -> Option<RustTsCellValue> {
            Some(RustTsCellValue::Number(*self as f64))
        }
    })*};
}
number_cells!(i8 i16 i32 i64 isize u8 u16 u32 u64 usize f32 f64);

impl RustTsCellData for bool {
    fn cell(&self) -> Option<RustTsCellValue> {
        Some(RustTsCellValue::Bool(*self))
    }
}

impl RustTsCellData for str {
    fn cell(&self) -> Option<RustTsCellValue> {
        Some(RustTsCellValue::Text(self.to_string()))
    }
}

impl RustTsCellData for String {
    fn cell(&self) -> Option<RustTsCellValue> {
        Some(RustTsCellValue::Text(self.clone()))
    }
}

impl RustTsCellData for RustTsCellValue {
    fn cell(&self) -> Option<RustTsCellValue> {
        if let Self::Empty = self { None } else { Some(self.clone()) }
    }
}

impl<T: RustTsCellData> RustTsCellData for Option<T> {
    fn cell(&self) -> Option<RustTsCellValue> {
        self.as_ref()?.cell()
    }
}

impl<T: RustTsCellData + ?Sized> RustTsCellData for &T {
    fn cell(&self) -> Option<RustTsCellValue> {
        (**self).cell()
    }
}
/*DATES*/
/// The styles of a cell, a row or a column: the number of each part in the book, 0 when it has none.
#[derive(Clone, Copy, Default, PartialEq, Eq, Hash)]
struct Style {
    parts: [u32; 6],
}

const NUMBER_FORMAT: usize = 0;
const FONT: usize = 1;
const ALIGNMENT: usize = 2;
const BORDER: usize = 3;
const FILL: usize = 4;
const PROTECTION: usize = 5;
const PARTS: [&str; 6] = ["numFmt", "font", "alignment", "border", "fill", "protection"];

impl Style {
    /// The style of a new cell: each part comes from the row, else from the column.
    fn or(self, other: Style) -> Style {
        Style { parts: std::array::from_fn(|i| if self.parts[i] == 0 { other.parts[i] } else { self.parts[i] }) }
    }
}

/// The distinct texts of one part of the styles.
#[derive(Default)]
struct Texts {
    list: Vec<String>,
    found: HashMap<String, u32>,
}

impl Texts {
    /// The number of a text, from 1.
    fn number(&mut self, text: String) -> u32 {
        if let Some(number) = self.found.get(&text) {
            return *number;
        }
        self.list.push(text.clone());
        let number = self.list.len() as u32;
        self.found.insert(text, number);
        number
    }
}

#[derive(Clone)]
struct Cell {
    value: Option<RustTsCellValue>,
    style: Style,
}

#[derive(Default)]
struct Row {
    height: Option<f64>,
    hidden: bool,
    outline: u32,
    style: Style,
    cells: Vec<Option<Cell>>,
}

impl Row {
    fn has_values(&self) -> bool {
        self.cells.iter().flatten().any(|c| c.value.is_some())
    }
}

#[derive(Clone, Default)]
struct Column {
    header: bool,
    key: Option<String>,
    width: Option<f64>,
    hidden: bool,
    outline: u32,
    style: Style,
}

const COLUMN_WIDTH: f64 = 9.0;

impl Column {
    fn is_default(&self) -> bool {
        self.width.map_or(true, |w| w == COLUMN_WIDTH) && !self.hidden && self.outline == 0 && self.style == Style::default()
    }
}

/// Top, left, bottom, right: from 1.
type Area = [u32; 4];

#[derive(Default)]
struct Sheet {
    id: u32,
    name: String,
    state: String,
    rows: BTreeMap<u32, Row>,
    columns: Vec<Column>,
    keys: HashMap<String, u32>,
    merges: Vec<Area>,
    properties: serde_json::Map<String, Value>,
    page: serde_json::Map<String, Value>,
    header_footer: serde_json::Map<String, Value>,
    views: Vec<Value>,
    filter: Option<String>,
    /// By column, then row.
    validations: BTreeMap<(u32, u32), Arc<Value>>,
    formats: Vec<Value>,
    breaks: Vec<(u32, u32, u32)>,
/*PARTS{*/    parts: Parts,
/*}PARTS*/}

struct Book {
    sheets: Vec<Sheet>,
    texts: [Texts; 6],
    properties: BTreeMap<&'static str, String>,
    views: Vec<Value>,
    date1904: bool,
    calculate: bool,
    /// The colors and the fonts of a file that was read.
    theme: Option<String>,
/*PARTS{*/    media: Vec<Media>,
    names: Vec<Name>,
/*}PARTS*/}

fn json(value: impl serde::Serialize) -> Value {
    serde_json::to_value(value).unwrap_or(Value::Null)
}

fn object(value: Value) -> serde_json::Map<String, Value> {
    match value {
        Value::Object(fields) => fields,
        _ => serde_json::Map::new(),
    }
}

fn list(value: Value) -> Vec<Value> {
    match value {
        Value::Array(items) => items,
        _ => Vec::new(),
    }
}

fn text_of(value: &Value, key: &str) -> String {
    match value.get(key) {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(text)) => text.clone(),
        Some(other) => other.to_string(),
    }
}

fn number_of(value: &Value, key: &str) -> Option<f64> {
    value.get(key).and_then(Value::as_f64)
}

fn flag_of(value: &Value, key: &str) -> Option<bool> {
    value.get(key).and_then(Value::as_bool)
}

fn failure(message: String) -> RustTsError {
    let report = format!("error: {message}");
    RustTsError::exit("Error", message, report)
}

const LAST_ROW: u32 = 1_048_576;
const LAST_COLUMN: u32 = 16_384;

fn row_number(row: i64) -> Result<u32, RustTsError> {
    u32::try_from(row).ok().filter(|r| (1..=LAST_ROW).contains(r)).ok_or_else(|| failure(format!("{row} is out of bounds. Excel supports rows from 1 to {LAST_ROW}")))
}

fn column_number(column: i64) -> Result<u32, RustTsError> {
    u32::try_from(column).ok().filter(|c| (1..=LAST_COLUMN).contains(c)).ok_or_else(|| failure(format!("{column} is out of bounds. Excel supports columns from 1 to {LAST_COLUMN}")))
}

fn letters(mut column: u32) -> String {
    let mut text = Vec::new();
    while column > 0 {
        text.push(b'A' + ((column - 1) % 26) as u8);
        column = (column - 1) / 26;
    }
    text.reverse();
    String::from_utf8(text).unwrap_or_default()
}

fn address(row: u32, column: u32) -> String {
    format!("{}{row}", letters(column))
}

/// "B" → 2
fn column_of(text: &str) -> Result<u32, RustTsError> {
    if text.len() > 3 {
        return Err(failure(format!("Out of bounds. Excel supports columns from 1 to {LAST_COLUMN}")));
    }
    let number = if text.is_empty() || !text.bytes().all(|b| b.is_ascii_uppercase()) { 0 } else { text.bytes().fold(0, |n, b| n * 26 + u32::from(b - b'A') + 1) };
    if (1..=LAST_COLUMN).contains(&number) { Ok(number) } else { Err(failure(format!("Out of bounds. Invalid column letter: {text}"))) }
}

/// "B3" or "$B$3" → (3, 2)
fn place_of(text: &str) -> Result<(u32, u32), RustTsError> {
    let plain = text.replace('$', "");
    let split = plain.find(|c: char| c.is_ascii_digit()).unwrap_or(plain.len());
    let (column, row) = plain.split_at(split);
    let invalid = || failure(format!("Invalid Address: {text}"));
    if column.is_empty() || !column.bytes().all(|b| b.is_ascii_uppercase()) {
        return Err(invalid());
    }
    let column = column_of(column)?;
    Ok((row_number(row.parse().map_err(|_| invalid())?)?, column))
}

/// "A1:C3", or one cell.
fn area_of(text: &str) -> Result<Area, RustTsError> {
    let (from, to) = text.split_once(':').unwrap_or((text, text));
    let ((top, left), (bottom, right)) = (place_of(from)?, place_of(to)?);
    Ok([top.min(bottom), left.min(right), top.max(bottom), left.max(right)])
}

fn range(area: Area) -> String {
    format!("{}:{}", address(area[0], area[1]), address(area[2], area[3]))
}

impl Sheet {
    fn row(&mut self, row: u32) -> &mut Row {
        self.rows.entry(row).or_default()
    }

    fn last_row(&self) -> u32 {
        self.rows.last_key_value().map_or(0, |(row, _)| *row)
    }

    fn column(&mut self, column: u32) -> &mut Column {
        if self.columns.len() < column as usize {
            self.columns.resize_with(column as usize, Column::default);
        }
        &mut self.columns[column as usize - 1]
    }

    /// The cell, created with the style of its row and of its column.
    fn cell(&mut self, row: u32, column: u32) -> &mut Cell {
        let outer = self.column(column).style;
        let row = self.rows.entry(row).or_default();
        if row.cells.len() < column as usize {
            row.cells.resize_with(column as usize, || None);
        }
        let style = row.style;
        row.cells[column as usize - 1].get_or_insert_with(|| Cell { value: None, style: style.or(outer) })
    }

    fn found(&self, row: u32, column: u32) -> Option<&Cell> {
        self.rows.get(&row)?.cells.get(column as usize - 1)?.as_ref()
    }

    /// The first cell of the merged range of a cell, or the cell itself.
    fn master(&self, row: u32, column: u32) -> (u32, u32) {
        match self.found(row, column) {
            Some(Cell { value: Some(RustTsCellValue::Merged(row, column)), .. }) => (*row, *column),
            _ => (row, column),
        }
    }

    fn set_value(&mut self, row: u32, column: u32, value: Option<RustTsCellValue>) {
        let (row, column) = self.master(row, column);
        self.cell(row, column).value = value;
    }

    /// The cells of a merged range have one style.
    fn set_part(&mut self, row: u32, column: u32, part: usize, number: u32) {
        let inside = |m: &&Area| (m[0]..=m[2]).contains(&row) && (m[1]..=m[3]).contains(&column);
        let [top, left, bottom, right] = self.merges.iter().find(inside).copied().unwrap_or([row, column, row, column]);
        for r in top..=bottom {
            for c in left..=right {
                self.cell(r, c).style.parts[part] = number;
            }
        }
    }

    /// The rows that have a value, or all of them.
    fn filled(&self, empty: bool) -> Vec<u32> {
        if empty {
            return (1..=self.last_row()).collect();
        }
        self.rows.iter().filter(|(_, r)| r.has_values()).map(|(row, _)| *row).collect()
    }

    fn unmerge(&mut self, area: Area) {
        let crosses = |m: &Area| m[0] <= area[2] && m[2] >= area[0] && m[1] <= area[3] && m[3] >= area[1];
        let (removed, kept) = std::mem::take(&mut self.merges).into_iter().partition(crosses);
        self.merges = kept;
        let removed: Vec<Area> = removed;
        for [top, left, bottom, right] in removed {
            for r in top..=bottom {
                for c in left..=right {
                    if (r, c) != (top, left) {
                        let style = self.row(r).style.or(self.column(c).style);
                        *self.cell(r, c) = Cell { value: None, style };
                    }
                }
            }
        }
    }
}

impl Book {
    fn empty() -> Book {
        Book { sheets: Vec::new(), texts: Default::default(), properties: BTreeMap::new(), views: Vec::new(), date1904: false, calculate: false, theme: None/*PARTS{*/, media: Vec::new(), names: Vec::new()/*}PARTS*/ }
    }

    fn sheet(&mut self, id: u32) -> &mut Sheet {
        let at = self.sheets.iter().position(|s| s.id == id).expect("the worksheet was removed from its workbook");
        &mut self.sheets[at]
    }

    /// The number of one part of a style.
    fn part(&mut self, part: usize, value: &Value) -> u32 {
        let text = match (part, value) {
            (_, Value::Null) => return 0,
            (NUMBER_FORMAT, Value::String(format)) if format.is_empty() => return 0,
            (NUMBER_FORMAT, Value::String(format)) => format.clone(),
            (FONT, _) => font_xml(value, "font", "name"),
            (ALIGNMENT, _) => alignment_xml(value),
            (BORDER, _) => border_xml(value),
            (FILL, _) => fill_xml(value),
            _ => protection_xml(value),
        };
        self.texts[part].number(text)
    }

    fn style(&mut self, value: &Value) -> Style {
        Style { parts: std::array::from_fn(|i| value.get(PARTS[i]).map_or(0, |v| self.part(i, v))) }
    }

    fn check_name(&self, name: &str, id: u32) -> Result<String, RustTsError> {
        if name.is_empty() {
            return Err(failure(String::from("The name can't be empty.")));
        }
        if name == "History" {
            return Err(failure(String::from("The name \"History\" is protected. Please use a different name.")));
        }
        if name.contains(['*', '?', ':', '/', '\\', '[', ']']) {
            return Err(failure(format!("Worksheet name {name} cannot include any of the following characters: * ? : \\ / [ ]")));
        }
        if name.starts_with('\'') || name.ends_with('\'') {
            return Err(failure(format!("The first or last character of worksheet name cannot be a single quotation mark: {name}")));
        }
        let mut units = 0;
        let short: String = name.chars().take_while(|c| { units += c.len_utf16(); units <= 31 }).collect();
        if short.len() < name.len() {
            eprintln!("Worksheet name {name} exceeds 31 chars. This will be truncated");
        }
        if self.sheets.iter().any(|s| s.id != id && s.name.to_lowercase() == short.to_lowercase()) {
            return Err(failure(format!("Worksheet name already exists: {short}")));
        }
        Ok(short)
    }
}
`;

/** The handles of the program. Each method that can fail has a try_ form, for a try of the program. */
const HANDLES = String.raw`
/// new ExcelJS.Workbook()
#[derive(Clone)]
pub struct RustTsWorkbook {
    book: Arc<Mutex<Book>>,
}

impl std::fmt::Debug for RustTsWorkbook {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Workbook")
    }
}

#[allow(dead_code)]
impl RustTsWorkbook {
    #[allow(clippy::new_without_default)]
    pub fn new() -> Self {
        Self { book: Arc::new(Mutex::new(Book::empty())) }
    }

    fn open(&self) -> MutexGuard<'_, Book> {
        self.book.lock().unwrap_or_else(|broken| broken.into_inner())
    }

    fn at(&self, id: u32) -> RustTsWorksheet {
        RustTsWorksheet { book: self.clone(), id }
    }

    pub fn try_add_worksheet(&self, name: Option<&str>, options: Option<Value>) -> Result<RustTsWorksheet, RustTsError> {
        let mut book = self.open();
        let id = (1..).find(|id| book.sheets.iter().all(|s| s.id != *id)).unwrap_or(1);
        let name = book.check_name(&name.map_or_else(|| format!("sheet{id}"), str::to_string), id)?;
        let mut options = object(options.unwrap_or(Value::Null));
        let mut page = object(options.remove("pageSetup").unwrap_or(Value::Null));
        let given = |key: &str| page.get(key).and_then(Value::as_f64).map_or(false, |n| n != 0.0);
        if !page.contains_key("fitToPage") && (given("fitToWidth") || given("fitToHeight")) && !given("scale") {
            page.insert(String::from("fitToPage"), Value::Bool(true));
        }
        book.sheets.push(Sheet {
            id,
            name,
            state: options.get("state").and_then(Value::as_str).unwrap_or("").to_string(),
            page,
            properties: object(options.remove("properties").unwrap_or(Value::Null)),
            header_footer: object(options.remove("headerFooter").unwrap_or(Value::Null)),
            views: list(options.remove("views").unwrap_or(Value::Null)),
            ..Sheet::default()
        });
        Ok(self.at(id))
    }

    pub fn add_worksheet(&self, name: Option<&str>, options: Option<Value>) -> RustTsWorksheet {
        self.try_add_worksheet(name, options).unwrap_or_else(|error| error.uncaught())
    }

    pub fn worksheet(&self, name: &str) -> Option<RustTsWorksheet> {
        let id = self.open().sheets.iter().find(|s| s.name == name)?.id;
        Some(self.at(id))
    }

    pub fn worksheet_at(&self, id: i64) -> Option<RustTsWorksheet> {
        let id = self.open().sheets.iter().find(|s| i64::from(s.id) == id)?.id;
        Some(self.at(id))
    }

    pub fn worksheets(&self) -> Vec<RustTsWorksheet> {
        let ids: Vec<u32> = self.open().sheets.iter().map(|s| s.id).collect();
        ids.into_iter().map(|id| self.at(id)).collect()
    }

    pub fn each_sheet(&self) -> Vec<(RustTsWorksheet, i32)> {
        self.worksheets().into_iter().map(|s| { let id = s.id(); (s, id) }).collect()
    }

    pub fn remove_worksheet(&self, name: &str) {
        self.open().sheets.retain(|s| s.name != name);
    }

    pub fn remove_worksheet_at(&self, id: i64) {
        self.open().sheets.retain(|s| i64::from(s.id) != id);
    }

    pub fn property(&self, name: &str) -> String {
        self.open().properties.get(name).cloned().unwrap_or_default()
    }

    pub fn set_property(&self, name: &'static str, value: &str) {
        self.open().properties.insert(name, value.to_string());
    }

    pub fn set_date1904(&self, value: bool) {
        self.open().date1904 = value;
    }

    pub fn set_full_calc_on_load(&self, value: bool) {
        self.open().calculate = value;
    }

    pub fn set_views(&self, views: impl serde::Serialize) {
        self.open().views = list(json(views));
    }

    /// The bytes of the .xlsx file.
    pub fn write_buffer(&self) -> Vec<u8> {
        package(&self.open())
    }
}

#[derive(Clone, Debug)]
pub struct RustTsWorksheet {
    book: RustTsWorkbook,
    id: u32,
}

#[allow(dead_code)]
impl RustTsWorksheet {
    fn with<T>(&self, action: impl FnOnce(&mut Sheet) -> T) -> T {
        action(self.book.open().sheet(self.id))
    }

    fn row_at(&self, row: u32) -> RustTsRow {
        RustTsRow { sheet: self.clone(), row }
    }

    fn cell_at(&self, row: u32, column: u32) -> RustTsCell {
        self.with(|s| { s.cell(row, column); });
        RustTsCell { sheet: self.clone(), row, column }
    }

    pub fn id(&self) -> i32 {
        self.id as i32
    }

    pub fn name(&self) -> String {
        self.with(|s| s.name.clone())
    }

    pub fn try_set_name(&self, name: &str) -> Result<(), RustTsError> {
        let mut book = self.book.open();
        let name = book.check_name(name, self.id)?;
        book.sheet(self.id).name = name;
        Ok(())
    }

    pub fn set_name(&self, name: &str) {
        self.try_set_name(name).unwrap_or_else(|error| error.uncaught())
    }

    pub fn state(&self) -> String {
        self.with(|s| if s.state.is_empty() { String::from("visible") } else { s.state.clone() })
    }

    pub fn set_state(&self, state: &str) {
        self.with(|s| s.state = state.to_string());
    }

    pub fn row_count(&self) -> i32 {
        self.with(|s| s.last_row()) as i32
    }

    pub fn actual_row_count(&self) -> i32 {
        self.with(|s| s.filled(false).len()) as i32
    }

    pub fn column_count(&self) -> i32 {
        self.with(|s| s.rows.values().filter(|r| r.has_values()).map(|r| r.cells.len()).max().unwrap_or(0)) as i32
    }

    pub fn actual_column_count(&self) -> i32 {
        self.with(|s| {
            let columns: std::collections::HashSet<usize> = s.rows.values().flat_map(|r| r.cells.iter().enumerate().filter(|(_, c)| c.as_ref().map_or(false, |c| c.value.is_some())).map(|(i, _)| i)).collect();
            columns.len() as i32
        })
    }

    pub fn has_merges(&self) -> bool {
        self.with(|s| !s.merges.is_empty())
    }

    pub fn last_row(&self) -> Option<RustTsRow> {
        let row = self.with(|s| s.last_row());
        (row > 0).then(|| self.row_at(row))
    }

    pub fn try_row(&self, row: i32) -> Result<RustTsRow, RustTsError> {
        let row = row_number(i64::from(row))?;
        self.with(|s| { s.row(row); });
        Ok(self.row_at(row))
    }

    pub fn row(&self, row: i32) -> RustTsRow {
        self.try_row(row).unwrap_or_else(|error| error.uncaught())
    }

    pub fn find_row(&self, row: i32) -> Option<RustTsRow> {
        let row = u32::try_from(row).ok()?;
        self.with(|s| s.rows.contains_key(&row)).then(|| self.row_at(row))
    }

    pub fn try_rows(&self, start: i32, length: i32) -> Result<Option<Vec<RustTsRow>>, RustTsError> {
        if length < 1 {
            return Ok(None);
        }
        (start..start.saturating_add(length)).map(|row| self.try_row(row)).collect::<Result<Vec<_>, _>>().map(Some)
    }

    pub fn rows(&self, start: i32, length: i32) -> Option<Vec<RustTsRow>> {
        self.try_rows(start, length).unwrap_or_else(|error| error.uncaught())
    }

    pub fn each_row(&self, include_empty: bool) -> Vec<(RustTsRow, i32)> {
        let rows = self.with(|s| {
            let rows = s.filled(include_empty);
            if include_empty {
                rows.iter().for_each(|row| { s.row(*row); });
            }
            rows
        });
        rows.into_iter().map(|row| (self.row_at(row), row as i32)).collect()
    }

    pub fn try_column(&self, name: &str) -> Result<RustTsColumn, RustTsError> {
        let column = self.with(|s| match s.keys.get(name) {
            Some(column) => Ok(*column),
            None => column_of(name),
        })?;
        self.try_column_at(column as i32)
    }

    pub fn column(&self, name: &str) -> RustTsColumn {
        self.try_column(name).unwrap_or_else(|error| error.uncaught())
    }

    pub fn try_column_at(&self, column: i32) -> Result<RustTsColumn, RustTsError> {
        let column = column_number(i64::from(column))?;
        self.with(|s| { s.column(column); });
        Ok(RustTsColumn { sheet: self.clone(), column })
    }

    pub fn column_at(&self, column: i32) -> RustTsColumn {
        self.try_column_at(column).unwrap_or_else(|error| error.uncaught())
    }

    pub fn columns(&self) -> Vec<RustTsColumn> {
        let count = self.with(|s| s.columns.len() as u32);
        (1..=count).map(|column| RustTsColumn { sheet: self.clone(), column }).collect()
    }

    /// sheet.columns = [{ header, key, width, style }]: the headers are the first row.
    pub fn set_columns(&self, columns: impl serde::Serialize) {
        let columns = list(json(columns));
        let mut book = self.book.open();
        let styles: Vec<Style> = columns.iter().map(|c| c.get("style").map_or(Style::default(), |s| book.style(s))).collect();
        let sheet = book.sheet(self.id);
        sheet.columns.clear();
        for ((given, style), number) in columns.iter().zip(styles).zip(1u32..) {
            let key = given.get("key").and_then(Value::as_str).filter(|k| !k.is_empty());
            if let Some(key) = key {
                sheet.keys.insert(key.to_string(), number);
            }
            let header = given.get("header").filter(|h| !h.is_null());
            *sheet.column(number) = Column {
                header: header.is_some(),
                key: key.map(str::to_string),
                width: Some(number_of(given, "width").unwrap_or(COLUMN_WIDTH)),
                hidden: flag_of(given, "hidden").unwrap_or(false),
                outline: number_of(given, "outlineLevel").unwrap_or(0.0) as u32,
                style,
            };
            if let Some(header) = header {
                set_header(sheet, number, header);
            }
        }
    }

    pub fn try_cell(&self, place: &str) -> Result<RustTsCell, RustTsError> {
        let (row, column) = place_of(place)?;
        Ok(self.cell_at(row, column))
    }

    pub fn cell(&self, place: &str) -> RustTsCell {
        self.try_cell(place).unwrap_or_else(|error| error.uncaught())
    }

    pub fn try_cell_at_place(&self, row: i32, column: i32) -> Result<RustTsCell, RustTsError> {
        Ok(self.cell_at(row_number(i64::from(row))?, column_number(i64::from(column))?))
    }

    pub fn cell_at_place(&self, row: i32, column: i32) -> RustTsCell {
        self.try_cell_at_place(row, column).unwrap_or_else(|error| error.uncaught())
    }

    fn next_row(&self) -> RustTsRow {
        let row = self.with(|s| s.last_row()) + 1;
        if row > LAST_ROW {
            failure(format!("{row} is out of bounds. Excel supports rows from 1 to {LAST_ROW}")).uncaught();
        }
        self.row_at(row)
    }

    /// sheet.addRow([a, b]): an undefined value leaves its cell empty.
    pub fn add_row(&self, cells: &[&dyn RustTsCellData]) -> RustTsRow {
        self.add_cells(rust_ts_cells(cells))
    }

    pub fn add_cells(&self, cells: Vec<Option<RustTsCellValue>>) -> RustTsRow {
        let row = self.next_row();
        row.fill_cells(cells);
        row
    }

    /// sheet.addRow({ name: a }): the keys are those of the columns.
    pub fn add_keyed_row(&self, cells: &[(&str, &dyn RustTsCellData)]) -> RustTsRow {
        let row = self.next_row();
        row.fill_keys(cells);
        row
    }

    fn merge(&self, area: Area) -> Result<(), RustTsError> {
        self.with(|s| {
            if s.merges.iter().any(|m| m[0] <= area[2] && m[2] >= area[0] && m[1] <= area[3] && m[3] >= area[1]) {
                return Err(failure(String::from("Cannot merge already merged cells")));
            }
            let [top, left, bottom, right] = area;
            let style = s.cell(top, left).style;
            for r in top..=bottom {
                for c in left..=right {
                    if (r, c) != (top, left) {
                        *s.cell(r, c) = Cell { value: Some(RustTsCellValue::Merged(top, left)), style };
                    }
                }
            }
            s.merges.push(area);
            Ok(())
        })
    }

    pub fn try_merge_cells(&self, range: &str) -> Result<(), RustTsError> {
        self.merge(area_of(range)?)
    }

    pub fn merge_cells(&self, range: &str) {
        self.try_merge_cells(range).unwrap_or_else(|error| error.uncaught())
    }

    pub fn try_merge_area(&self, top: i32, left: i32, bottom: i32, right: i32) -> Result<(), RustTsError> {
        let (a, b) = (row_number(i64::from(top))?, row_number(i64::from(bottom))?);
        let (c, d) = (column_number(i64::from(left))?, column_number(i64::from(right))?);
        self.merge([a.min(b), c.min(d), a.max(b), c.max(d)])
    }

    pub fn merge_area(&self, top: i32, left: i32, bottom: i32, right: i32) {
        self.try_merge_area(top, left, bottom, right).unwrap_or_else(|error| error.uncaught())
    }

    pub fn try_unmerge_cells(&self, range: &str) -> Result<(), RustTsError> {
        let area = area_of(range)?;
        self.with(|s| s.unmerge(area));
        Ok(())
    }

    pub fn unmerge_cells(&self, range: &str) {
        self.try_unmerge_cells(range).unwrap_or_else(|error| error.uncaught())
    }

    pub fn set_auto_filter(&self, range: impl serde::Serialize) {
        let place = |v: &Value| match v {
            Value::String(text) => text.clone(),
            v => address(number_of(v, "row").unwrap_or(1.0) as u32, number_of(v, "column").unwrap_or(1.0) as u32),
        };
        let filter = match json(range) {
            Value::Null => None,
            Value::String(text) => Some(text),
            v => Some(format!("{}:{}", place(&v["from"]), place(&v["to"]))),
        };
        self.with(|s| s.filter = filter);
    }

    pub fn set_views(&self, views: impl serde::Serialize) {
        let views = list(json(views));
        self.with(|s| s.views = views);
    }

    pub fn set_page_setup(&self, page: impl serde::Serialize) {
        let page = object(json(page));
        self.with(|s| s.page = page);
    }

    pub fn set_page_option(&self, name: &str, value: impl serde::Serialize) {
        let value = json(value);
        self.with(|s| s.page.insert(name.to_string(), value));
    }

    pub fn set_header_footer(&self, value: impl serde::Serialize) {
        let value = object(json(value));
        self.with(|s| s.header_footer = value);
    }

    pub fn set_header_footer_option(&self, name: &str, value: impl serde::Serialize) {
        let value = json(value);
        self.with(|s| s.header_footer.insert(name.to_string(), value));
    }

    pub fn set_property(&self, name: &str, value: impl serde::Serialize) {
        let value = json(value);
        self.with(|s| s.properties.insert(name.to_string(), value));
    }

    pub fn add_conditional_formatting(&self, format: impl serde::Serialize) {
        let format = json(format);
        self.with(|s| s.formats.push(format));
    }
}

/// The header of a column: one text, or one for each of the first rows.
fn set_header(sheet: &mut Sheet, column: u32, header: &Value) {
    let texts = match header {
        Value::Array(texts) => texts.iter().collect(),
        text => vec![text],
    };
    for (text, row) in texts.into_iter().zip(1u32..) {
        sheet.set_value(row, column, text.as_str().map(|t| RustTsCellValue::Text(t.to_string())));
    }
}

/// The values of a row, in the order of its columns.
pub fn rust_ts_cells(cells: &[&dyn RustTsCellData]) -> Vec<Option<RustTsCellValue>> {
    cells.iter().map(|c| c.cell()).collect()
}

#[allow(dead_code)]
pub fn rust_ts_cell_list<T: RustTsCellData>(cells: &[T]) -> Vec<Option<RustTsCellValue>> {
    cells.iter().map(|c| c.cell()).collect()
}

#[derive(Clone, Debug)]
pub struct RustTsRow {
    sheet: RustTsWorksheet,
    row: u32,
}

#[allow(dead_code)]
impl RustTsRow {
    fn with<T>(&self, action: impl FnOnce(&mut Row) -> T) -> T {
        self.sheet.with(|s| action(s.row(self.row)))
    }

    fn fill_cells(&self, cells: Vec<Option<RustTsCellValue>>) {
        self.sheet.with(|s| {
            s.row(self.row).cells = Vec::with_capacity(cells.len());
            for (value, column) in cells.into_iter().zip(1u32..=LAST_COLUMN) {
                if value.is_some() {
                    s.cell(self.row, column).value = value;
                }
            }
        });
    }

    fn fill_keys(&self, cells: &[(&str, &dyn RustTsCellData)]) {
        let cells: Vec<_> = cells.iter().map(|(key, value)| (*key, value.cell())).collect();
        self.sheet.with(|s| {
            s.row(self.row).cells.clear();
            for (key, value) in cells {
                if let (Some(column), Some(value)) = (s.keys.get(key).copied(), value) {
                    s.cell(self.row, column).value = Some(value);
                }
            }
        });
    }

    pub fn set_values(&self, cells: &[&dyn RustTsCellData]) {
        self.fill_cells(rust_ts_cells(cells));
    }

    pub fn set_cells(&self, cells: Vec<Option<RustTsCellValue>>) {
        self.fill_cells(cells);
    }

    pub fn set_keyed_values(&self, cells: &[(&str, &dyn RustTsCellData)]) {
        self.fill_keys(cells);
    }

    pub fn number(&self) -> i32 {
        self.row as i32
    }

    pub fn cell_count(&self) -> i32 {
        self.with(|r| r.cells.len()) as i32
    }

    pub fn actual_cell_count(&self) -> i32 {
        self.with(|r| r.cells.iter().flatten().filter(|c| c.value.is_some()).count()) as i32
    }

    pub fn has_values(&self) -> bool {
        self.with(|r| r.has_values())
    }

    pub fn height(&self) -> Option<f64> {
        self.with(|r| r.height)
    }

    pub fn set_height(&self, height: f64) {
        self.with(|r| r.height = Some(height));
    }

    pub fn hidden(&self) -> bool {
        self.with(|r| r.hidden)
    }

    pub fn set_hidden(&self, hidden: bool) {
        self.with(|r| r.hidden = hidden);
    }

    pub fn outline_level(&self) -> i32 {
        self.with(|r| r.outline) as i32
    }

    pub fn set_outline_level(&self, level: i32) {
        self.with(|r| r.outline = level.max(0) as u32);
    }

    /// The name is a key of the columns, or letters.
    pub fn try_cell(&self, name: &str) -> Result<RustTsCell, RustTsError> {
        let column = self.sheet.with(|s| match s.keys.get(name) {
            Some(column) => Ok(*column),
            None => column_of(name),
        })?;
        Ok(self.sheet.cell_at(self.row, column))
    }

    pub fn cell(&self, name: &str) -> RustTsCell {
        self.try_cell(name).unwrap_or_else(|error| error.uncaught())
    }

    pub fn try_cell_at(&self, column: i32) -> Result<RustTsCell, RustTsError> {
        Ok(self.sheet.cell_at(self.row, column_number(i64::from(column))?))
    }

    pub fn cell_at(&self, column: i32) -> RustTsCell {
        self.try_cell_at(column).unwrap_or_else(|error| error.uncaught())
    }

    pub fn each_cell(&self, include_empty: bool) -> Vec<(RustTsCell, i32)> {
        let columns: Vec<u32> = self.with(|r| r.cells.iter().zip(1u32..).filter(|(c, _)| include_empty || c.as_ref().map_or(false, |c| c.value.is_some())).map(|(_, column)| column).collect());
        columns.into_iter().map(|column| (self.sheet.cell_at(self.row, column), column as i32)).collect()
    }

    fn set_part(&self, part: usize, value: impl serde::Serialize) {
        let value = json(value);
        let mut book = self.sheet.book.open();
        let number = book.part(part, &value);
        let sheet = book.sheet(self.sheet.id);
        sheet.row(self.row).style.parts[part] = number;
        for column in 1..=sheet.row(self.row).cells.len() as u32 {
            if sheet.found(self.row, column).is_some() {
                sheet.set_part(self.row, column, part, number);
            }
        }
    }

    /// The rows of exceljs are written with the workbook.
    pub fn commit(&self) {}

    pub fn add_page_break(&self, left: i32, right: i32) {
        let (min, max) = ((left - 1).max(0) as u32, if right > 1 { right as u32 - 1 } else { 16_838 });
        self.sheet.with(|s| s.breaks.push((self.row, min, max)));
    }
}

#[derive(Clone, Debug)]
pub struct RustTsColumn {
    sheet: RustTsWorksheet,
    column: u32,
}

#[allow(dead_code)]
impl RustTsColumn {
    fn with<T>(&self, action: impl FnOnce(&mut Column) -> T) -> T {
        self.sheet.with(|s| action(s.column(self.column)))
    }

    pub fn number(&self) -> i32 {
        self.column as i32
    }

    pub fn letter(&self) -> String {
        letters(self.column)
    }

    pub fn key(&self) -> Option<String> {
        self.with(|c| c.key.clone())
    }

    pub fn set_key(&self, key: &str) {
        self.sheet.with(|s| {
            if let Some(old) = s.column(self.column).key.replace(key.to_string()) {
                if s.keys.get(&old) == Some(&self.column) {
                    s.keys.remove(&old);
                }
            }
            s.keys.insert(key.to_string(), self.column);
        });
    }

    pub fn width(&self) -> Option<f64> {
        self.with(|c| c.width)
    }

    pub fn set_width(&self, width: f64) {
        self.with(|c| c.width = Some(width));
    }

    pub fn hidden(&self) -> bool {
        self.with(|c| c.hidden)
    }

    pub fn set_hidden(&self, hidden: bool) {
        self.with(|c| c.hidden = hidden);
    }

    pub fn outline_level(&self) -> i32 {
        self.with(|c| c.outline) as i32
    }

    pub fn set_outline_level(&self, level: i32) {
        self.with(|c| c.outline = level.max(0) as u32);
    }

    pub fn set_header(&self, header: impl serde::Serialize) {
        let header = json(header);
        self.sheet.with(|s| {
            s.column(self.column).header = true;
            set_header(s, self.column, &header);
        });
    }

    /// The values from the first row; those that are undefined empty their cell.
    pub fn set_cells(&self, cells: Vec<Option<RustTsCellValue>>) {
        self.sheet.with(|s| cells.into_iter().zip(1u32..=LAST_ROW).for_each(|(value, row)| s.set_value(row, self.column, value)));
    }

    pub fn set_values(&self, cells: &[&dyn RustTsCellData]) {
        self.set_cells(rust_ts_cells(cells));
    }

    pub fn each_cell(&self, include_empty: bool) -> Vec<(RustTsCell, i32)> {
        self.sheet.each_row(include_empty).into_iter().map(|(row, number)| (self.sheet.cell_at(row.row, self.column), number)).collect()
    }

    pub fn set_style(&self, style: impl serde::Serialize) {
        let style = json(style);
        let mut book = self.sheet.book.open();
        let style = book.style(&style);
        book.sheet(self.sheet.id).column(self.column).style = style;
    }

    fn set_part(&self, part: usize, value: impl serde::Serialize) {
        let value = json(value);
        let mut book = self.sheet.book.open();
        let number = book.part(part, &value);
        let sheet = book.sheet(self.sheet.id);
        sheet.column(self.column).style.parts[part] = number;
        // The rows that have a value get a cell.
        for row in sheet.filled(false) {
            sheet.cell(row, self.column);
            sheet.set_part(row, self.column, part, number);
        }
    }
}

#[derive(Clone, Debug)]
pub struct RustTsCell {
    sheet: RustTsWorksheet,
    row: u32,
    column: u32,
}

#[allow(dead_code)]
impl RustTsCell {
    pub fn address(&self) -> String {
        address(self.row, self.column)
    }

    pub fn is_merged(&self) -> bool {
        self.sheet.with(|s| s.merges.iter().any(|m| (m[0]..=m[2]).contains(&self.row) && (m[1]..=m[3]).contains(&self.column)))
    }

    /// A cell of a merged range writes its first cell.
    pub fn set_value(&self, value: impl RustTsCellData) {
        let value = value.cell();
        self.sheet.with(|s| s.set_value(self.row, self.column, value));
    }

    pub fn set_style(&self, style: impl serde::Serialize) {
        let style = json(style);
        let mut book = self.sheet.book.open();
        let style = book.style(&style);
        book.sheet(self.sheet.id).cell(self.row, self.column).style = style;
    }

    pub fn set_data_validation(&self, rule: impl serde::Serialize) {
        let rule = Arc::new(json(rule));
        self.sheet.with(|s| s.validations.insert((self.column, self.row), rule));
    }

    fn set_part(&self, part: usize, value: impl serde::Serialize) {
        let value = json(value);
        let mut book = self.sheet.book.open();
        let number = book.part(part, &value);
        book.sheet(self.sheet.id).set_part(self.row, self.column, part, number);
    }
}

macro_rules! styled {
    ($($name:ident)*) => {$(
        #[allow(dead_code)]
        impl $name {
            pub fn set_num_fmt(&self, format: &str) {
                self.set_part(NUMBER_FORMAT, format);
            }

            pub fn set_font(&self, font: impl serde::Serialize) {
                self.set_part(FONT, font);
            }

            pub fn set_alignment(&self, alignment: impl serde::Serialize) {
                self.set_part(ALIGNMENT, alignment);
            }

            pub fn set_border(&self, border: impl serde::Serialize) {
                self.set_part(BORDER, border);
            }

            pub fn set_fill(&self, fill: impl serde::Serialize) {
                self.set_part(FILL, fill);
            }

            pub fn set_protection(&self, protection: impl serde::Serialize) {
                self.set_part(PROTECTION, protection);
            }
        }
    )*};
}
styled!(RustTsRow RustTsColumn RustTsCell);
`;

/** The parts of the .xlsx file: a zip of XML documents. */
const WRITER = String.raw`
/// A text of an XML document. The characters that XML refuses are left out.
fn escape(out: &mut String, text: &str) {
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\t' | '\n' | '\r' => out.push(c),
            '\0'..='\x1f' | '\x7f' | '\u{fffe}' | '\u{ffff}' => {}
            c => out.push(c),
        }
    }
}

fn escaped(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    escape(&mut out, text);
    out
}

/// A value in a document: 1 and 0 for a boolean.
fn shown(value: &Value) -> String {
    match value {
        Value::String(text) => escaped(text),
        Value::Bool(flag) => String::from(if *flag { "1" } else { "0" }),
        Value::Number(n) => n.as_f64().map_or_else(|| n.to_string(), |n| n.to_string()),
        _ => String::new(),
    }
}

/// name="value", for a value that is given.
fn attribute(out: &mut String, name: &str, value: Option<&Value>) {
    if let Some(value) = value.filter(|v| !v.is_null()) {
        let _ = write!(out, " {name}=\"{}\"", shown(value));
    }
}

fn truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) | Some(Value::Bool(false)) => false,
        Some(Value::String(text)) => !text.is_empty(),
        Some(Value::Number(n)) => n.as_f64() != Some(0.0),
        Some(_) => true,
    }
}

fn color_xml(out: &mut String, tag: &str, color: Option<&Value>) {
    let Some(color) = color.filter(|c| !c.is_null()) else { return };
    let _ = write!(out, "<{tag}");
    if truthy(color.get("argb")) {
        attribute(out, "rgb", color.get("argb"));
    } else if color.get("theme").is_some() {
        attribute(out, "theme", color.get("theme"));
        attribute(out, "tint", color.get("tint"));
    } else if color.get("indexed").is_some() {
        attribute(out, "indexed", color.get("indexed"));
    } else {
        out.push_str(" auto=\"1\"");
    }
    out.push_str("/>");
}

fn font_xml(font: &Value, tag: &str, name: &str) -> String {
    let mut out = format!("<{tag}>");
    for (key, tag) in [("bold", "b"), ("italic", "i"), ("strike", "strike"), ("outline", "outline")] {
        if flag_of(font, key) == Some(true) {
            let _ = write!(out, "<{tag}/>");
        }
    }
    match font.get("underline") {
        Some(Value::Bool(true)) => out.push_str("<u/>"),
        Some(Value::String(kind)) if kind == "single" => out.push_str("<u/>"),
        Some(Value::String(kind)) if kind != "none" => { let _ = write!(out, "<u val=\"{}\"/>", escaped(kind)); }
        _ => {}
    }
    let mut add = |key: &str, tag: &str| if let Some(value) = font.get(key).filter(|v| !v.is_null()) {
        let _ = write!(out, "<{tag} val=\"{}\"/>", shown(value));
    };
    add("vertAlign", "vertAlign");
    add("size", "sz");
    color_xml(&mut out, "color", font.get("color"));
    let mut add = |key: &str, tag: &str| if let Some(value) = font.get(key).filter(|v| !v.is_null()) {
        let _ = write!(out, "<{tag} val=\"{}\"/>", shown(value));
    };
    add("name", name);
    add("family", "family");
    add("charset", "charset");
    add("scheme", "scheme");
    let _ = write!(out, "</{tag}>");
    out
}

fn fill_xml(fill: &Value) -> String {
    let mut out = String::from("<fill>");
    if text_of(fill, "type") == "gradient" {
        out.push_str("<gradientFill");
        if text_of(fill, "gradient") == "path" {
            out.push_str(" type=\"path\"");
            let center = fill.get("center").unwrap_or(&Value::Null);
            for (side, other) in [("left", "left"), ("right", "left"), ("top", "top"), ("bottom", "top")] {
                let value = center.get(side).or_else(|| center.get(other));
                if truthy(value) {
                    attribute(&mut out, side, value);
                }
            }
        } else {
            attribute(&mut out, "degree", fill.get("degree"));
        }
        out.push('>');
        for stop in fill.get("stops").and_then(Value::as_array).into_iter().flatten() {
            out.push_str("<stop");
            attribute(&mut out, "position", stop.get("position"));
            out.push('>');
            color_xml(&mut out, "color", stop.get("color"));
            out.push_str("</stop>");
        }
        out.push_str("</gradientFill>");
    } else {
        out.push_str("<patternFill");
        attribute(&mut out, "patternType", fill.get("pattern"));
        out.push('>');
        color_xml(&mut out, "fgColor", fill.get("fgColor"));
        color_xml(&mut out, "bgColor", fill.get("bgColor"));
        out.push_str("</patternFill>");
    }
    out.push_str("</fill>");
    out
}

fn border_xml(border: &Value) -> String {
    let mut out = String::from("<border");
    let diagonal = border.get("diagonal").unwrap_or(&Value::Null);
    if truthy(diagonal.get("style")) {
        for (key, name) in [("up", "diagonalUp"), ("down", "diagonalDown")] {
            if truthy(diagonal.get(key)) {
                let _ = write!(out, " {name}=\"1\"");
            }
        }
    }
    out.push('>');
    for side in ["left", "right", "top", "bottom", "diagonal"] {
        let edge = border.get(side).unwrap_or(&Value::Null);
        if truthy(edge.get("style")) {
            let _ = write!(out, "<{side} style=\"{}\">", escaped(&text_of(edge, "style")));
            color_xml(&mut out, "color", edge.get("color").or_else(|| border.get("color")));
            let _ = write!(out, "</{side}>");
        } else {
            let _ = write!(out, "<{side}/>");
        }
    }
    out.push_str("</border>");
    out
}

fn alignment_xml(alignment: &Value) -> String {
    let mut out = String::from("<alignment");
    let horizontal = text_of(alignment, "horizontal");
    if ["left", "center", "right", "fill", "centerContinuous", "distributed", "justify"].contains(&horizontal.as_str()) {
        let _ = write!(out, " horizontal=\"{horizontal}\"");
    }
    match text_of(alignment, "vertical").as_str() {
        "middle" => out.push_str(" vertical=\"center\""),
        vertical @ ("top" | "bottom" | "distributed" | "justify") => { let _ = write!(out, " vertical=\"{vertical}\""); }
        _ => {}
    }
    for key in ["wrapText", "shrinkToFit"] {
        if truthy(alignment.get(key)) {
            let _ = write!(out, " {key}=\"1\"");
        }
    }
    if let Some(indent) = number_of(alignment, "indent").filter(|n| *n >= 1.0) {
        let _ = write!(out, " indent=\"{}\"", indent.trunc());
    }
    let turned = match alignment.get("textRotation") {
        Some(Value::String(text)) if text == "vertical" => Some(255.0),
        Some(Value::Number(n)) => n.as_f64().map(f64::round).filter(|n| (-90.0..=90.0).contains(n) && *n != 0.0).map(|n| if n < 0.0 { 90.0 - n } else { n }),
        _ => None,
    };
    if let Some(degrees) = turned {
        let _ = write!(out, " textRotation=\"{degrees}\"");
    }
    match text_of(alignment, "readingOrder").as_str() {
        "ltr" => out.push_str(" readingOrder=\"1\""),
        "rtl" => out.push_str(" readingOrder=\"2\""),
        _ => {}
    }
    out.push_str("/>");
    out
}

fn protection_xml(protection: &Value) -> String {
    let mut out = String::from("<protection");
    if flag_of(protection, "locked") == Some(false) {
        out.push_str(" locked=\"0\"");
    }
    if flag_of(protection, "hidden") == Some(true) {
        out.push_str(" hidden=\"1\"");
    }
    out.push_str("/>");
    out
}

/// The formats that every Excel file knows.
const FORMATS: [(u32, &str); 27] = [
    (0, "General"), (1, "0"), (2, "0.00"), (3, "#,##0"), (4, "#,##0.00"), (9, "0%"), (10, "0.00%"), (11, "0.00E+00"), (12, "# ?/?"), (13, "# ??/??"),
    (14, "mm-dd-yy"), (15, "d-mmm-yy"), (16, "d-mmm"), (17, "mmm-yy"), (18, "h:mm AM/PM"), (19, "h:mm:ss AM/PM"), (20, "h:mm"), (21, "h:mm:ss"),
    (37, "#,##0 ;(#,##0)"), (38, "#,##0 ;[Red](#,##0)"), (39, "#,##0.00 ;(#,##0.00)"), (40, "#,##0.00 ;[Red](#,##0.00)"), (45, "mm:ss"),
    (46, "[h]:mm:ss"), (47, "mmss.0"), (48, "##0.0E+0"), (49, "@"),
];

/// The format of a date whose cell has none.
const DATE_FORMAT: u32 = 14;

fn format_number(format: &str, formats: &mut Texts) -> u32 {
    FORMATS.iter().find(|(_, f)| *f == format).map_or_else(|| 163 + formats.number(format.to_string()), |(id, _)| *id)
}

/// The cell formats of the file: one for each style that a cell, a row or a column has.
struct Formats<'a> {
    book: &'a Book,
    formats: Texts,
    list: Vec<String>,
    found: HashMap<(Style, bool), usize>,
    /// The styles of the conditional formats.
    changes: Vec<String>,
}

impl Formats<'_> {
    fn number(&mut self, style: Style, date: bool) -> usize {
        if let Some(number) = self.found.get(&(style, date)) {
            return *number;
        }
        let [format, font, alignment, border, fill, protection] = style.parts;
        let format = match format {
            0 => if date { DATE_FORMAT } else { 0 },
            n => format_number(&self.book.texts[NUMBER_FORMAT].list[n as usize - 1], &mut self.formats),
        };
        // The default font and border are first, and the two fills that Excel keeps for itself.
        let fill = if fill == 0 { 0 } else { fill + 1 };
        let mut xml = format!("<xf numFmtId=\"{format}\" fontId=\"{font}\" fillId=\"{fill}\" borderId=\"{border}\" xfId=\"0\"");
        for (used, name) in [(format, "NumberFormat"), (font, "Font"), (fill, "Fill"), (border, "Border"), (alignment, "Alignment"), (protection, "Protection")] {
            if used != 0 {
                let _ = write!(xml, " apply{name}=\"1\"");
            }
        }
        if alignment == 0 && protection == 0 {
            xml.push_str("/>");
        } else {
            xml.push('>');
            for (number, part) in [(alignment, ALIGNMENT), (protection, PROTECTION)] {
                if number != 0 {
                    xml.push_str(&self.book.texts[part].list[number as usize - 1]);
                }
            }
            xml.push_str("</xf>");
        }
        let number = self.list.iter().position(|x| *x == xml).unwrap_or_else(|| { self.list.push(xml); self.list.len() - 1 });
        self.found.insert((style, date), number);
        number
    }

    /// The style of a conditional format: only what it changes.
    fn change(&mut self, style: &Value) -> usize {
        let mut xml = String::from("<dxf>");
        let given = |key: &str| style.get(key).filter(|v| !v.is_null());
        if let Some(font) = given("font") {
            xml.push_str(&font_xml(font, "font", "name"));
        }
        if let Some(format) = given("numFmt").and_then(Value::as_str) {
            let _ = write!(xml, "<numFmt numFmtId=\"{}\" formatCode=\"{}\"/>", format_number(format, &mut self.formats), escaped(format));
        }
        if let Some(fill) = given("fill") {
            xml.push_str(&fill_xml(fill));
        }
        if let Some(alignment) = given("alignment") {
            xml.push_str(&alignment_xml(alignment));
        }
        if let Some(border) = given("border") {
            xml.push_str(&border_xml(border));
        }
        if let Some(protection) = given("protection") {
            xml.push_str(&protection_xml(protection));
        }
        xml.push_str("</dxf>");
        self.changes.push(xml);
        self.changes.len() - 1
    }

    fn document(&self) -> String {
        let mut out = format!("{HEAD}<styleSheet xmlns=\"{MAIN}\">");
        if !self.formats.list.is_empty() {
            let _ = write!(out, "<numFmts count=\"{}\">", self.formats.list.len());
            for (format, id) in self.formats.list.iter().zip(164..) {
                let _ = write!(out, "<numFmt numFmtId=\"{id}\" formatCode=\"{}\"/>", escaped(format));
            }
            out.push_str("</numFmts>");
        }
        let mut list = |tag: &str, first: &[&str], rest: &[String]| {
            let _ = write!(out, "<{tag} count=\"{}\">", first.len() + rest.len());
            first.iter().for_each(|x| out.push_str(x));
            rest.iter().for_each(|x| out.push_str(x));
            let _ = write!(out, "</{tag}>");
        };
        list("fonts", &["<font><sz val=\"11\"/><color theme=\"1\"/><name val=\"Calibri\"/><family val=\"2\"/><scheme val=\"minor\"/></font>"], &self.book.texts[FONT].list);
        list("fills", &["<fill><patternFill patternType=\"none\"/></fill>", "<fill><patternFill patternType=\"gray125\"/></fill>"], &self.book.texts[FILL].list);
        list("borders", &["<border><left/><right/><top/><bottom/><diagonal/></border>"], &self.book.texts[BORDER].list);
        list("cellStyleXfs", &["<xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\"/>"], &[]);
        list("cellXfs", &[], &self.list);
        list("cellStyles", &["<cellStyle name=\"Normal\" xfId=\"0\" builtinId=\"0\"/>"], &[]);
        list("dxfs", &[], &self.changes);
        out.push_str("<tableStyles count=\"0\" defaultTableStyle=\"TableStyleMedium2\" defaultPivotStyle=\"PivotStyleLight16\"/></styleSheet>");
        out
    }
}

const HEAD: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n";
const MAIN: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELATIONS: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE: &str = "http://schemas.openxmlformats.org/package/2006";

/// The texts of the cells, each written once.
#[derive(Default)]
struct Strings {
    found: HashMap<String, usize>,
    xml: String,
    used: usize,
}

impl Strings {
    fn number(&mut self, text: &str) -> usize {
        self.used += 1;
        if let Some(number) = self.found.get(text) {
            return *number;
        }
        self.xml.push_str("<si>");
        text_xml(&mut self.xml, text);
        self.xml.push_str("</si>");
        let number = self.found.len();
        self.found.insert(text.to_string(), number);
        number
    }

    fn rich(&mut self, texts: &[(String, String)]) -> usize {
        let mut xml = String::new();
        for (text, font) in texts {
            xml.push_str("<r>");
            xml.push_str(font);
            text_xml(&mut xml, text);
            xml.push_str("</r>");
        }
        if texts.is_empty() {
            xml.push_str("<t/>");
        }
        self.used += 1;
        // A text cannot hold this character: the two kinds do not mix.
        let key = format!("\0{xml}");
        if let Some(number) = self.found.get(&key) {
            return *number;
        }
        let _ = write!(self.xml, "<si>{xml}</si>");
        let number = self.found.len();
        self.found.insert(key, number);
        number
    }
}

/// Spaces at the ends and line breaks are kept.
fn text_xml(out: &mut String, text: &str) {
    let kept = text.starts_with(char::is_whitespace) || text.ends_with(char::is_whitespace) || text.contains('\n');
    out.push_str(if kept { "<t xml:space=\"preserve\">" } else { "<t>" });
    escape(out, text);
    out.push_str("</t>");
}

/// The value of a cell: its type, then its elements.
fn value_xml(out: &mut String, value: &RustTsCellValue, strings: &mut Strings, moved: f64) {
    let _ = match value {
        RustTsCellValue::Number(n) if n.is_finite() => write!(out, "><v>{n}</v>"),
        RustTsCellValue::Number(_) => write!(out, " t=\"e\"><v>#NUM!</v>"),
        RustTsCellValue::Date(n) if n.is_finite() => write!(out, "><v>{}</v>", n - moved),
        RustTsCellValue::Date(_) => write!(out, " t=\"e\"><v>#VALUE!</v>"),
        RustTsCellValue::Bool(b) => write!(out, " t=\"b\"><v>{}</v>", u8::from(*b)),
        RustTsCellValue::Error(error) => write!(out, " t=\"e\"><v>{}</v>", escaped(error)),
        RustTsCellValue::Text(text) => write!(out, " t=\"s\"><v>{}</v>", strings.number(text)),
        RustTsCellValue::Link(link) => write!(out, " t=\"s\"><v>{}</v>", strings.number(&link.0)),
        RustTsCellValue::Rich(texts) => write!(out, " t=\"s\"><v>{}</v>", strings.rich(texts)),
        RustTsCellValue::Formula(formula) => {
            let (kind, result) = match &formula.1 {
                Some(RustTsCellValue::Number(n)) if n.is_finite() => ("", n.to_string()),
                Some(RustTsCellValue::Date(n)) if n.is_finite() => ("", (n - moved).to_string()),
                Some(RustTsCellValue::Bool(b)) => (" t=\"b\"", u8::from(*b).to_string()),
                Some(RustTsCellValue::Text(text)) => (" t=\"str\"", escaped(text)),
                Some(RustTsCellValue::Error(error)) => (" t=\"e\"", escaped(error)),
                _ => ("", String::new()),
            };
            let result = if kind.is_empty() && result.is_empty() { result } else { format!("<v>{result}</v>") };
            write!(out, "{kind}><f>{}</f>{result}", escaped(&formula.0))
        }
        RustTsCellValue::Merged(..) | RustTsCellValue::Empty => write!(out, ">"),
    };
}

fn is_date(value: &Option<RustTsCellValue>) -> bool {
    match value {
        Some(RustTsCellValue::Date(_)) => true,
        Some(RustTsCellValue::Formula(formula)) => matches!(formula.1, Some(RustTsCellValue::Date(_))),
        _ => false,
    }
}

fn rows_xml(out: &mut String, sheet: &Sheet, formats: &mut Formats, strings: &mut Strings, links: &mut Vec<(String, String, Option<String>)>, limit: u32) {
    let names: Vec<String> = (1..=sheet.rows.values().map(|r| r.cells.len()).max().unwrap_or(0) as u32).map(letters).collect();
    let moved = if formats.book.date1904 { 1462.0 } else { 0.0 };
    for (number, row) in &sheet.rows {
        if row.height.is_none() && row.cells.iter().all(Option::is_none) {
            continue;
        }
        let _ = write!(out, "<row r=\"{number}\"");
        if let Some(height) = row.height.filter(|h| *h != 0.0) {
            let _ = write!(out, " ht=\"{height}\" customHeight=\"1\"");
        }
        if row.hidden {
            out.push_str(" hidden=\"1\"");
        }
        let style = formats.number(row.style, false);
        if style != 0 {
            let _ = write!(out, " s=\"{style}\" customFormat=\"1\"");
        }
        if row.outline > 0 {
            let _ = write!(out, " outlineLevel=\"{}\"", row.outline);
            if row.outline >= limit {
                out.push_str(" collapsed=\"1\"");
            }
        }
        out.push('>');
        for (cell, name) in row.cells.iter().zip(&names) {
            let Some(cell) = cell else { continue };
            let style = formats.number(cell.style, is_date(&cell.value));
            if cell.value.is_none() && style == 0 {
                continue;
            }
            let _ = write!(out, "<c r=\"{name}{number}\"");
            if style != 0 {
                let _ = write!(out, " s=\"{style}\"");
            }
            match &cell.value {
                None => out.push('>'),
                Some(value) => value_xml(out, value, strings, moved),
            }
            out.push_str("</c>");
            if let Some(RustTsCellValue::Link(link)) = &cell.value {
                links.push((format!("{name}{number}"), link.1.clone(), link.2.clone()));
            }
        }
        out.push_str("</row>");
    }
}

fn views_xml(out: &mut String, views: &[Value]) {
    if views.is_empty() {
        return;
    }
    out.push_str("<sheetViews>");
    for view in views {
        out.push_str("<sheetView");
        for (key, shown, when) in [("rightToLeft", "1", true), ("tabSelected", "1", true), ("showRuler", "0", false), ("showRowColHeaders", "0", false), ("showGridLines", "0", false)] {
            if flag_of(view, key) == Some(when) {
                let _ = write!(out, " {key}=\"{shown}\"");
            }
        }
        for (key, name) in [("style", "view"), ("zoomScale", "zoomScale"), ("zoomScaleNormal", "zoomScaleNormal")] {
            if truthy(view.get(key)) {
                attribute(out, name, view.get(key));
            }
        }
        out.push_str(" workbookViewId=\"0\">");
        let state = text_of(view, "state");
        let (x, y) = (number_of(view, "xSplit").unwrap_or(0.0), number_of(view, "ySplit").unwrap_or(0.0));
        let frozen = state == "frozen";
        let pane = match (x != 0.0, y != 0.0) {
            _ if !frozen => text_of(view, "activePane").replace("topLeft", ""),
            (true, true) => String::from("bottomRight"),
            (true, false) => String::from("topRight"),
            _ => String::from("bottomLeft"),
        };
        if frozen || state == "split" {
            out.push_str("<pane");
            for (name, value) in [("xSplit", x), ("ySplit", y)] {
                if value != 0.0 {
                    let _ = write!(out, " {name}=\"{value}\"");
                }
            }
            if view.get("topLeftCell").is_some() {
                attribute(out, "topLeftCell", view.get("topLeftCell"));
            } else if frozen {
                let _ = write!(out, " topLeftCell=\"{}\"", address(y as u32 + 1, x as u32 + 1));
            }
            if !pane.is_empty() {
                let _ = write!(out, " activePane=\"{}\"", escaped(&pane));
            }
            out.push_str(if frozen { " state=\"frozen\"/>" } else { "/>" });
        }
        if view.get("activeCell").is_some() || frozen || state == "split" {
            out.push_str("<selection");
            if !pane.is_empty() && (frozen || state == "split") {
                let _ = write!(out, " pane=\"{}\"", escaped(&pane));
            }
            attribute(out, "activeCell", view.get("activeCell"));
            attribute(out, "sqref", view.get("activeCell"));
            out.push_str("/>");
        }
        out.push_str("</sheetView>");
    }
    out.push_str("</sheetViews>");
}

fn columns_xml(out: &mut String, sheet: &Sheet, formats: &mut Formats, limit: u32) {
    let same = |a: &Column, b: &Column| a.width == b.width && a.hidden == b.hidden && a.outline == b.outline && a.style == b.style;
    let mut groups: Vec<(usize, usize, &Column)> = Vec::new();
    for (column, number) in sheet.columns.iter().zip(1usize..) {
        match groups.last_mut() {
            _ if column.is_default() => {}
            Some((_, last, first)) if *last + 1 == number && same(first, column) => *last = number,
            _ => groups.push((number, number, column)),
        }
    }
    if groups.is_empty() {
        return;
    }
    out.push_str("<cols>");
    for (first, last, column) in groups {
        let _ = write!(out, "<col min=\"{first}\" max=\"{last}\" width=\"{}\"", column.width.filter(|w| *w != 0.0).unwrap_or(COLUMN_WIDTH));
        let style = formats.number(column.style, false);
        if style != 0 {
            let _ = write!(out, " style=\"{style}\"");
        }
        if column.hidden {
            out.push_str(" hidden=\"1\"");
        }
        if column.outline > 0 {
            let _ = write!(out, " outlineLevel=\"{}\"", column.outline);
            if column.outline >= limit {
                out.push_str(" collapsed=\"1\"");
            }
        }
        out.push_str(" customWidth=\"1\"/>");
    }
    out.push_str("</cols>");
}

/// The formula of a rule, which the program gives or which its kind has. "{}" is the first cell of the range.
fn rule_formula(rule: &Value, cell: &str) -> Option<String> {
    let written = match text_of(rule, "operator").as_str() {
        "containsText" => "NOT(ISERROR(SEARCH(\"{text}\",{})))",
        "containsBlanks" => "LEN(TRIM({}))=0",
        "notContainsBlanks" => "LEN(TRIM({}))>0",
        "containsErrors" => "ISERROR({})",
        "notContainsErrors" => "NOT(ISERROR({}))",
        _ => match text_of(rule, "timePeriod").as_str() {
            "thisWeek" => "AND(TODAY()-ROUNDDOWN({},0)<=WEEKDAY(TODAY())-1,ROUNDDOWN({},0)-TODAY()<=7-WEEKDAY(TODAY()))",
            "lastWeek" => "AND(TODAY()-ROUNDDOWN({},0)>=(WEEKDAY(TODAY())),TODAY()-ROUNDDOWN({},0)<(WEEKDAY(TODAY())+7))",
            "nextWeek" => "AND(ROUNDDOWN({},0)-TODAY()>(7-WEEKDAY(TODAY())),ROUNDDOWN({},0)-TODAY()<(15-WEEKDAY(TODAY())))",
            "yesterday" => "FLOOR({},1)=TODAY()-1",
            "today" => "FLOOR({},1)=TODAY()",
            "tomorrow" => "FLOOR({},1)=TODAY()+1",
            "last7Days" => "AND(TODAY()-FLOOR({},1)<=6,FLOOR({},1)<=TODAY())",
            "lastMonth" => "AND(MONTH({})=MONTH(EDATE(TODAY(),0-1)),YEAR({})=YEAR(EDATE(TODAY(),0-1)))",
            "thisMonth" => "AND(MONTH({})=MONTH(TODAY()),YEAR({})=YEAR(TODAY()))",
            "nextMonth" => "AND(MONTH({})=MONTH(EDATE(TODAY(),0+1)),YEAR({})=YEAR(EDATE(TODAY(),0+1)))",
            _ => return None,
        },
    };
    Some(written.replace("{}", cell).replace("{text}", &text_of(rule, "text").replace('"', "\"\"")))
}

fn rule_xml(out: &mut String, rule: &Value, range: &str, formats: &mut Formats) {
    let kind = text_of(rule, "type");
    let operator = text_of(rule, "operator");
    let written = if kind == "containsText" && !operator.is_empty() { operator.clone() } else { kind.clone() };
    let _ = write!(out, "<cfRule type=\"{}\"", escaped(&written));
    if let Some(style) = rule.get("style").filter(|s| !s.is_null()) {
        let _ = write!(out, " dxfId=\"{}\"", formats.change(style));
    }
    let _ = write!(out, " priority=\"{}\"", number_of(rule, "priority").unwrap_or(1.0));
    let given: Vec<String> = rule.get("formulae").and_then(Value::as_array).into_iter().flatten().map(|f| formula_text(f, false)).collect();
    let mut formulas = Vec::new();
    match kind.as_str() {
        "cellIs" => { let _ = write!(out, " operator=\"{}\"", escaped(&operator)); formulas = given; }
        "expression" => formulas = given,
        "containsText" | "timePeriod" => {
            let first = range.split([':', ' ']).next().unwrap_or("A1");
            if kind == "timePeriod" {
                attribute(out, "timePeriod", rule.get("timePeriod"));
            } else if matches!(operator.as_str(), "" | "containsText") {
                let _ = write!(out, " operator=\"containsText\" text=\"{}\"", escaped(&text_of(rule, "text")));
            }
            formulas.extend(given.into_iter().next().or_else(|| rule_formula(rule, first)));
        }
        "top10" => {
            for key in ["percent", "bottom"] {
                if flag_of(rule, key) == Some(true) {
                    let _ = write!(out, " {key}=\"1\"");
                }
            }
            let _ = write!(out, " rank=\"{}\"", number_of(rule, "rank").unwrap_or(10.0));
        }
        "aboveAverage" if flag_of(rule, "aboveAverage") == Some(false) => out.push_str(" aboveAverage=\"0\""),
        _ => {}
    }
    out.push('>');
    for formula in formulas {
        let _ = write!(out, "<formula>{}</formula>", escaped(&formula));
    }
    if ["colorScale", "dataBar", "iconSet"].contains(&kind.as_str()) {
        let _ = write!(out, "<{kind}");
        if kind == "iconSet" {
            attribute(out, "iconSet", rule.get("iconSet"));
            if flag_of(rule, "reverse") == Some(true) {
                out.push_str(" reverse=\"1\"");
            }
        }
        if kind != "colorScale" && flag_of(rule, "showValue") == Some(false) {
            out.push_str(" showValue=\"0\"");
        }
        out.push('>');
        for limit in rule.get("cfvo").and_then(Value::as_array).into_iter().flatten() {
            out.push_str("<cfvo");
            attribute(out, "type", limit.get("type"));
            attribute(out, "val", limit.get("value"));
            out.push_str("/>");
        }
        match rule.get("color") {
            Some(Value::Array(colors)) => colors.iter().for_each(|c| color_xml(out, "color", Some(c))),
            color => color_xml(out, "color", color),
        }
        let _ = write!(out, "</{kind}>");
    }
    out.push_str("</cfRule>");
}

/// A formula given as a text, a number or a date.
fn formula_text(value: &Value, date: bool) -> String {
    match value {
        Value::String(text) => match date.then(|| day_number(text)).flatten() {
            Some(day) => day.to_string(),
            None => text.trim_start_matches('=').to_string(),
        },
        Value::Number(n) => n.as_f64().unwrap_or(0.0).to_string(),
        Value::Bool(b) => String::from(if *b { "TRUE" } else { "FALSE" }),
        _ => String::new(),
    }
}

/// "2026-12-31" or "2026-12-31T10:30:00.000Z", in the days of Excel.
fn day_number(text: &str) -> Option<f64> {
    let number = |from: usize, to: usize| text.get(from..to)?.parse::<f64>().ok();
    if !text.is_ascii() || text.as_bytes().get(4) != Some(&b'-') || text.as_bytes().get(7) != Some(&b'-') {
        return None;
    }
    let (year, month, day) = (number(0, 4)?, number(5, 7)?, number(8, 10)?);
    // The days before the month, in a year that starts in March.
    let (y, m) = if month > 2.0 { (year, month - 3.0) } else { (year - 1.0, month + 9.0) };
    let days = (365.25 * y).floor() - (y / 100.0).floor() + (y / 400.0).floor() + ((153.0 * m + 2.0) / 5.0).floor() + day - 1.0 - 719_468.0;
    let time = if text.len() > 10 { number(11, 13)? * 3600.0 + number(14, 16)? * 60.0 + number(17, 19).unwrap_or(0.0) + number(20, 23).unwrap_or(0.0) / 1000.0 } else { 0.0 };
    Some(25_569.0 + days + time / 86_400.0)
}

fn validations_xml(out: &mut String, sheet: &Sheet) {
    // The cells of a column that follow one another with the same rule are one range.
    let mut groups: Vec<(Area, &Arc<Value>)> = Vec::new();
    for ((column, row), rule) in &sheet.validations {
        match groups.last_mut() {
            Some((area, last)) if area[1] == *column && area[2] + 1 == *row && (Arc::ptr_eq(last, rule) || *last == rule) => area[2] = *row,
            _ => groups.push(([*row, *column, *row, *column], rule)),
        }
    }
    if groups.is_empty() {
        return;
    }
    let _ = write!(out, "<dataValidations count=\"{}\">", groups.len());
    for (area, rule) in groups {
        out.push_str("<dataValidation");
        let kind = text_of(rule, "type");
        attribute(out, "type", rule.get("type"));
        let operator = text_of(rule, "operator");
        if !operator.is_empty() && kind != "list" && operator != "between" {
            attribute(out, "operator", rule.get("operator"));
        }
        for key in ["allowBlank", "showInputMessage", "showErrorMessage"] {
            if truthy(rule.get(key)) {
                let _ = write!(out, " {key}=\"1\"");
            }
        }
        for key in ["promptTitle", "prompt", "errorStyle", "errorTitle", "error"] {
            if truthy(rule.get(key)) {
                attribute(out, key, rule.get(key));
            }
        }
        let place = if area[0] == area[2] { address(area[0], area[1]) } else { range(area) };
        let _ = write!(out, " sqref=\"{place}\">");
        for (formula, number) in rule.get("formulae").and_then(Value::as_array).into_iter().flatten().zip(1..) {
            let _ = write!(out, "<formula{number}>{}</formula{number}>", escaped(&formula_text(formula, kind == "date")));
        }
        out.push_str("</dataValidation>");
    }
    out.push_str("</dataValidations>");
}

/// The options of the page, those of exceljs when the program gives none.
fn page_xml(out: &mut String, sheet: &Sheet) {
    let page = Value::Object(sheet.page.clone());
    let mut options = String::new();
    for (key, name) in [("horizontalCentered", "horizontalCentered"), ("verticalCentered", "verticalCentered"), ("showRowColHeaders", "headings"), ("showGridLines", "gridLines")] {
        if truthy(page.get(key)) {
            let _ = write!(options, " {name}=\"1\"");
        }
    }
    if !options.is_empty() {
        let _ = write!(out, "<printOptions{options}/>");
    }
    out.push_str("<pageMargins");
    for (key, usual) in [("left", 0.7), ("right", 0.7), ("top", 0.75), ("bottom", 0.75), ("header", 0.3), ("footer", 0.3)] {
        let _ = write!(out, " {key}=\"{}\"", page.get("margins").and_then(|m| number_of(m, key)).unwrap_or(usual));
    }
    out.push_str("/><pageSetup");
    attribute(out, "paperSize", page.get("paperSize"));
    for (key, usual) in [("scale", 100.0), ("fitToWidth", 1.0), ("fitToHeight", 1.0)] {
        let _ = write!(out, " {key}=\"{}\"", number_of(&page, key).unwrap_or(usual));
    }
    if page.get("firstPageNumber").is_some() {
        attribute(out, "firstPageNumber", page.get("firstPageNumber"));
        out.push_str(" useFirstPageNumber=\"1\"");
    }
    if text_of(&page, "pageOrder") == "overThenDown" {
        out.push_str(" pageOrder=\"overThenDown\"");
    }
    let orientation = text_of(&page, "orientation");
    let _ = write!(out, " orientation=\"{}\"", if orientation.is_empty() { String::from("portrait") } else { escaped(&orientation) });
    for key in ["blackAndWhite", "draft"] {
        if truthy(page.get(key)) {
            let _ = write!(out, " {key}=\"1\"");
        }
    }
    for (key, usual) in [("cellComments", "None"), ("errors", "displayed")] {
        if ![usual, ""].contains(&text_of(&page, key).as_str()) {
            attribute(out, key, page.get(key));
        }
    }
    out.push_str("/>");
    let mut texts = String::new();
    for key in ["oddHeader", "oddFooter", "evenHeader", "evenFooter", "firstHeader", "firstFooter"] {
        if let Some(text) = sheet.header_footer.get(key).and_then(Value::as_str).filter(|t| !t.is_empty()) {
            let _ = write!(texts, "<{key}>{}</{key}>", escaped(text));
        }
    }
    let mut flags = String::new();
    for key in ["differentOddEven", "differentFirst"] {
        if truthy(sheet.header_footer.get(key)) {
            let _ = write!(flags, " {key}=\"1\"");
        }
    }
    if !texts.is_empty() || !flags.is_empty() {
        let _ = write!(out, "<headerFooter{flags}>{texts}</headerFooter>");
    }
    if !sheet.breaks.is_empty() {
        let count = sheet.breaks.len();
        let _ = write!(out, "<rowBreaks count=\"{count}\" manualBreakCount=\"{count}\">");
        for (row, min, max) in &sheet.breaks {
            let _ = write!(out, "<brk id=\"{row}\"");
            if *min > 0 {
                let _ = write!(out, " min=\"{min}\"");
            }
            let _ = write!(out, " max=\"{max}\" man=\"1\"/>");
        }
        out.push_str("</rowBreaks>");
    }
}

/// The document of a sheet, and its links to other documents.
fn sheet_xml(sheet: &Sheet, formats: &mut Formats, strings: &mut Strings) -> (String, Vec<String>) {
    let mut out = format!("{HEAD}<worksheet xmlns=\"{MAIN}\" xmlns:r=\"{RELATIONS}\">");
    let properties = Value::Object(sheet.properties.clone());
    let fits = truthy(sheet.page.get("fitToPage"));
    let outline = properties.get("outlineProperties").filter(|v| !v.is_null());
    if fits || outline.is_some() || truthy(properties.get("tabColor")) {
        out.push_str("<sheetPr>");
        color_xml(&mut out, "tabColor", properties.get("tabColor"));
        if let Some(outline) = outline {
            out.push_str("<outlinePr");
            attribute(&mut out, "summaryBelow", outline.get("summaryBelow"));
            attribute(&mut out, "summaryRight", outline.get("summaryRight"));
            out.push_str("/>");
        }
        if fits {
            out.push_str("<pageSetUpPr fitToPage=\"1\"/>");
        }
        out.push_str("</sheetPr>");
    }
    let filled = |r: &Row| (r.cells.iter().position(Option::is_some), r.cells.iter().rposition(Option::is_some));
    let mut area: Option<Area> = None;
    for (number, row) in &sheet.rows {
        if let (Some(first), Some(last)) = filled(row) {
            let (first, last) = (first as u32 + 1, last as u32 + 1);
            area = Some(area.map_or([*number, first, *number, last], |a| [a[0], a[1].min(first), *number, a[3].max(last)]));
        }
    }
    let _ = write!(out, "<dimension ref=\"{}\"/>", area.map_or(String::from("A1"), |a| if a[0] == a[2] && a[1] == a[3] { address(a[0], a[1]) } else { range(a) }));
    views_xml(&mut out, &sheet.views);
    out.push_str("<sheetFormatPr");
    attribute(&mut out, "defaultColWidth", properties.get("defaultColWidth"));
    let height = number_of(&properties, "defaultRowHeight").unwrap_or(15.0);
    let _ = write!(out, " defaultRowHeight=\"{height}\"{}", if height == 15.0 { "" } else { " customHeight=\"1\"" });
    let deepest = |key: &str, used: Option<u32>| (number_of(&properties, key).unwrap_or(0.0) as u32, used.unwrap_or(0));
    let (row_limit, rows) = deepest("outlineLevelRow", sheet.rows.values().map(|r| r.outline).max());
    let (column_limit, columns) = deepest("outlineLevelCol", sheet.columns.iter().map(|c| c.outline).max());
    for (name, level) in [("outlineLevelRow", row_limit.max(rows)), ("outlineLevelCol", column_limit.max(columns))] {
        if level > 0 {
            let _ = write!(out, " {name}=\"{level}\"");
        }
    }
    out.push_str("/>");
    columns_xml(&mut out, sheet, formats, column_limit);
    out.push_str("<sheetData>");
    let mut links = Vec::new();
    rows_xml(&mut out, sheet, formats, strings, &mut links, row_limit);
    out.push_str("</sheetData>");
/*PARTS{*/    protection_sheet_xml(&mut out, sheet);
/*}PARTS*/    if let Some(filter) = &sheet.filter {
        let _ = write!(out, "<autoFilter ref=\"{}\"/>", escaped(filter));
    }
    let merges: Vec<&Area> = sheet.merges.iter().filter(|m| m[0] != m[2] || m[1] != m[3]).collect();
    if !merges.is_empty() {
        let _ = write!(out, "<mergeCells count=\"{}\">", merges.len());
        for merge in merges {
            let _ = write!(out, "<mergeCell ref=\"{}\"/>", range(*merge));
        }
        out.push_str("</mergeCells>");
    }
    for format in &sheet.formats {
        let place = text_of(format, "ref");
        let _ = write!(out, "<conditionalFormatting sqref=\"{}\">", escaped(&place));
        for rule in format.get("rules").and_then(Value::as_array).into_iter().flatten() {
            rule_xml(&mut out, rule, &place, formats);
        }
        out.push_str("</conditionalFormatting>");
    }
    validations_xml(&mut out, sheet);
    let mut relations = Vec::new();
    if !links.is_empty() {
        out.push_str("<hyperlinks>");
        for (place, target, tooltip) in links {
            relations.push(format!("Type=\"{RELATIONS}/hyperlink\" Target=\"{}\" TargetMode=\"External\"", escaped(&target)));
            let _ = write!(out, "<hyperlink ref=\"{place}\" r:id=\"rId{}\"", relations.len());
            if let Some(tooltip) = tooltip {
                let _ = write!(out, " tooltip=\"{}\"", escaped(&tooltip));
            }
            out.push_str("/>");
        }
        out.push_str("</hyperlinks>");
    }
    page_xml(&mut out, sheet);
/*PARTS{*/    parts_xml(&mut out, sheet, &mut relations, formats.book);
/*}PARTS*/    out.push_str("</worksheet>");
    (out, relations)
}

fn relations_xml(relations: &[String]) -> String {
    let mut out = format!("{HEAD}<Relationships xmlns=\"{PACKAGE}/relationships\">");
    for (relation, number) in relations.iter().zip(1..) {
        let _ = write!(out, "<Relationship Id=\"rId{number}\" {relation}/>");
    }
    out.push_str("</Relationships>");
    out
}

/// 'Sales 2026'!$A$1:$C$9
fn names_xml(book: &Book) -> String {
    let fixed = |cell: &str| {
        let split = cell.find(|c: char| c.is_ascii_digit()).unwrap_or(cell.len());
        let (column, row) = cell.split_at(split);
        format!("{}{}", if column.is_empty() { String::new() } else { format!("\${column}") }, if row.is_empty() { String::new() } else { format!("\${row}") })
    };
    let mut out = String::new();
    for (sheet, at) in book.sheets.iter().zip(0..) {
        let page = Value::Object(sheet.page.clone());
        let name = sheet.name.replace('\'', "''");
        let place = |range: &str| {
            let (from, to) = range.split_once(':').unwrap_or((range, range));
            format!("'{name}'!{}:{}", fixed(from), fixed(to))
        };
        let mut add = |kind: &str, ranges: Vec<String>| if !ranges.is_empty() {
            let _ = write!(out, "<definedName name=\"_xlnm.{kind}\" localSheetId=\"{at}\">{}</definedName>", escaped(&ranges.join(",")));
        };
        let area = text_of(&page, "printArea");
        add("Print_Area", area.split("&&").filter(|a| !a.is_empty()).map(place).collect());
        let titles = [text_of(&page, "printTitlesColumn"), text_of(&page, "printTitlesRow")];
        add("Print_Titles", titles.iter().filter(|t| !t.is_empty()).map(|t| place(t)).collect());
    }
/*PARTS{*/    out.push_str(&given_names_xml(book));
/*}PARTS*/    if out.is_empty() { out } else { format!("<definedNames>{out}</definedNames>") }
}

fn workbook_xml(book: &Book) -> String {
    let mut out = format!("{HEAD}<workbook xmlns=\"{MAIN}\" xmlns:r=\"{RELATIONS}\"><workbookPr");
    if book.date1904 {
        out.push_str(" date1904=\"1\"");
    }
    out.push_str(" defaultThemeVersion=\"164011\"/>");
    if !book.views.is_empty() {
        out.push_str("<bookViews>");
        for view in &book.views {
            out.push_str("<workbookView");
            if !["", "visible"].contains(&text_of(view, "visibility").as_str()) {
                attribute(&mut out, "visibility", view.get("visibility"));
            }
            for (key, name, usual) in [("x", "xWindow", 0.0), ("y", "yWindow", 0.0), ("width", "windowWidth", 12_000.0), ("height", "windowHeight", 24_000.0)] {
                let _ = write!(out, " {name}=\"{}\"", number_of(view, key).unwrap_or(usual));
            }
            for key in ["firstSheet", "activeTab"] {
                if truthy(view.get(key)) {
                    attribute(&mut out, key, view.get(key));
                }
            }
            out.push_str("/>");
        }
        out.push_str("</bookViews>");
    }
    out.push_str("<sheets>");
    for (sheet, number) in book.sheets.iter().zip(1..) {
        let _ = write!(out, "<sheet name=\"{}\" sheetId=\"{}\"", escaped(&sheet.name), sheet.id);
        if !["", "visible"].contains(&sheet.state.as_str()) {
            let _ = write!(out, " state=\"{}\"", escaped(&sheet.state));
        }
        let _ = write!(out, " r:id=\"rId{number}\"/>");
    }
    out.push_str("</sheets>");
    out.push_str(&names_xml(book));
    // Excel computes the formulas that have no result.
    let waits = |s: &Sheet| s.rows.values().flat_map(|r| r.cells.iter().flatten()).any(|c| matches!(&c.value, Some(RustTsCellValue::Formula(f)) if f.1.is_none()));
    let _ = write!(out, "<calcPr calcId=\"171027\"{}/>", if book.calculate || book.sheets.iter().any(waits) { " fullCalcOnLoad=\"1\"" } else { "" });
/*PARTS{*/    out.push_str(&pivot_caches_xml(book));
/*}PARTS*/    out.push_str("</workbook>");
    out
}

/// The time of now, for a workbook that gives none.
fn now() -> String {
    let seconds = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let (days, time) = (seconds / 86_400, seconds % 86_400);
    // The civil date of a number of days: http://howardhinnant.github.io/date_algorithms.html
    let z = days + 719_468;
    let (era, of_era) = (z / 146_097, z % 146_097);
    let year_of_era = (of_era - of_era / 1460 + of_era / 36_524 - of_era / 146_096) / 365;
    let day_of_year = of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let shifted = (5 * day_of_year + 2) / 153;
    let (day, month) = (day_of_year - (153 * shifted + 2) / 5 + 1, if shifted < 10 { shifted + 3 } else { shifted - 9 });
    let year = year_of_era + era * 400 + u64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z", time / 3600, time / 60 % 60, time % 60)
}

fn core_xml(book: &Book) -> String {
    let mut out = format!("{HEAD}<cp:coreProperties xmlns:cp=\"{PACKAGE}/metadata/core-properties\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:dcterms=\"http://purl.org/dc/terms/\" xmlns:dcmitype=\"http://purl.org/dc/dcmitype/\" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\">");
    let get = |name: &str| book.properties.get(name).map(String::as_str).unwrap_or("");
    for (name, tag) in [("title", "dc:title"), ("subject", "dc:subject"), ("description", "dc:description"), ("language", "dc:language"), ("keywords", "cp:keywords"), ("category", "cp:category"), ("contentStatus", "cp:contentStatus")] {
        if !get(name).is_empty() {
            let _ = write!(out, "<{tag}>{}</{tag}>", escaped(get(name)));
        }
    }
    for (name, tag) in [("creator", "dc:creator"), ("lastModifiedBy", "cp:lastModifiedBy")] {
        let _ = write!(out, "<{tag}>{}</{tag}>", if get(name).is_empty() { String::from("Unknown") } else { escaped(get(name)) });
    }
    if !get("lastPrinted").is_empty() {
        let _ = write!(out, "<cp:lastPrinted>{}</cp:lastPrinted>", escaped(get("lastPrinted")));
    }
    let created = if get("created").is_empty() { now() } else { get("created").to_string() };
    let modified = if get("modified").is_empty() { created.clone() } else { get("modified").to_string() };
    for (tag, date) in [("created", created), ("modified", modified)] {
        let _ = write!(out, "<dcterms:{tag} xsi:type=\"dcterms:W3CDTF\">{}</dcterms:{tag}>", escaped(&date));
    }
    out.push_str("</cp:coreProperties>");
    out
}

fn app_xml(book: &Book) -> String {
    let get = |name: &str| escaped(book.properties.get(name).map(String::as_str).unwrap_or(""));
    let count = book.sheets.len();
    let names: String = book.sheets.iter().map(|s| format!("<vt:lpstr>{}</vt:lpstr>", escaped(&s.name))).collect();
    format!("{HEAD}<Properties xmlns=\"http://schemas.openxmlformats.org/officeDocument/2006/extended-properties\" xmlns:vt=\"http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes\"><Application>Microsoft Excel</Application><HeadingPairs><vt:vector size=\"2\" baseType=\"variant\"><vt:variant><vt:lpstr>Worksheets</vt:lpstr></vt:variant><vt:variant><vt:i4>{count}</vt:i4></vt:variant></vt:vector></HeadingPairs><TitlesOfParts><vt:vector size=\"{count}\" baseType=\"lpstr\">{names}</vt:vector></TitlesOfParts><Manager>{}</Manager><Company>{}</Company><AppVersion>16.0300</AppVersion></Properties>", get("manager"), get("company"))
}

/// The colors and the fonts that the numbers of theme name.
fn theme_xml() -> String {
    let color = |tag: &str, rgb: &str| format!("<a:{tag}><a:srgbClr val=\"{rgb}\"/></a:{tag}>");
    let colors: String = [("dk2", "44546A"), ("lt2", "E7E6E6"), ("accent1", "4472C4"), ("accent2", "ED7D31"), ("accent3", "A5A5A5"), ("accent4", "FFC000"), ("accent5", "5B9BD5"), ("accent6", "70AD47"), ("hlink", "0563C1"), ("folHlink", "954F72")].iter().map(|(tag, rgb)| color(tag, rgb)).collect();
    let fonts = |tag: &str, name: &str| format!("<a:{tag}><a:latin typeface=\"{name}\"/><a:ea typeface=\"\"/><a:cs typeface=\"\"/></a:{tag}>");
    let solid = "<a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill>";
    let line = |width: u32| format!("<a:ln w=\"{width}\">{solid}<a:prstDash val=\"solid\"/></a:ln>");
    format!("{HEAD}<a:theme xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" name=\"Office\"><a:themeElements><a:clrScheme name=\"Office\"><a:dk1><a:sysClr val=\"windowText\" lastClr=\"000000\"/></a:dk1><a:lt1><a:sysClr val=\"window\" lastClr=\"FFFFFF\"/></a:lt1>{colors}</a:clrScheme><a:fontScheme name=\"Office\">{}{}</a:fontScheme><a:fmtScheme name=\"Office\"><a:fillStyleLst>{solid}{solid}{solid}</a:fillStyleLst><a:lnStyleLst>{}{}{}</a:lnStyleLst><a:effectStyleLst>{effect}{effect}{effect}</a:effectStyleLst><a:bgFillStyleLst>{solid}{solid}{solid}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>",
        fonts("majorFont", "Calibri Light"), fonts("minorFont", "Calibri"), line(6350), line(12_700), line(19_050), effect = "<a:effectStyle><a:effectLst/></a:effectStyle>")
}

/// The whole file.
fn package(book: &Book) -> Vec<u8> {
    use std::io::Write as _;
    let mut formats = Formats { book, formats: Texts::default(), list: Vec::new(), found: HashMap::new(), changes: Vec::new() };
    formats.number(Style::default(), false);
    let mut strings = Strings::default();
    let mut files: Vec<(String, String)> = Vec::new();
    let mut relations = Vec::new();
    let mut types = String::new();
    for sheet in &book.sheets {
        let (xml, links) = sheet_xml(sheet, &mut formats, &mut strings);
        files.push((format!("xl/worksheets/sheet{}.xml", sheet.id), xml));
        if !links.is_empty() {
            files.push((format!("xl/worksheets/_rels/sheet{}.xml.rels", sheet.id), relations_xml(&links)));
        }
/*PARTS{*/        part_files(sheet, book, &mut formats, &mut files, &mut types);
/*}PARTS*/        relations.push(format!("Type=\"{RELATIONS}/worksheet\" Target=\"worksheets/sheet{}.xml\"", sheet.id));
        let _ = write!(types, "<Override PartName=\"/xl/worksheets/sheet{}.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>", sheet.id);
    }
/*PARTS{*/    part_types(book, &mut types);
    relations.extend(pivot_cache_relations(book));
/*}PARTS*/    let mut add = |kind: &str, name: &str, content: &str, xml: String| {
        relations.push(format!("Type=\"{RELATIONS}/{kind}\" Target=\"{name}\""));
        let _ = write!(types, "<Override PartName=\"/xl/{name}\" ContentType=\"application/vnd.openxmlformats-officedocument.{content}+xml\"/>");
        files.push((format!("xl/{name}"), xml));
    };
    add("styles", "styles.xml", "spreadsheetml.styles", formats.document());
    add("theme", "theme/theme1.xml", "theme", book.theme.clone().unwrap_or_else(theme_xml));
    if strings.used > 0 {
        add("sharedStrings", "sharedStrings.xml", "spreadsheetml.sharedStrings", format!("{HEAD}<sst xmlns=\"{MAIN}\" count=\"{}\" uniqueCount=\"{}\">{}</sst>", strings.used, strings.found.len(), strings.xml));
    }
    files.push((String::from("xl/workbook.xml"), workbook_xml(book)));
    files.push((String::from("xl/_rels/workbook.xml.rels"), relations_xml(&relations)));
    files.push((String::from("docProps/core.xml"), core_xml(book)));
    files.push((String::from("docProps/app.xml"), app_xml(book)));
    files.push((String::from("_rels/.rels"), relations_xml(&[
        format!("Type=\"{RELATIONS}/officeDocument\" Target=\"xl/workbook.xml\""),
        format!("Type=\"{PACKAGE}/relationships/metadata/core-properties\" Target=\"docProps/core.xml\""),
        format!("Type=\"{RELATIONS}/extended-properties\" Target=\"docProps/app.xml\""),
    ])));
    let first = format!("{HEAD}<Types xmlns=\"{PACKAGE}/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/>{types}<Override PartName=\"/docProps/core.xml\" ContentType=\"application/vnd.openxmlformats-package.core-properties+xml\"/><Override PartName=\"/docProps/app.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.extended-properties+xml\"/></Types>");
    files.insert(0, (String::from("[Content_Types].xml"), first));
    let options = ::zip::write::SimpleFileOptions::default().compression_method(::zip::CompressionMethod::Deflated);
    let mut zip = ::zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for (name, xml) in files {
        // Nothing of this writes to a file: the memory does not refuse it.
        zip.start_file(name, options).and_then(|()| Ok(zip.write_all(xml.as_bytes())?)).expect("a file of the workbook is written in memory");
    }
/*PARTS{*/    for (media, number) in book.media.iter().zip(0..) {
        zip.start_file(format!("xl/{}", media_name(number, media)), options).and_then(|()| Ok(zip.write_all(&media.bytes)?)).expect("an image of the workbook is written in memory");
    }
/*}PARTS*/    zip.finish().expect("the workbook is written in memory").into_inner()
}
`;

const DATES = String.raw`
impl RustTsCellData for super::date::RustTsDate {
    fn cell(&self) -> Option<RustTsCellValue> {
        Some(RustTsCellValue::Date(25_569.0 + self.get_time() / 86_400_000.0))
    }
}
`;

/** The lines that serve the notes, the images and the protection (excelParts.ts). */
const PART_LINES = /\/\*PARTS\{\*\/([\s\S]*?)\/\*\}PARTS\*\//g;

/** `dates`: the program has the type Date. `reads`: it reads a file, the value of a cell or a style. `parts`: it has notes, images or a protection. */
export function excelText(dates: boolean, reads: boolean, parts: boolean, protects: boolean, moves: boolean, tables: boolean, charts: boolean, pivots: boolean): string {
  const model = MODEL.replace("/*DATES*/", () => dates ? DATES : "") + HANDLES + WRITER.replaceAll("\\${", "${");
  // A file that is read keeps its parts.
  const held = parts || reads, text = model.replace(PART_LINES, held ? "$1" : "") + (held ? PARTS + NAMES + TABLES + CHARTS + PIVOTS + (protects ? PROTECT : "") + (moves ? MOVES : "") + (tables ? TABLE_CALLS : "") + (charts ? CHART_CALLS : "") + (pivots ? PIVOT_CALLS : "") : "");
  const first = held ? "#![allow(dead_code)]\n" : ""; // the parts that the program does not use
  return reads ? first + text + STYLE_READER + FILE_READER + PARTS_READER + NAMES_READER + TABLES_READER + CHARTS_READER + PIVOTS_READER + VALUE_READER.replace("/*DATE_READ*/", () => dates ? DATE_READ : "") : first + text;
}
