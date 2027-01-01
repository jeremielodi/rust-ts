// The pivot tables of a worksheet: the Rust text that excelRuntime.ts adds to rust_ts/excel.rs. exceljs has
// none: sheet.addPivotTable is a method of rust-ts, and its calls are in excelPivotCalls.ts.
//
// The totals are computed when the program makes the table, and written in the cells: a viewer that
// computes nothing shows them. Excel computes them again when it opens the file (refreshOnLoad).

/** The model of a pivot table and its documents, kept with the parts of a file (excelParts.ts). */
export const PIVOTS = String.raw`
/// A column of the source. The items are its distinct values, for a field that makes rows, columns or filters.
struct PivotField {
    name: String,
    axis: Option<&'static str>,
    items: Vec<Option<RustTsCellValue>>,
}

struct PivotValue {
    field: usize,
    metric: String,
    name: String,
    format: Option<String>,
}

/// A row or a column of the table: the items of its fields, from the outer one.
struct PivotLine {
    path: Vec<usize>,
    kind: PivotKind,
}

#[derive(Clone, Copy, PartialEq)]
enum PivotKind {
    Items,
    Subtotal,
    Grand,
}

struct PivotModel {
    source: u32,
    fields: Vec<PivotField>,
    rows: Vec<usize>,
    columns: Vec<usize>,
    filters: Vec<usize>,
    values: Vec<PivotValue>,
    row_lines: Vec<PivotLine>,
    column_lines: Vec<PivotLine>,
    /// Without its filters.
    area: Area,
    header: u32,
}

enum PivotBody {
    Made(PivotModel),
    /// The documents of a file that was read: the table, the definition of its cache, and the number formats that they name.
    Kept { table: String, cache: String, formats: HashMap<u32, String> },
}

struct Pivot {
    name: Option<String>,
    body: PivotBody,
}

/// The numbers of the pivot tables of a sheet: no other one of the workbook has them.
fn pivot_numbers(sheet: &Sheet, book: &Book) -> std::ops::Range<usize> {
    let before: usize = book.sheets.iter().take_while(|s| s.id != sheet.id).map(|s| s.parts.pivots.len()).sum();
    before + 1..before + 1 + sheet.parts.pivots.len()
}

/// The caches, which the workbook names after its sheets.
fn pivot_caches_xml(book: &Book) -> String {
    let count: usize = book.sheets.iter().map(|s| s.parts.pivots.len()).sum();
    let caches: String = (1..=count).map(|n| format!("<pivotCache cacheId=\"{n}\" r:id=\"rId{}\"/>", book.sheets.len() + n)).collect();
    if count == 0 { caches } else { format!("<pivotCaches>{caches}</pivotCaches>") }
}

fn pivot_cache_relations(book: &Book) -> Vec<String> {
    let count: usize = book.sheets.iter().map(|s| s.parts.pivots.len()).sum();
    (1..=count).map(|n| format!("Type=\"{RELATIONS}/pivotCacheDefinition\" Target=\"pivotCache/pivotCacheDefinition{n}.xml\"")).collect()
}

/// "2026-01-31T12:00:00"
fn pivot_date(days: f64) -> String {
    let seconds = (days * 86_400.0).round() as i64;
    let (day, second) = (seconds.div_euclid(86_400) - 25_569, seconds.rem_euclid(86_400));
    // The days since 0000-03-01, in eras of 400 years.
    let all = day + 719_468;
    let (era, inside) = (all.div_euclid(146_097), all.rem_euclid(146_097));
    let year = (inside - inside / 1_460 + inside / 36_524 - inside / 146_096) / 365;
    let rest = inside - (365 * year + year / 4 - year / 100);
    let month = (5 * rest + 2) / 153;
    let (day, month) = (rest - (153 * month + 2) / 5 + 1, if month < 10 { month + 3 } else { month - 9 });
    let year = year + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}", second / 3_600, second / 60 % 60, second % 60)
}

/// The values of a field, with the kinds that Excel wants to know before it reads them.
fn pivot_items_xml(out: &mut String, items: &[Option<RustTsCellValue>]) {
    let (mut texts, mut numbers, mut dates, mut blanks) = (false, Vec::new(), Vec::new(), false);
    let mut inside = String::new();
    for item in items {
        let _ = match item {
            Some(RustTsCellValue::Number(n)) => {
                numbers.push(*n);
                write!(inside, "<n v=\"{n}\"/>")
            }
            Some(RustTsCellValue::Date(days)) => {
                dates.push(*days);
                write!(inside, "<d v=\"{}\"/>", pivot_date(*days))
            }
            Some(RustTsCellValue::Bool(flag)) => {
                texts = true;
                write!(inside, "<b v=\"{}\"/>", i32::from(*flag))
            }
            Some(other) => {
                texts = true;
                write!(inside, "<s v=\"{}\"/>", escaped(&pivot_text(Some(other))))
            }
            None => {
                blanks = true;
                write!(inside, "<m/>")
            }
        };
    }
    let mut given = String::new();
    let least = |all: &[f64]| all.iter().copied().fold(f64::INFINITY, f64::min);
    let most = |all: &[f64]| all.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    if !texts && !blanks {
        given.push_str(" containsSemiMixedTypes=\"0\"");
    }
    if !dates.is_empty() && !texts && numbers.is_empty() {
        given.push_str(" containsNonDate=\"0\"");
    }
    if !dates.is_empty() {
        given.push_str(" containsDate=\"1\"");
    }
    if !texts {
        given.push_str(" containsString=\"0\"");
    }
    if blanks {
        given.push_str(" containsBlank=\"1\"");
    }
    if [texts, !numbers.is_empty(), !dates.is_empty()].iter().filter(|k| **k).count() > 1 {
        given.push_str(" containsMixedTypes=\"1\"");
    }
    if !numbers.is_empty() {
        let whole = if numbers.iter().all(|n| n.fract() == 0.0) { " containsInteger=\"1\"" } else { "" };
        let _ = write!(given, " containsNumber=\"1\"{whole} minValue=\"{}\" maxValue=\"{}\"", least(&numbers), most(&numbers));
    }
    if !dates.is_empty() {
        let _ = write!(given, " minDate=\"{}\" maxDate=\"{}\"", pivot_date(least(&dates)), pivot_date(most(&dates).floor() + 1.0));
    }
    let _ = write!(out, "<sharedItems{given} count=\"{}\">{inside}</sharedItems>", items.len());
}

/// The source of a table: its cells, and the values of the fields.
fn pivot_cache_xml(pivot: &PivotModel, book: &Book) -> String {
    let (name, last) = book.sheets.iter().find(|s| s.id == pivot.source).map_or_else(|| (String::new(), 1), |s| (s.name.clone(), s.filled(false).last().copied().unwrap_or(1)));
    let mut out = format!("{HEAD}<pivotCacheDefinition xmlns=\"{MAIN}\" saveData=\"0\" refreshOnLoad=\"1\" refreshedBy=\"rust-ts\" createdVersion=\"6\" refreshedVersion=\"6\" minRefreshableVersion=\"3\"><cacheSource type=\"worksheet\"><worksheetSource ref=\"{}\" sheet=\"{}\"/></cacheSource><cacheFields count=\"{}\">", range([1, 1, last, pivot.fields.len() as u32]), escaped(&name), pivot.fields.len());
    for field in &pivot.fields {
        let _ = write!(out, "<cacheField name=\"{}\" numFmtId=\"0\">", escaped(&field.name));
        if field.axis.is_some() {
            pivot_items_xml(&mut out, &field.items);
        } else {
            out.push_str("<sharedItems/>");
        }
        out.push_str("</cacheField>");
    }
    out.push_str("</cacheFields></pivotCacheDefinition>");
    out
}

/// The lines of an axis. A line repeats the first items of the line before it.
fn pivot_lines_xml(out: &mut String, tag: &str, lines: &[PivotLine], fields: usize, values: usize, rows: bool) {
    let mut inside = String::new();
    let mut count = 0;
    let item = |n: usize| if n == 0 { String::from("<x/>") } else { format!("<x v=\"{n}\"/>") };
    let mut before: &[usize] = &[];
    for line in lines {
        for value in 0..values {
            count += 1;
            let mut given = match line.kind {
                PivotKind::Items => String::new(),
                PivotKind::Subtotal => String::from(" t=\"default\""),
                PivotKind::Grand => String::from(" t=\"grand\""),
            };
            let same = line.path.iter().zip(before).take_while(|(a, b)| a == b).count();
            // The rows of an outer item come under it, and a subtotal names its own item.
            let skip = match line.kind {
                PivotKind::Grand => 0,
                PivotKind::Subtotal => line.path.len() - 1,
                PivotKind::Items if rows => line.path.len().saturating_sub(1),
                PivotKind::Items => if value > 0 { fields } else { same.min(line.path.len()) },
            };
            if skip > 0 {
                let _ = write!(given, " r=\"{skip}\"");
            }
            if value > 0 {
                let _ = write!(given, " i=\"{value}\"");
            }
            let mut items: String = line.path.iter().skip(skip).map(|n| item(*n)).collect();
            if line.kind == PivotKind::Grand {
                items = item(0);
            } else if values > 1 && line.kind == PivotKind::Items {
                items.push_str(&item(value));
            }
            let _ = if items.is_empty() { write!(inside, "<i{given}/>") } else { write!(inside, "<i{given}>{items}</i>") };
        }
        before = &line.path;
    }
    let _ = write!(out, "<{tag} count=\"{count}\">{inside}</{tag}>");
}

fn pivot_xml(pivot: &PivotModel, name: &str, number: usize, formats: &mut Formats) -> String {
    let captions = |fields: &[usize]| escaped(&fields.iter().map(|f| pivot.fields[*f].name.as_str()).collect::<Vec<_>>().join(" / "));
    let mut out = format!("{HEAD}<pivotTableDefinition xmlns=\"{MAIN}\" name=\"{}\" cacheId=\"{number}\" applyNumberFormats=\"0\" applyBorderFormats=\"0\" applyFontFormats=\"0\" applyPatternFormats=\"0\" applyAlignmentFormats=\"0\" applyWidthHeightFormats=\"1\" dataCaption=\"Values\" updatedVersion=\"6\" minRefreshableVersion=\"3\" useAutoFormatting=\"1\" itemPrintTitles=\"1\" createdVersion=\"6\" indent=\"0\" outline=\"1\" outlineData=\"1\" multipleFieldFilters=\"0\" rowHeaderCaption=\"{}\"", escaped(name), captions(&pivot.rows));
    if !pivot.columns.is_empty() {
        let _ = write!(out, " colHeaderCaption=\"{}\"", captions(&pivot.columns));
    }
    let several = pivot.values.len() > 1;
    let pages = if pivot.filters.is_empty() { String::new() } else { format!(" rowPageCount=\"{}\" colPageCount=\"1\"", pivot.filters.len()) };
    let _ = write!(out, "><location ref=\"{}\" firstHeaderRow=\"{}\" firstDataRow=\"{}\" firstDataCol=\"1\"{pages}/>", range(pivot.area), i32::from(!(pivot.columns.is_empty() && several)), pivot.header);
    let _ = write!(out, "<pivotFields count=\"{}\">", pivot.fields.len());
    for (field, at) in pivot.fields.iter().zip(0..) {
        let data = if pivot.values.iter().any(|v| v.field == at) { " dataField=\"1\"" } else { "" };
        match field.axis {
            Some(axis) => {
                let _ = write!(out, "<pivotField axis=\"{axis}\"{data} showAll=\"0\" sortType=\"ascending\"><items count=\"{}\">", field.items.len() + 1);
                for item in 0..field.items.len() {
                    let _ = write!(out, "<item x=\"{item}\"/>");
                }
                out.push_str("<item t=\"default\"/></items></pivotField>");
            }
            None => { let _ = write!(out, "<pivotField{data} showAll=\"0\"/>"); }
        }
    }
    out.push_str("</pivotFields>");
    let fields = |out: &mut String, tag: &str, fields: &[usize], values: bool| {
        let mut inside: String = fields.iter().map(|f| format!("<field x=\"{f}\"/>")).collect();
        if values {
            inside.push_str("<field x=\"-2\"/>");
        }
        if !inside.is_empty() {
            let _ = write!(out, "<{tag} count=\"{}\">{inside}</{tag}>", fields.len() + usize::from(values));
        }
    };
    fields(&mut out, "rowFields", &pivot.rows, false);
    pivot_lines_xml(&mut out, "rowItems", &pivot.row_lines, pivot.rows.len(), 1, true);
    fields(&mut out, "colFields", &pivot.columns, several);
    pivot_lines_xml(&mut out, "colItems", &pivot.column_lines, pivot.columns.len(), pivot.values.len(), false);
    if !pivot.filters.is_empty() {
        let inside: String = pivot.filters.iter().map(|f| format!("<pageField fld=\"{f}\" hier=\"-1\"/>")).collect();
        let _ = write!(out, "<pageFields count=\"{}\">{inside}</pageFields>", pivot.filters.len());
    }
    let _ = write!(out, "<dataFields count=\"{}\">", pivot.values.len());
    for value in &pivot.values {
        let _ = write!(out, "<dataField name=\"{}\" fld=\"{}\"", escaped(&value.name), value.field);
        if value.metric != "sum" {
            let _ = write!(out, " subtotal=\"{}\"", value.metric);
        }
        out.push_str(" baseField=\"0\" baseItem=\"0\"");
        if let Some(format) = &value.format {
            let _ = write!(out, " numFmtId=\"{}\"", format_number(format, &mut formats.formats));
        }
        out.push_str("/>");
    }
    out.push_str("</dataFields><pivotTableStyleInfo name=\"PivotStyleLight16\" showRowHeaders=\"1\" showColHeaders=\"1\" showRowStripes=\"0\" showColStripes=\"0\" showLastColumn=\"1\"/>");
    // Without this, Excel adds a row for the title of the values.
    out.push_str("<extLst><ext uri=\"{962EF5D1-5CA2-4c93-8EF4-DBF5C05439D2}\" xmlns:x14=\"http://schemas.microsoft.com/office/spreadsheetml/2009/9/main\"><x14:pivotTableDefinition hideValuesRow=\"1\"/></ext></extLst></pivotTableDefinition>");
    out
}

/// The text of a value, as the head of a column or an item.
fn pivot_text(value: Option<&RustTsCellValue>) -> String {
    match value {
        None | Some(RustTsCellValue::Empty | RustTsCellValue::Merged(..)) => String::from("(blank)"),
        Some(RustTsCellValue::Number(n) | RustTsCellValue::Date(n)) => n.to_string(),
        Some(RustTsCellValue::Text(text) | RustTsCellValue::Error(text)) => text.clone(),
        Some(RustTsCellValue::Bool(flag)) => String::from(if *flag { "TRUE" } else { "FALSE" }),
        Some(RustTsCellValue::Link(link)) => link.0.clone(),
        Some(RustTsCellValue::Rich(texts)) => texts.iter().map(|t| t.0.as_str()).collect(),
        Some(RustTsCellValue::Formula(formula)) => pivot_text(formula.1.as_ref()),
    }
}

/// The table and its cache, then the format numbers that the workbook gives them.
fn pivot_files_xml(pivot: &Pivot, number: usize, book: &Book, formats: &mut Formats) -> (String, String) {
    match &pivot.body {
        PivotBody::Made(model) => {
            // A file that was read can have this name already.
            let taken = |name: &str| book.sheets.iter().flat_map(|s| &s.parts.pivots).any(|p| p.name.as_deref() == Some(name));
            let usual = (number..).step_by(100).map(|n| format!("PivotTable{n}")).find(|n| !taken(n)).unwrap_or_default();
            (pivot_xml(model, pivot.name.as_deref().unwrap_or(&usual), number, formats), pivot_cache_xml(model, book))
        }
        PivotBody::Kept { table, cache, formats: known } => {
            let mut numbered = |text: &str| {
                let mut parts = text.split(" numFmtId=\"");
                let mut out = parts.next().unwrap_or_default().to_string();
                for part in parts {
                    let (id, rest) = part.split_once('"').unwrap_or((part, ""));
                    let id = id.parse().ok().and_then(|id: u32| known.get(&id)).map_or_else(|| id.to_string(), |f| format_number(f, &mut formats.formats).to_string());
                    let _ = write!(out, " numFmtId=\"{id}\"{rest}");
                }
                out
            };
            (numbered(table).replacen("{cache}", &number.to_string(), 1), numbered(cache))
        }
    }
}
`;

/** sheet.addPivotTable({ source, rows, columns, values, at }) */
export const PIVOT_CALLS = String.raw`
/// What the values of a group give.
#[derive(Clone)]
struct PivotSum {
    /// The cells that are not empty, and the numbers.
    count: f64,
    numbers: f64,
    sum: f64,
    product: f64,
    least: f64,
    most: f64,
    mean: f64,
    squares: f64,
}

impl PivotSum {
    fn new() -> PivotSum {
        PivotSum { count: 0.0, numbers: 0.0, sum: 0.0, product: 1.0, least: f64::INFINITY, most: f64::NEG_INFINITY, mean: 0.0, squares: 0.0 }
    }

    fn add(&mut self, value: Option<&RustTsCellValue>) {
        let Some(value) = value else { return };
        self.count += 1.0;
        let (RustTsCellValue::Number(n) | RustTsCellValue::Date(n)) = value else { return };
        self.numbers += 1.0;
        self.sum += n;
        self.product *= n;
        self.least = self.least.min(*n);
        self.most = self.most.max(*n);
        let away = n - self.mean;
        self.mean += away / self.numbers;
        self.squares += away * (n - self.mean);
    }

    /// Nothing for a group whose cells are all empty.
    fn result(&self, metric: &str) -> Option<RustTsCellValue> {
        if self.count == 0.0 {
            return None;
        }
        let some = |n: f64| if self.numbers > 0.0 { n } else { 0.0 };
        let number = match metric {
            "sum" => self.sum,
            "count" => self.count,
            "countNums" => self.numbers,
            "min" => some(self.least),
            "max" => some(self.most),
            "product" => some(self.product),
            "average" => self.sum / self.numbers,
            "varp" => self.squares / self.numbers,
            "stdDevp" => (self.squares / self.numbers).sqrt(),
            _ if self.numbers < 2.0 => f64::NAN,
            "var" => self.squares / (self.numbers - 1.0),
            _ => (self.squares / (self.numbers - 1.0)).sqrt(),
        };
        Some(if number.is_finite() { RustTsCellValue::Number(number) } else { RustTsCellValue::Error(String::from("#DIV/0!")) })
    }
}

/// The value of a cell for a group: the result of a formula, the text of a link.
fn pivot_value(cell: Option<&Cell>) -> Option<RustTsCellValue> {
    match cell?.value.as_ref()? {
        RustTsCellValue::Formula(formula) => formula.1.clone(),
        RustTsCellValue::Merged(..) | RustTsCellValue::Empty => None,
        value @ (RustTsCellValue::Link(_) | RustTsCellValue::Rich(_) | RustTsCellValue::Error(_)) => Some(RustTsCellValue::Text(pivot_text(Some(value)))),
        value => Some(value.clone()),
    }
}

/// The order of Excel: numbers and dates, texts, booleans, and the empty cells at the end. Two texts that
/// differ by their case are one item.
fn pivot_order(value: &Option<RustTsCellValue>) -> (u8, u64, String) {
    let order = |n: f64| {
        let bits = n.to_bits();
        if n < 0.0 { !bits } else { bits | 1 << 63 }
    };
    match value {
        Some(RustTsCellValue::Number(n) | RustTsCellValue::Date(n)) => (0, order(*n + 0.0), String::new()),
        Some(RustTsCellValue::Bool(flag)) => (2, u64::from(*flag), String::new()),
        Some(text) => (1, 0, pivot_text(Some(text)).to_lowercase()),
        None => (3, 0, String::new()),
    }
}

/// The rows of an axis: an outer item, then those inside it.
fn pivot_rows(paths: &std::collections::BTreeSet<Vec<usize>>) -> Vec<PivotLine> {
    let mut lines: Vec<PivotLine> = Vec::new();
    let mut before: &[usize] = &[];
    for path in paths {
        let same = path.iter().zip(before).take_while(|(a, b)| a == b).count();
        for length in same + 1..=path.len() {
            lines.push(PivotLine { path: path[..length].to_vec(), kind: PivotKind::Items });
        }
        before = path;
    }
    lines.push(PivotLine { path: Vec::new(), kind: PivotKind::Grand });
    lines
}

/// The columns of an axis: the inner items, then the subtotal of the outer one.
fn pivot_columns(paths: &std::collections::BTreeSet<Vec<usize>>) -> Vec<PivotLine> {
    let mut lines: Vec<PivotLine> = Vec::new();
    let mut before: &[usize] = &[];
    let close = |lines: &mut Vec<PivotLine>, path: &[usize], same: usize| {
        for length in (same + 1..path.len()).rev() {
            lines.push(PivotLine { path: path[..length].to_vec(), kind: PivotKind::Subtotal });
        }
    };
    for path in paths {
        let same = path.iter().zip(before).take_while(|(a, b)| a == b).count();
        close(&mut lines, before, same);
        lines.push(PivotLine { path: path.clone(), kind: PivotKind::Items });
        before = path;
    }
    close(&mut lines, before, 0);
    // Without column fields, the values are the only columns.
    if !before.is_empty() {
        lines.push(PivotLine { path: Vec::new(), kind: PivotKind::Grand });
    }
    lines
}

const PIVOT_METRICS: [(&str, &str); 11] = [
    ("sum", "Sum"), ("count", "Count"), ("average", "Average"), ("max", "Max"), ("min", "Min"), ("product", "Product"),
    ("countNums", "Count"), ("stdDev", "StdDev"), ("stdDevp", "StdDevp"), ("var", "Var"), ("varp", "Varp"),
];

impl RustTsWorksheet {
    pub fn try_add_pivot_table(&self, source: &RustTsWorksheet, options: impl serde::Serialize) -> Result<(), RustTsError> {
        let options = json(options);
        let names = |key: &str| -> Vec<String> { options.get(key).and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).map(str::to_string).collect() };
        let text = |value: &Value, key: &str| Some(text_of(value, key)).filter(|t| !t.is_empty());
        if !Arc::ptr_eq(&self.book.book, &source.book.book) {
            return Err(failure(String::from("the source of a pivot table is a worksheet of the same workbook")));
        }
        let (mut first, left) = place_of(&text_of(&options, "at"))?;
        let own = text(&options, "name");
        if own.is_some() && self.with(|s| s.parts.pivots.iter().any(|p| p.name == own)) {
            return Err(failure(format!("the worksheet already has a pivot table {}", own.unwrap_or_default())));
        }
        let mut book = self.book.open();
        let data = book.sheet(source.id);
        // The names of the fields are in the first row.
        let width = data.rows.get(&1).map_or(0, |r| r.cells.iter().rposition(|c| pivot_value(c.as_ref()).is_some()).map_or(0, |at| at + 1)) as u32;
        let mut fields: Vec<PivotField> = Vec::new();
        for column in 1..=width {
            let Some(name) = pivot_value(data.found(1, column)) else {
                return Err(failure(format!("the column {} of {} has no name in the first row", letters(column), data.name)));
            };
            let name = pivot_text(Some(&name));
            if fields.iter().any(|f| f.name.to_lowercase() == name.to_lowercase()) {
                return Err(failure(format!("two columns of {} have the name {name}", data.name)));
            }
            fields.push(PivotField { name, axis: None, items: Vec::new() });
        }
        let records: Vec<u32> = data.filled(false).into_iter().filter(|r| *r > 1).collect();
        if width == 0 || records.is_empty() {
            return Err(failure(format!("the source of a pivot table has names in its first row, then values: {} has none", data.name)));
        }
        let find = |fields: &[PivotField], name: &str| fields.iter().position(|f| f.name == name).ok_or_else(|| failure(format!("the source of the pivot table has no column {name}")));
        let mut axes: [Vec<usize>; 3] = Default::default();
        for ((key, axis), found) in [("rows", "axisRow"), ("columns", "axisCol"), ("filters", "axisPage")].into_iter().zip(&mut axes) {
            for name in names(key) {
                let at = find(&fields, &name)?;
                if fields[at].axis.replace(axis).is_some() {
                    return Err(failure(format!("the field {name} is used twice in the rows, the columns and the filters")));
                }
                found.push(at);
            }
        }
        let [rows, columns, filters] = axes;
        if rows.is_empty() {
            return Err(failure(String::from("a pivot table has at least one field in its rows")));
        }
        // The items of each field, in their order, and the item of each record.
        let mut items: HashMap<usize, Vec<usize>> = HashMap::new();
        let mut shown: HashMap<usize, u32> = HashMap::new();
        for at in rows.iter().chain(&columns).chain(&filters).copied() {
            let values: Vec<Option<RustTsCellValue>> = records.iter().map(|r| pivot_value(data.found(*r, at as u32 + 1))).collect();
            let orders: Vec<(u8, u64, String)> = values.iter().map(pivot_order).collect();
            let mut distinct: BTreeMap<&(u8, u64, String), usize> = BTreeMap::new();
            for (order, record) in orders.iter().zip(0..) {
                distinct.entry(order).or_insert(record);
            }
            fields[at].items = distinct.values().map(|record| values[*record].clone()).collect();
            for (place, number) in distinct.values_mut().zip(0..) {
                *place = number;
            }
            items.insert(at, orders.iter().map(|o| distinct[o]).collect());
            if let Some(cell) = data.found(records[0], at as u32 + 1) {
                shown.insert(at, cell.style.parts[NUMBER_FORMAT]);
            }
        }
        let mut values: Vec<(PivotValue, u32)> = Vec::new();
        for given in options.get("values").and_then(Value::as_array).into_iter().flatten() {
            let name = text_of(given, "field");
            let (field, metric) = (find(&fields, &name)?, text(given, "metric").unwrap_or_else(|| String::from("sum")));
            let Some((_, word)) = PIVOT_METRICS.iter().find(|(m, _)| *m == metric) else { return Err(failure(format!("{metric} is not a metric of a pivot table"))) };
            let shown = text(given, "name").unwrap_or_else(|| format!("{word} of {name}"));
            // Excel refuses the file otherwise.
            if fields.iter().any(|f| f.name.to_lowercase() == shown.to_lowercase()) || values.iter().any(|(v, _)| v.name.to_lowercase() == shown.to_lowercase()) {
                return Err(failure(format!("the name {shown} of a value is already used in the pivot table")));
            }
            // A value has the format of its column, except a number of cells.
            let own = records.iter().find_map(|r| data.found(*r, field as u32 + 1)).map_or(0, |c| c.style.parts[NUMBER_FORMAT]);
            values.push((PivotValue { field, metric, name: shown, format: text(given, "numFmt") }, own));
        }
        if values.is_empty() {
            return Err(failure(String::from("a pivot table has at least one value")));
        }
        // Each record counts in its own cell and in the totals that hold it.
        let mut groups: HashMap<(Vec<usize>, Vec<usize>), Vec<PivotSum>> = HashMap::new();
        let (mut row_paths, mut column_paths) = (std::collections::BTreeSet::new(), std::collections::BTreeSet::new());
        for (row, record) in records.iter().zip(0..) {
            let path = |fields: &[usize]| -> Vec<usize> { fields.iter().map(|f| items[f][record]).collect() };
            let (across, down) = (path(&columns), path(&rows));
            let cells: Vec<Option<RustTsCellValue>> = values.iter().map(|(v, _)| pivot_value(data.found(*row, v.field as u32 + 1))).collect();
            for r in 0..=down.len() {
                for c in 0..=across.len() {
                    let group = groups.entry((down[..r].to_vec(), across[..c].to_vec())).or_insert_with(|| vec![PivotSum::new(); cells.len()]);
                    group.iter_mut().zip(&cells).for_each(|(sum, cell)| sum.add(cell.as_ref()));
                }
            }
            row_paths.insert(down);
            column_paths.insert(across);
        }
        let (row_lines, column_lines) = (pivot_rows(&row_paths), pivot_columns(&column_paths));
        let mut made: Vec<PivotValue> = Vec::new();
        for (mut value, own) in values {
            if value.format.is_none() && own > 0 && !value.metric.starts_with("count") {
                value.format = Some(book.texts[NUMBER_FORMAT].list[own as usize - 1].clone());
            }
            made.push(value);
        }
        let several = made.len() > 1;
        // The filters, an empty row, then the table.
        let pages = first;
        if !filters.is_empty() {
            first += filters.len() as u32 + 1;
        }
        let header = if columns.is_empty() { 1 } else { 1 + columns.len() as u32 + u32::from(several) };
        let area = [first, left, first + header - 1 + row_lines.len() as u32, left + (column_lines.len() * made.len()) as u32];
        row_number(i64::from(area[2]))?;
        column_number(i64::from(area[3]))?;
        let target = book.sheet(self.id);
        for row in pages..=area[2] {
            for column in left..=area[3] {
                if target.found(row, column).map_or(false, |c| c.value.is_some()) {
                    return Err(failure(format!("the pivot table needs the cell {}, which is not empty", address(row, column))));
                }
            }
        }
        // The texts and the totals of the cells.
        let word = |text: &str| Some(RustTsCellValue::Text(text.to_string()));
        let caption = |of: &[usize]| word(&of.iter().map(|f| fields[*f].name.as_str()).collect::<Vec<_>>().join(" / "));
        let mut cells: Vec<(u32, u32, Option<RustTsCellValue>, u32)> = Vec::new();
        for (field, row) in filters.iter().zip(pages..) {
            cells.push((row, left, word(&fields[*field].name), 0));
            cells.push((row, left + 1, word("(All)"), 0));
        }
        let formats: Vec<u32> = made.iter().map(|v| v.format.as_ref().map_or(0, |f| book.part(NUMBER_FORMAT, &Value::from(f.as_str())))).collect();
        let item = |field: usize, number: usize| {
            let value = &fields[field].items[number];
            (value.clone().or_else(|| word("(blank)")), shown.get(&field).copied().unwrap_or(0))
        };
        let last = first + header - 1;
        cells.push((last, left, caption(&rows), 0));
        if !columns.is_empty() {
            cells.push((first, left + 1, caption(&columns), 0));
            if !several {
                cells.push((first, left, word(&made[0].name), 0));
            }
        }
        let mut before: &[usize] = &[];
        for (line, at) in column_lines.iter().zip(0..) {
            let start = left + 1 + at * made.len() as u32;
            let same = line.path.iter().zip(before).take_while(|(a, b)| a == b).count();
            if line.kind == PivotKind::Items {
                for (number, level) in line.path.iter().zip(0..).skip(same) {
                    let (value, format) = item(columns[level], *number);
                    cells.push((first + 1 + level as u32, start, value, format));
                }
                before = &line.path;
            }
            for (value, column) in made.iter().zip(start..) {
                match line.kind {
                    PivotKind::Items if several || columns.is_empty() => cells.push((last, column, word(&value.name), 0)),
                    PivotKind::Items => {}
                    PivotKind::Subtotal => {
                        let level = line.path.len() - 1;
                        let (text, _) = item(columns[level], line.path[level]);
                        let text = pivot_text(text.as_ref());
                        cells.push((first + 1 + level as u32, column, word(&if several { format!("{text} {}", value.name) } else { format!("{text} Total") }), 0));
                    }
                    PivotKind::Grand => cells.push((first + 1, column, word(&if several { format!("Total {}", value.name) } else { String::from("Grand Total") }), 0)),
                }
            }
        }
        let mut inner: Vec<(u32, usize)> = Vec::new();
        for (line, row) in row_lines.iter().zip(last + 1..) {
            match line.path.len().checked_sub(1) {
                Some(level) => {
                    let (value, format) = item(rows[level], line.path[level]);
                    cells.push((row, left, value, format));
                    inner.push((row, level));
                }
                None => cells.push((row, left, word("Grand Total"), 0)),
            }
            for (across, at) in column_lines.iter().zip(0..) {
                let Some(group) = groups.get(&(line.path.clone(), across.path.clone())) else { continue };
                for ((sum, value), place) in group.iter().zip(&made).zip(0..) {
                    cells.push((row, left + 1 + at * made.len() as u32 + place, sum.result(&value.metric), formats[place as usize]));
                }
            }
        }
        let indents: Vec<u32> = (0..rows.len()).map(|level| book.part(ALIGNMENT, &serde_json::json!({ "horizontal": "left", "indent": level }))).collect();
        let target = book.sheet(self.id);
        for (row, column, value, format) in cells {
            let cell = target.cell(row, column);
            cell.value = value;
            if format > 0 {
                cell.style.parts[NUMBER_FORMAT] = format;
            }
        }
        for (row, level) in inner {
            target.cell(row, left).style.parts[ALIGNMENT] = indents[level];
        }
        let model = PivotModel { source: source.id, fields, rows, columns, filters, values: made, row_lines, column_lines, area, header };
        target.parts.pivots.push(Pivot { name: own, body: PivotBody::Made(model) });
        Ok(())
    }

    pub fn add_pivot_table(&self, source: &RustTsWorksheet, options: impl serde::Serialize) {
        self.try_add_pivot_table(source, options).unwrap_or_else(|error| error.uncaught())
    }
}
`;

/** The pivot tables of a file. */
export const PIVOTS_READER = String.raw`
/// A pivot table, with its documents as they are. Excel computes it again when it opens the file: the saved
/// records are not kept.
fn read_pivot(file: &str, files: &mut Files, formats: &HashMap<u32, String>) -> Option<Pivot> {
    let mut table = files.text(file)?;
    let links = files.relations(file);
    let (_, cache) = links.values().find(|(kind, _)| kind == "pivotCacheDefinition")?;
    let mut cache = files.text(cache)?;
    {
        let root = Node::of(&cache);
        let source = root.child("cacheSource")?;
        // The data of another workbook or of a database are not in the file.
        if source.get("type").as_deref() != Some("worksheet") || source.child("worksheetSource")?.attributes.contains("r:id=") {
            return None;
        }
    }
    for (name, value) in [("r:id", None), ("saveData", Some("0")), ("refreshOnLoad", Some("1"))] {
        set_attribute(&mut cache, "<pivotCacheDefinition", name, value);
    }
    // The numbers of their styles are those of the file.
    for name in ["formats", "conditionalFormats", "chartFormats"] {
        cut_element(&mut table, name);
    }
    set_attribute(&mut table, "<pivotTableDefinition", "cacheId", Some("{cache}"));
    let name = Node::of(&table).get("name").map(|n| n.into_owned());
    Some(Pivot { name, body: PivotBody::Kept { table, cache, formats: formats.clone() } })
}

/// Writes an attribute of the first element that has this name, or removes it.
fn set_attribute(text: &mut String, element: &str, name: &str, value: Option<&str>) {
    let Some(start) = text.find(element) else { return };
    let end = text[start..].find('>').map_or(text.len(), |at| start + at);
    let open = format!(" {name}=\"");
    if let Some(at) = text[start..end].find(&open).map(|at| start + at) {
        let close = text[at + open.len()..].find('"').map_or(end, |n| at + open.len() + n + 1);
        text.replace_range(at..close, "");
    }
    if let Some(value) = value {
        text.insert_str(start + element.len(), &format!("{open}{value}\""));
    }
}
`;
