// The rows and the columns of a worksheet of exceljs that move, and the names of its cells: the Rust text
// that excelRuntime.ts adds to rust_ts/excel.rs. The calls are in excelMoveCalls.ts.

/** The names of some cells. They are kept with the parts of a file (excelParts.ts). */
export const NAMES = String.raw`
/// A name of the workbook: its ranges, each with the name of its sheet.
struct Name {
    name: String,
    areas: Vec<(String, Area)>,
    /// A name that is not a list of ranges, in a file that was read.
    formula: Option<String>,
    /// The sheet that has the name for itself.
    local: Option<u32>,
    hidden: bool,
}

impl Name {
    /// A range that touches another one on a whole side makes one range with it.
    fn add(&mut self, sheet: &str, mut area: Area) {
        let inside = |a: &Area, b: &Area| a[0] >= b[0] && a[2] <= b[2] && a[1] >= b[1] && a[3] <= b[3];
        if self.areas.iter().any(|(s, a)| s == sheet && inside(&area, a)) {
            return;
        }
        let touches = |a: &Area, b: &Area| {
            inside(a, b) || (a[1], a[3]) == (b[1], b[3]) && a[0] <= b[2] + 1 && b[0] <= a[2] + 1 || (a[0], a[2]) == (b[0], b[2]) && a[1] <= b[3] + 1 && b[1] <= a[3] + 1
        };
        while let Some(at) = self.areas.iter().position(|(s, a)| s == sheet && touches(a, &area)) {
            let (_, other) = self.areas.remove(at);
            area = [area[0].min(other[0]), area[1].min(other[1]), area[2].max(other[2]), area[3].max(other[3])];
        }
        self.areas.push((sheet.to_string(), area));
    }

    /// One cell without the name: the rest of its range is cut around it.
    fn remove(&mut self, sheet: &str, (row, column): (u32, u32)) {
        let (found, kept): (Vec<_>, Vec<_>) = std::mem::take(&mut self.areas).into_iter().partition(|(s, a)| s == sheet && (a[0]..=a[2]).contains(&row) && (a[1]..=a[3]).contains(&column));
        self.areas = kept;
        for (_, [top, left, bottom, right]) in found {
            for area in [[top, left, row - 1, right], [row + 1, left, bottom, right], [row, left, row, column - 1], [row, column + 1, row, right]] {
                if area[0] <= area[2] && area[1] <= area[3] {
                    self.areas.push((sheet.to_string(), area));
                }
            }
        }
    }
}

/// Sheet!$A$1:$B$2, or 'Sheet 1'!$A$1
fn named_area(text: &str) -> Option<(String, Area)> {
    let (sheet, range) = text.trim().rsplit_once('!')?;
    let sheet = sheet.strip_prefix('\'').and_then(|s| s.strip_suffix('\'')).map_or_else(|| sheet.to_string(), |s| s.replace("''", "'"));
    Some((sheet, area_of(range).ok()?))
}

impl Book {
    fn named(&mut self, name: &str) -> &mut Name {
        let at = self.names.iter().position(|n| n.name == name && n.local.is_none()).unwrap_or_else(|| {
            self.names.push(Name { name: name.to_string(), areas: Vec::new(), formula: None, local: None, hidden: false });
            self.names.len() - 1
        });
        &mut self.names[at]
    }
}

/// The elements of the names that the program or the file gives.
fn given_names_xml(book: &Book) -> String {
    let mut out = String::new();
    for name in &book.names {
        let mut areas: Vec<&(String, Area)> = name.areas.iter().collect();
        areas.sort_by_key(|(_, a)| (a[0], a[1]));
        let ranges = areas.iter().map(|(sheet, [top, left, bottom, right])| {
            let place = |row: &u32, column: &u32| ["$", &letters(*column), "$", &row.to_string()].concat();
            let first = format!("'{}'!{}", sheet.replace('\'', "''"), place(top, left));
            if (top, left) == (bottom, right) { first } else { format!("{first}:{}", place(bottom, right)) }
        });
        let text = name.formula.clone().unwrap_or_else(|| ranges.collect::<Vec<_>>().join(","));
        if text.is_empty() {
            continue;
        }
        let _ = write!(out, "<definedName name=\"{}\"", escaped(&name.name));
        // The number of the sheet is its place in the workbook.
        if let Some(at) = name.local.and_then(|id| book.sheets.iter().position(|s| s.id == id)) {
            let _ = write!(out, " localSheetId=\"{at}\"");
        }
        let _ = write!(out, "{}>{}</definedName>", if name.hidden { " hidden=\"1\"" } else { "" }, escaped(&text));
    }
    out
}

#[allow(dead_code)]
impl RustTsWorkbook {
    /// book.definedNames.add("Sales!$A$1:$B$9", "prices")
    pub fn try_add_name(&self, place: &str, name: &str) -> Result<(), RustTsError> {
        let (sheet, area) = named_area(place).ok_or_else(|| failure(format!("Invalid Address: {place}")))?;
        self.open().named(name).add(&sheet, area);
        Ok(())
    }

    pub fn add_name(&self, place: &str, name: &str) {
        self.try_add_name(place, name).unwrap_or_else(|error| error.uncaught())
    }

    pub fn try_remove_name(&self, place: &str, name: &str) -> Result<(), RustTsError> {
        let (sheet, [top, left, bottom, right]) = named_area(place).ok_or_else(|| failure(format!("Invalid Address: {place}")))?;
        let mut book = self.open();
        let name = book.named(name);
        for row in top..=bottom {
            (left..=right).for_each(|column| name.remove(&sheet, (row, column)));
        }
        Ok(())
    }

    pub fn remove_name(&self, place: &str, name: &str) {
        self.try_remove_name(place, name).unwrap_or_else(|error| error.uncaught())
    }
}

#[allow(dead_code)]
impl RustTsCell {
    fn sheet_name(&self) -> String {
        self.sheet.with(|s| s.name.clone())
    }

    pub fn add_name(&self, name: &str) {
        let sheet = self.sheet_name();
        self.sheet.book.open().named(name).add(&sheet, [self.row, self.column, self.row, self.column]);
    }

    pub fn remove_name(&self, name: &str) {
        let sheet = self.sheet_name();
        self.sheet.book.open().named(name).remove(&sheet, (self.row, self.column));
    }

    pub fn remove_all_names(&self) {
        let sheet = self.sheet_name();
        self.sheet.book.open().names.iter_mut().for_each(|n| n.remove(&sheet, (self.row, self.column)));
    }

    /// cell.name = "total": its only name.
    pub fn set_name(&self, name: &str) {
        self.remove_all_names();
        self.add_name(name);
    }

    pub fn names(&self) -> Vec<String> {
        let sheet = self.sheet_name();
        let holds = |(s, a): &(String, Area)| *s == sheet && (a[0]..=a[2]).contains(&self.row) && (a[1]..=a[3]).contains(&self.column);
        self.sheet.book.open().names.iter().filter(|n| n.areas.iter().any(holds)).map(|n| n.name.clone()).collect()
    }
}
`;

/** The names of a file, but the areas and the titles to print. */
export const NAMES_READER = String.raw`
fn read_given_names(names: &Node, book: &mut Book) {
    for node in names.all("definedName") {
        let Some(name) = node.get("name").filter(|n| !n.starts_with("_xlnm.")) else { continue };
        let local = node.number("localSheetId").and_then(|at| book.sheets.get(at as usize)).map(|s| s.id);
        // A comma in quotes is a part of the name of a sheet.
        let mut quoted = false;
        let ranges: Option<Vec<_>> = node.text.split(|c: char| { quoted ^= c == '\''; c == ',' && !quoted }).map(named_area).collect();
        let (areas, formula) = match ranges {
            Some(areas) => (areas, None),
            None => (Vec::new(), Some(node.text.clone())),
        };
        book.names.push(Name { name: name.into_owned(), areas, formula, local, hidden: node.flag("hidden") });
    }
}
`;

/** insertRow, spliceRows, spliceColumns, duplicateRow, and the style of a new row. */
export const MOVES = String.raw`
/// The values of a new row: in the order of the columns, or by their keys.
#[derive(Clone, Debug)]
#[allow(dead_code)]
pub enum RustTsRowData {
    Cells(Vec<Option<RustTsCellValue>>),
    Keys(Vec<(String, Option<RustTsCellValue>)>),
}

#[allow(dead_code)]
impl RustTsRowData {
    pub fn of(cells: &[&dyn RustTsCellData]) -> Self {
        Self::Cells(rust_ts_cells(cells))
    }

    pub fn cells(cells: Vec<Option<RustTsCellValue>>) -> Self {
        Self::Cells(cells)
    }

    pub fn keys(cells: &[(&str, &dyn RustTsCellData)]) -> Self {
        Self::Keys(cells.iter().map(|(key, value)| (key.to_string(), value.cell())).collect())
    }
}

/// Some rows, or some columns, that take the place of others.
#[derive(Clone, Copy)]
struct Splice {
    start: u32,
    removed: u32,
    added: u32,
}

impl Splice {
    /// The new place of a line, nothing when it is removed.
    fn line(self, line: u32) -> Option<u32> {
        if line < self.start { Some(line) } else if line - self.start < self.removed { None } else { Some(line - self.removed + self.added) }
    }

    /// The first and the last line of a range: lines that are put inside make it longer.
    fn span(self, from: u32, to: u32) -> Option<(u32, u32)> {
        let from = self.line(from).unwrap_or(self.start + self.added);
        let to = self.line(to).unwrap_or(self.start - 1);
        (from <= to).then_some((from, to))
    }

    fn rows(self, [top, left, bottom, right]: Area) -> Option<Area> {
        self.span(top, bottom).map(|(top, bottom)| [top, left, bottom, right])
    }

    fn columns(self, [top, left, bottom, right]: Area) -> Option<Area> {
        self.span(left, right).map(|(left, right)| [top, left, bottom, right])
    }
}

impl Sheet {
    /// The merged ranges, out of the cells: put_merges gives them back.
    fn lift_merges(&mut self) -> Vec<Area> {
        if self.merges.is_empty() {
            return Vec::new();
        }
        for cell in self.rows.values_mut().flat_map(|r| r.cells.iter_mut().flatten()) {
            if let Some(RustTsCellValue::Merged(..)) = cell.value {
                cell.value = None;
            }
        }
        std::mem::take(&mut self.merges)
    }

    fn put_merges(&mut self, areas: impl Iterator<Item = Area>) {
        for area in areas {
            let [top, left, bottom, right] = area;
            if (top, left) == (bottom, right) {
                continue;
            }
            for row in top..=bottom {
                for column in left..=right {
                    if (row, column) != (top, left) {
                        self.cell(row, column).value = Some(RustTsCellValue::Merged(top, left));
                    }
                }
            }
            self.merges.push(area);
        }
    }

    /// What a cell holds moves with it. Formulas, conditional formats, filters and images stay, as in exceljs.
    fn splice_rows(&mut self, by: Splice) {
        let merges = self.lift_merges();
        let heights: Vec<Option<f64>> = (by.start..by.start + by.added).map(|r| self.rows.get(&r).and_then(|r| r.height)).collect();
        for (row, held) in self.rows.split_off(&by.start) {
            if let Some(row) = by.line(row) {
                self.rows.insert(row, held);
            }
        }
        // exceljs gives a new row the height of the one that stood there.
        for (height, row) in heights.into_iter().zip(by.start..) {
            self.row(row).height = height;
        }
        self.parts.notes = std::mem::take(&mut self.parts.notes).into_iter().filter_map(|((row, column), note)| Some(((by.line(row)?, column), note))).collect();
        self.validations = std::mem::take(&mut self.validations).into_iter().filter_map(|((column, row), rule)| Some(((column, by.line(row)?), rule))).collect();
        self.breaks = std::mem::take(&mut self.breaks).into_iter().filter_map(|(row, min, max)| Some((by.line(row)?, min, max))).collect();
        self.parts.tables.retain_mut(|t| {
            let (top, bottom) = (t.area[0], t.area[2]);
            // Without its header or its rows, the cells are not a table any more.
            let Some(area) = by.rows(t.area).filter(|_| !t.header || by.line(top).is_some()) else { return false };
            t.totals = t.totals && by.line(bottom).is_some();
            t.area = area;
            area[2] - area[0] + 1 > u32::from(t.header) + u32::from(t.totals)
        });
        self.put_merges(merges.into_iter().filter_map(|m| by.rows(m)));
    }

    fn splice_columns(&mut self, by: Splice) {
        let merges = self.lift_merges();
        let at = by.start as usize - 1;
        let (removed, added) = (by.removed as usize, by.added as usize);
        for row in self.rows.values_mut().filter(|r| r.cells.len() > at) {
            let end = (at + removed).min(row.cells.len());
            row.cells.splice(at..end, std::iter::repeat_with(|| None).take(added));
        }
        if self.columns.len() > at {
            let end = (at + removed).min(self.columns.len());
            self.columns.splice(at..end, std::iter::repeat_with(Column::default).take(added));
        }
        self.keys = std::mem::take(&mut self.keys).into_iter().filter_map(|(key, column)| Some((key, by.line(column)?))).collect();
        self.parts.notes = std::mem::take(&mut self.parts.notes).into_iter().filter_map(|((row, column), note)| Some(((row, by.line(column)?), note))).collect();
        self.validations = std::mem::take(&mut self.validations).into_iter().filter_map(|((column, row), rule)| Some(((by.line(column)?, row), rule))).collect();
        let mut titles = Vec::new();
        self.parts.tables.retain_mut(|t| {
            let [top, left, _, right] = t.area;
            let Some(area) = by.columns(t.area) else { return false };
            let mut number = left;
            t.columns.retain(|_| { number += 1; by.line(number - 1).is_some() });
            if t.columns.len() as u32 != right - left + 1 || area[3] - area[1] != right - left {
                t.filters = None;
            }
            // Columns that are put inside the table get a name, which their header shows.
            for column in by.start..by.start + (area[3] - area[1] + 1).saturating_sub(t.columns.len() as u32) {
                let name = (1..).map(|n| format!("Column{n}")).find(|n| t.columns.iter().all(|c| c.name != *n)).unwrap_or_default();
                if t.header {
                    titles.push((top, column, name.clone()));
                }
                t.columns.insert((column - area[1]) as usize, TableColumn { name, button: false, label: None, function: None, formula: None, result: None, calculated: None, style: None });
            }
            t.area = area;
            true
        });
        for (row, column, name) in titles {
            self.cell(row, column).value = Some(RustTsCellValue::Text(name));
        }
        self.put_merges(merges.into_iter().filter_map(|m| by.columns(m)));
    }

    /// The height and the styles of another row. "+": those of its empty cells too.
    fn copy_style(&mut self, from: u32, to: u32, empty: bool) {
        let Some(source) = self.rows.get(&from) else { return };
        let (style, height) = (source.style, source.height);
        let cells: Vec<(u32, Style)> = source.cells.iter().zip(1..).filter_map(|(c, n)| c.as_ref().filter(|c| empty || c.value.is_some()).map(|c| (n, c.style))).collect();
        let row = self.row(to);
        row.style = style;
        row.height = height;
        for (column, style) in cells {
            self.cell(to, column).style = style;
        }
    }
}

#[allow(dead_code)]
impl RustTsRow {
    /// sheet.addRow(values, "i"): the style of the row above.
    pub fn inherit(self, style: &str) -> RustTsRow {
        if style.starts_with('i') {
            self.sheet.with(|s| s.copy_style(self.row - 1, self.row, style.ends_with('+')));
        }
        self
    }

    fn fill_data(&self, data: RustTsRowData) {
        match data {
            RustTsRowData::Cells(cells) => self.fill_cells(cells),
            RustTsRowData::Keys(cells) => self.fill_keys(&cells.iter().map(|(key, value)| (key.as_str(), value as &dyn RustTsCellData)).collect::<Vec<_>>()),
        }
    }
}

#[allow(dead_code)]
impl RustTsWorksheet {
    /// The names move with the cells.
    fn move_names(&self, moved: impl Fn(Area) -> Option<Area>) {
        let sheet = self.with(|s| s.name.clone());
        for name in &mut self.book.open().names {
            name.areas = std::mem::take(&mut name.areas).into_iter().filter_map(|(s, area)| if s == sheet { Some((s, moved(area)?)) } else { Some((s, area)) }).collect();
        }
    }

    /// sheet.spliceRows(start, count, ...rows)
    pub fn try_splice_rows(&self, start: i32, count: i32, rows: Vec<RustTsRowData>) -> Result<(), RustTsError> {
        let by = Splice { start: row_number(i64::from(start))?, removed: count.max(0) as u32, added: rows.len() as u32 };
        let last = self.with(|s| s.last_row());
        row_number((i64::from(last) - i64::from(by.removed)).max(i64::from(start) - 1) + i64::from(by.added)).or_else(|e| if by.added == 0 { Ok(0) } else { Err(e) })?;
        self.with(|s| s.splice_rows(by));
        self.move_names(|area| by.rows(area));
        for (data, row) in rows.into_iter().zip(by.start..) {
            self.row_at(row).fill_data(data);
        }
        Ok(())
    }

    pub fn splice_rows(&self, start: i32, count: i32, rows: Vec<RustTsRowData>) {
        self.try_splice_rows(start, count, rows).unwrap_or_else(|error| error.uncaught())
    }

    /// The style comes from the row above ("i") or from the row below ("o").
    pub fn try_insert_rows(&self, start: i32, rows: Vec<RustTsRowData>, style: &str) -> Result<Vec<RustTsRow>, RustTsError> {
        let count = rows.len() as u32;
        self.try_splice_rows(start, 0, rows)?;
        let first = start as u32;
        self.with(|s| for row in first..first + count {
            match style.as_bytes().first() {
                Some(b'i') => s.copy_style(first - 1, row, style.ends_with('+')),
                Some(b'o') => s.copy_style(row + count, row, style.ends_with('+')),
                _ => {}
            }
        });
        Ok((first..first + count).map(|row| self.row_at(row)).collect())
    }

    pub fn insert_rows(&self, start: i32, rows: Vec<RustTsRowData>, style: &str) -> Vec<RustTsRow> {
        self.try_insert_rows(start, rows, style).unwrap_or_else(|error| error.uncaught())
    }

    pub fn try_insert_row(&self, start: i32, row: RustTsRowData, style: &str) -> Result<RustTsRow, RustTsError> {
        self.try_insert_rows(start, vec![row], style)?;
        Ok(self.row_at(start as u32))
    }

    pub fn insert_row(&self, start: i32, row: RustTsRowData, style: &str) -> RustTsRow {
        self.try_insert_row(start, row, style).unwrap_or_else(|error| error.uncaught())
    }

    /// sheet.duplicateRow(row, count, insert): the copies come after the row, or take the place of the next ones.
    pub fn try_duplicate_row(&self, row: i32, count: i32, insert: bool) -> Result<(), RustTsError> {
        let source = row_number(i64::from(row))?;
        let count = count.max(0);
        let values: Vec<Option<RustTsCellValue>> = self.with(|s| {
            let columns = s.rows.get(&source).map_or(0, |r| r.cells.len() as u32);
            (1..=columns).map(|c| { let (row, column) = s.master(source, c); s.found(row, column).and_then(|c| c.value.clone()) }).collect()
        });
        if count == 0 {
            return Ok(());
        }
        self.try_splice_rows(row + 1, if insert { 0 } else { count }, vec![RustTsRowData::Cells(values); count as usize])?;
        self.with(|s| (1..=count as u32).for_each(|n| s.copy_style(source, source + n, true)));
        Ok(())
    }

    pub fn duplicate_row(&self, row: i32, count: i32, insert: bool) {
        self.try_duplicate_row(row, count, insert).unwrap_or_else(|error| error.uncaught())
    }

    /// sheet.spliceColumns(start, count, ...columns): the values of a column, from the first row.
    pub fn try_splice_columns(&self, start: i32, count: i32, columns: Vec<RustTsRowData>) -> Result<(), RustTsError> {
        let by = Splice { start: column_number(i64::from(start))?, removed: count.max(0) as u32, added: columns.len() as u32 };
        let last = self.with(|s| s.rows.values().map(|r| r.cells.len()).max().unwrap_or(0).max(s.columns.len()));
        column_number((last as i64 - i64::from(by.removed)).max(i64::from(start) - 1) + i64::from(by.added)).or_else(|e| if by.added == 0 { Ok(0) } else { Err(e) })?;
        self.with(|s| {
            s.splice_columns(by);
            let rows = s.last_row();
            for (data, column) in columns.into_iter().zip(by.start..) {
                let RustTsRowData::Cells(cells) = data else { continue };
                for (value, row) in cells.into_iter().zip(1..=rows) {
                    if value.is_some() {
                        *s.cell(row, column) = Cell { value, style: Style::default() };
                    }
                }
            }
        });
        self.move_names(|area| by.columns(area));
        Ok(())
    }

    pub fn splice_columns(&self, start: i32, count: i32, columns: Vec<RustTsRowData>) {
        self.try_splice_columns(start, count, columns).unwrap_or_else(|error| error.uncaught())
    }
}
`;
