// The tables of a worksheet of exceljs: the Rust text that excelRuntime.ts adds to rust_ts/excel.rs. The
// calls are in excelTableCalls.ts. The rows of a table are its cells: a file that is read keeps its tables.

/** The model of a table and its document, kept with the parts of a file (excelParts.ts). */
export const TABLES = String.raw`
struct TableColumn {
    name: String,
    button: bool,
    /// The text of the totals row, and its function.
    label: Option<String>,
    function: Option<String>,
    formula: Option<String>,
    result: Option<RustTsCellValue>,
    /// The formula that Excel writes in each new row.
    calculated: Option<String>,
    style: Option<Value>,
}

struct Table {
    name: String,
    display: String,
    /// With its header and its totals.
    area: Area,
    header: bool,
    totals: bool,
    theme: Option<String>,
    /// showFirstColumn, showLastColumn, showRowStripes, showColumnStripes
    shown: [bool; 4],
    columns: Vec<TableColumn>,
    /// The criteria of the filters, in a file that was read.
    filters: Option<String>,
    /// The changes that wait for commit().
    waiting: Option<Waiting>,
}

/// What a table will be.
struct Waiting {
    place: (u32, u32),
    header: bool,
    totals: bool,
    rows: Vec<Vec<Option<RustTsCellValue>>>,
}

const SHOWN: [&str; 4] = ["showFirstColumn", "showLastColumn", "showRowStripes", "showColumnStripes"];

impl Table {
    /// The rows of data: the first and the last one.
    fn data(&self) -> (u32, u32) {
        (self.area[0] + u32::from(self.header), self.area[2] - u32::from(self.totals))
    }

    /// The formula of the totals row.
    fn total(&self, column: &TableColumn) -> Option<String> {
        let number = match column.function.as_deref()? {
            "average" => 101,
            "countNums" => 102,
            "count" => 103,
            "max" => 104,
            "min" => 105,
            "stdDev" => 106,
            "var" => 107,
            "sum" => 109,
            "custom" => return column.formula.clone(),
            _ => return None,
        };
        // These characters have a meaning in a formula.
        let name: String = column.name.chars().flat_map(|c| ['[', ']', '#', '\''].contains(&c).then_some('\'').into_iter().chain([c])).collect();
        Some(format!("SUBTOTAL({number},{}[{name}])", self.name))
    }
}

fn table_xml(sheet: &Sheet, table: &Table, id: usize, formats: &mut Formats) -> String {
    let [top, left, bottom, right] = table.area;
    let (name, display) = (escaped(&table.name), escaped(&table.display));
    let mut out = format!("{HEAD}<table xmlns=\"{MAIN}\" id=\"{id}\" name=\"{name}\" displayName=\"{display}\" ref=\"{}\" {} headerRowCount=\"{}\">",
        range(table.area), if table.totals { "totalsRowCount=\"1\"" } else { "totalsRowShown=\"1\"" }, u8::from(table.header));
    if table.header {
        let _ = write!(out, "<autoFilter ref=\"{}\">", range([top, left, bottom - u32::from(table.totals), right]));
        match &table.filters {
            Some(filters) => out.push_str(filters),
            None => for (column, number) in table.columns.iter().zip(0..) {
                let _ = write!(out, "<filterColumn colId=\"{number}\" hiddenButton=\"{}\"/>", u8::from(!column.button));
            },
        }
        out.push_str("</autoFilter>");
    }
    let _ = write!(out, "<tableColumns count=\"{}\">", table.columns.len());
    for (column, number) in table.columns.iter().zip(1..) {
        // Excel refuses a column that has not the text of its header.
        let title = match sheet.found(top, left + number - 1).map(|c| &c.value) {
            Some(Some(RustTsCellValue::Text(text))) if table.header && !text.is_empty() => text,
            _ => &column.name,
        };
        let _ = write!(out, "<tableColumn id=\"{number}\" name=\"{}\"", escaped(title).replace('\n', "_x000a_"));
        for (key, value) in [("totalsRowLabel", &column.label), ("totalsRowFunction", &column.function)] {
            if let Some(value) = value {
                let _ = write!(out, " {key}=\"{}\"", escaped(value));
            }
        }
        if let Some(style) = &column.style {
            let _ = write!(out, " dataDxfId=\"{}\"", formats.change(style));
        }
        let custom = column.formula.as_ref().filter(|_| table.totals && column.function.as_deref() == Some("custom"));
        if column.calculated.is_none() && custom.is_none() {
            out.push_str("/>");
            continue;
        }
        out.push('>');
        for (tag, formula) in [("calculatedColumnFormula", column.calculated.as_ref()), ("totalsRowFormula", custom)] {
            if let Some(formula) = formula {
                let _ = write!(out, "<{tag}>{}</{tag}>", escaped(formula));
            }
        }
        out.push_str("</tableColumn>");
    }
    out.push_str("</tableColumns><tableStyleInfo");
    if let Some(theme) = &table.theme {
        let _ = write!(out, " name=\"{}\"", escaped(theme));
    }
    for (key, shown) in SHOWN.iter().zip(table.shown) {
        let _ = write!(out, " {key}=\"{}\"", u8::from(shown));
    }
    out.push_str("/></table>");
    out
}
`;

/** addTable, getTable, and the changes of a table. */
export const TABLE_CALLS = String.raw`
/// A table of a worksheet, by its name.
#[derive(Clone, Debug)]
pub struct RustTsTable {
    sheet: RustTsWorksheet,
    name: String,
}

/// The cells of a part of the sheet are emptied: their styles stay.
fn empty_cells(sheet: &mut Sheet, [top, left, bottom, right]: Area) {
    for row in top..=bottom {
        for column in left..=right {
            if sheet.found(row, column).is_some() {
                sheet.cell(row, column).value = None;
            }
        }
    }
}

#[allow(dead_code)]
impl RustTsWorksheet {
    pub fn try_add_table(&self, options: impl serde::Serialize, rows: Vec<RustTsRowData>) -> Result<RustTsTable, RustTsError> {
        let options = json(options);
        let name = text_of(&options, "name");
        let place = place_of(&text_of(&options, "ref"))?;
        let flag = |value: &Value, key: &str, usual: bool| flag_of(value, key).unwrap_or(usual);
        let text = |value: &Value, key: &str| value.get(key).filter(|v| !v.is_null()).map(|_| text_of(value, key));
        let mut columns = Vec::new();
        for (column, number) in options.get("columns").and_then(Value::as_array).into_iter().flatten().zip(0..) {
            let title = text_of(column, "name");
            if title.is_empty() {
                return Err(failure(format!("Column {number} must have a name")));
            }
            let function = text(column, "totalsRowFunction").or_else(|| (number > 0).then(|| String::from("none")));
            if let Some(function) = function.as_ref().filter(|f| !["none", "average", "countNums", "count", "max", "min", "stdDev", "var", "sum", "custom"].contains(&f.as_str())) {
                return Err(failure(format!("Invalid Totals Row Function: {function}")));
            }
            columns.push(TableColumn {
                name: title,
                button: flag(column, "filterButton", false),
                label: text(column, "totalsRowLabel").or_else(|| (number == 0).then(|| String::from("Total"))),
                function,
                formula: text(column, "totalsRowFormula"),
                result: match column.get("totalsRowResult") {
                    Some(Value::Number(n)) => n.as_f64().map(RustTsCellValue::Number),
                    Some(Value::String(text)) => Some(RustTsCellValue::Text(text.clone())),
                    _ => None,
                },
                calculated: None,
                style: column.get("style").filter(|s| !s.is_null()).cloned(),
            });
        }
        if columns.is_empty() {
            return Err(failure(String::from("Table must have column definitions")));
        }
        let style = options.get("style").unwrap_or(&Value::Null);
        let (header, totals) = (flag(&options, "headerRow", true), flag(&options, "totalsRow", false));
        let display = text_of(&options, "displayName");
        let area = [place.0, place.1, place.0, place.1 + columns.len() as u32 - 1];
        let table = Table {
            display: if display.is_empty() { name.clone() } else { display },
            name: name.clone(),
            area,
            header,
            totals,
            theme: Some(text(style, "theme").unwrap_or_else(|| String::from("TableStyleMedium2"))),
            shown: SHOWN.map(|key| flag(style, key, false)),
            columns,
            filters: None,
            waiting: Some(Waiting { place, header, totals, rows: rows.into_iter().map(table_row).collect() }),
        };
        self.with(|s| {
            s.parts.tables.retain(|t| t.name != name);
            s.parts.tables.push(table);
        });
        let table = RustTsTable { sheet: self.clone(), name };
        table.store(None);
        Ok(table)
    }

    pub fn add_table(&self, options: impl serde::Serialize, rows: Vec<RustTsRowData>) -> RustTsTable {
        self.try_add_table(options, rows).unwrap_or_else(|error| error.uncaught())
    }

    pub fn table(&self, name: &str) -> Option<RustTsTable> {
        self.with(|s| s.parts.tables.iter().any(|t| t.name == name)).then(|| RustTsTable { sheet: self.clone(), name: name.to_string() })
    }

    /// The cells stay.
    pub fn remove_table(&self, name: &str) {
        self.with(|s| s.parts.tables.retain(|t| t.name != name));
    }
}

/// A row of a table is an array.
fn table_row(data: RustTsRowData) -> Vec<Option<RustTsCellValue>> {
    match data {
        RustTsRowData::Cells(cells) => cells,
        RustTsRowData::Keys(cells) => cells.into_iter().map(|(_, value)| value).collect(),
    }
}

#[allow(dead_code)]
impl RustTsTable {
    fn with<T>(&self, action: impl FnOnce(&mut Table) -> T) -> T {
        self.sheet.with(|s| action(s.parts.tables.iter_mut().find(|t| t.name == self.name).expect("the table was removed from its worksheet")))
    }

    /// A change that commit() writes in the cells.
    fn change(&self, action: impl FnOnce(&mut Waiting)) {
        self.sheet.with(|s| {
            let at = s.parts.tables.iter().position(|t| t.name == self.name).expect("the table was removed from its worksheet");
            if s.parts.tables[at].waiting.is_none() {
                let table = &s.parts.tables[at];
                let [top, left, _, right] = table.area;
                let (first, last) = table.data();
                let value = |row: u32, column: u32| s.found(row, column).and_then(|c| c.value.clone());
                let rows = (first..=last).map(|row| (left..=right).map(|column| value(row, column)).collect()).collect();
                let waiting = Waiting { place: (top, left), header: table.header, totals: table.totals, rows };
                s.parts.tables[at].waiting = Some(waiting);
            }
            if let Some(waiting) = &mut s.parts.tables[at].waiting {
                action(waiting);
            }
        });
    }

    /// table.addRow(values), or at a place from 0
    pub fn add_row(&self, row: RustTsRowData, at: Option<i32>) {
        self.change(|w| {
            let at = at.map_or(w.rows.len(), |at| if at < 0 { w.rows.len().saturating_sub(at.unsigned_abs() as usize) } else { (at as usize).min(w.rows.len()) });
            w.rows.insert(at, table_row(row));
        });
    }

    pub fn remove_rows(&self, at: i32, count: i32) {
        self.change(|w| {
            let at = if at < 0 { w.rows.len().saturating_sub(at.unsigned_abs() as usize) } else { (at as usize).min(w.rows.len()) };
            let end = (at + count.max(0) as usize).min(w.rows.len());
            w.rows.drain(at..end);
        });
    }

    pub fn commit(&self) {
        let before = self.with(|t| t.waiting.is_some().then_some(t.area));
        if before.is_some() {
            self.store(before);
        }
    }

    /// The table in the cells: its header, its rows and its totals.
    fn store(&self, before: Option<Area>) {
        let mut book = self.sheet.book.open();
        let book = &mut *book;
        let at = book.sheets.iter().position(|s| s.id == self.sheet.id).expect("the worksheet was removed from its workbook");
        let found = book.sheets[at].parts.tables.iter().position(|t| t.name == self.name).expect("the table was removed from its worksheet");
        let table = &mut book.sheets[at].parts.tables[found];
        let Some(waiting) = table.waiting.take() else { return };
        let (top, left) = waiting.place;
        (table.header, table.totals) = (waiting.header, waiting.totals);
        let height = waiting.rows.len() as u32 + u32::from(table.header) + u32::from(table.totals);
        // A table has one row at least, which Excel needs.
        table.area = [top, left, top + height.max(1 + u32::from(table.header) + u32::from(table.totals)) - 1, left + table.columns.len() as u32 - 1];
        let (area, last) = (table.area, table.area[2]);
        let header = table.header.then(|| table.columns.iter().map(|c| Some(RustTsCellValue::Text(c.name.clone()))).collect::<Vec<_>>());
        let totals = table.totals.then(|| table.columns.iter().enumerate().map(|(i, c)| match table.total(c) {
            _ if i == 0 => c.label.clone().map(RustTsCellValue::Text),
            Some(formula) => Some(RustTsCellValue::Formula(Box::new((formula, c.result.clone())))),
            None => None,
        }).collect::<Vec<_>>());
        let styles: Vec<Option<Value>> = table.columns.iter().map(|c| c.style.clone()).collect();
        let styles: Vec<Vec<(usize, u32)>> = styles.iter().map(|style| (0..PARTS.len()).filter_map(|part| {
            let value = style.as_ref()?.get(PARTS[part])?;
            Some((part, book.part(part, value)))
        }).collect()).collect();
        let sheet = &mut book.sheets[at];
        if let Some(before) = before {
            empty_cells(sheet, before);
        }
        let totals = totals.map(|row| (last, row));
        let data = header.into_iter().chain(waiting.rows).zip(top..).map(|(row, number)| (number, row));
        for (row, values) in data.chain(totals) {
            for ((value, styles), column) in values.into_iter().zip(&styles).zip(area[1]..) {
                let cell = sheet.cell(row, column);
                cell.value = value;
                for (part, number) in styles {
                    cell.style.parts[*part] = *number;
                }
            }
        }
    }

    pub fn name(&self) -> String {
        self.name.clone()
    }

    /// The first cell of the table.
    pub fn place(&self) -> String {
        let (row, column) = self.with(|t| t.waiting.as_ref().map_or((t.area[0], t.area[1]), |w| w.place));
        address(row, column)
    }

    pub fn try_set_place(&self, place: &str) -> Result<(), RustTsError> {
        let place = place_of(place)?;
        self.change(|w| w.place = place);
        Ok(())
    }

    pub fn set_place(&self, place: &str) {
        self.try_set_place(place).unwrap_or_else(|error| error.uncaught())
    }

    pub fn header_row(&self) -> bool {
        self.with(|t| t.waiting.as_ref().map_or(t.header, |w| w.header))
    }

    pub fn set_header_row(&self, shown: bool) {
        self.change(|w| w.header = shown);
    }

    pub fn totals_row(&self) -> bool {
        self.with(|t| t.waiting.as_ref().map_or(t.totals, |w| w.totals))
    }

    pub fn set_totals_row(&self, shown: bool) {
        self.change(|w| w.totals = shown);
    }

    pub fn shown(&self, option: usize) -> bool {
        self.with(|t| t.shown[option])
    }

    pub fn set_shown(&self, option: usize, shown: bool) {
        self.with(|t| t.shown[option] = shown);
    }
}
`;

/** The tables of a file. */
export const TABLES_READER = String.raw`
/// An element as the file writes it.
fn node_xml(node: &Node) -> String {
    let inside: String = node.children.iter().map(node_xml).collect();
    let given = node.attributes.trim();
    let space = if given.is_empty() { "" } else { " " };
    format!("<{0}{space}{given}>{1}{inside}</{0}>", node.name, escaped(&node.text))
}

fn read_table(text: &str, styles: &FileStyles) -> Option<Table> {
    let root = Node::of(text);
    let area = area_of(&root.get("ref")?).ok()?;
    let name = root.get("name").or_else(|| root.get("displayName"))?.into_owned();
    let filter = root.child("autoFilter");
    let hidden = |column: usize| filter.map_or(true, |f| f.all("filterColumn").any(|c| c.number("colId") == Some(column as f64) && c.flag("hiddenButton")));
    let columns = root.child("tableColumns")?.all("tableColumn").enumerate().map(|(i, c)| {
        let text = |key: &str| c.get(key).map(|v| v.into_owned());
        let formula = |key: &str| c.child(key).map(|f| f.text.clone());
        TableColumn {
            name: text("name").unwrap_or_default(),
            button: !hidden(i),
            label: text("totalsRowLabel"),
            function: text("totalsRowFunction"),
            formula: formula("totalsRowFormula"),
            result: None,
            calculated: formula("calculatedColumnFormula"),
            style: c.number("dataDxfId").or_else(|| c.number("dxfId")).and_then(|n| styles.changes.get(n as usize)).cloned(),
        }
    }).collect();
    let info = root.child("tableStyleInfo");
    Some(Table {
        display: root.get("displayName").map_or_else(|| name.clone(), |d| d.into_owned()),
        name,
        area,
        header: root.get("headerRowCount").as_deref() != Some("0"),
        totals: root.number("totalsRowCount").unwrap_or(0.0) > 0.0,
        theme: info.and_then(|i| i.get("name")).map(|t| t.into_owned()),
        shown: SHOWN.map(|key| info.map_or(false, |i| i.flag(key))),
        columns,
        filters: filter.map(|f| f.children.iter().map(node_xml).collect()),
        waiting: None,
    })
}
`;
