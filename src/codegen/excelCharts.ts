// The charts of a worksheet: the Rust text that excelRuntime.ts adds to rust_ts/excel.rs. exceljs has no
// charts: sheet.addChart is a method of rust-ts, and its calls are in excelChartCalls.ts.

/** The model of a chart and its document, kept with the parts of a file (excelParts.ts). */
export const CHARTS = String.raw`
/// Some cells of a sheet, by the number of the sheet: a new name of the sheet changes nothing.
struct ChartCells {
    sheet: u32,
    area: Area,
}

struct ChartSeries {
    name: Option<String>,
    /// RRGGBB
    color: Option<String>,
    categories: Option<ChartCells>,
    values: ChartCells,
}

struct ChartModel {
    kind: String,
    title: Option<String>,
    series: Vec<ChartSeries>,
    /// "clustered", "stacked" or "percentStacked"
    grouping: &'static str,
    legend: Option<&'static str>,
    category_title: Option<String>,
    value_title: Option<String>,
    /// The element of its labels: showVal or showPercent.
    labels: Option<&'static str>,
}

enum ChartBody {
    Made(ChartModel),
    /// The document of a file that was read.
    Kept(String),
}

struct Chart {
    name: Option<String>,
    from: Anchor,
    to: Option<Anchor>,
    size: (i64, i64),
    edit_as: String,
    body: ChartBody,
}

const CHART_MAIN: &str = "http://schemas.openxmlformats.org/drawingml/2006/chart";

/// The numbers of the charts of a sheet: no other chart of the workbook has them.
fn chart_numbers(sheet: &Sheet, book: &Book) -> std::ops::Range<usize> {
    let before: usize = book.sheets.iter().take_while(|s| s.id != sheet.id).map(|s| s.parts.charts.len()).sum();
    before + 1..before + 1 + sheet.parts.charts.len()
}

/// The size is in hundredths of a point.
fn chart_title_xml(out: &mut String, title: &str, size: u32) {
    let _ = write!(out, "<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:pPr><a:defRPr sz=\"{size}\" b=\"0\"/></a:pPr><a:r><a:rPr sz=\"{size}\" b=\"0\"><a:latin typeface=\"+mn-lt\"/></a:rPr><a:t>{}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val=\"0\"/></c:title>", escaped(title));
}

/// A reference with the values that the cells have now: a viewer that computes nothing shows them.
fn chart_cells_xml(out: &mut String, cells: &ChartCells, numbers: bool, book: &Book) {
    let Some(sheet) = book.sheets.iter().find(|s| s.id == cells.sheet) else {
        out.push_str("<c:numRef><c:f>#REF!</c:f></c:numRef>");
        return;
    };
    let [top, left, bottom, right] = cells.area;
    let place = |row: u32, column: u32| ["$", &letters(column), "$", &row.to_string()].concat();
    let found = || (top..=bottom).flat_map(|row| (left..=right).map(move |column| (row, column))).map(|(row, column)| sheet.found(row, column));
    let value = |cell: &Cell| match &cell.value {
        Some(RustTsCellValue::Formula(formula)) => formula.1.clone(),
        value => value.clone(),
    };
    let number = |value: &RustTsCellValue| match value {
        RustTsCellValue::Number(n) | RustTsCellValue::Date(n) if n.is_finite() => Some(*n),
        _ => None,
    };
    // Categories are numbers or dates when they all are.
    let numbers = numbers || found().flatten().filter_map(value).all(|v| number(&v).is_some());
    let kind = if numbers { "num" } else { "str" };
    let _ = write!(out, "<c:{kind}Ref><c:f>{}</c:f><c:{kind}Cache>", escaped(&format!("'{}'!{}:{}", sheet.name.replace('\'', "''"), place(top, left), place(bottom, right))));
    if numbers {
        let _ = write!(out, "<c:formatCode>{}</c:formatCode>", escaped(&chart_format(found().flatten(), book)));
    }
    let _ = write!(out, "<c:ptCount val=\"{}\"/>", u64::from(bottom - top + 1) * u64::from(right - left + 1));
    for (cell, at) in found().zip(0..) {
        let Some(value) = cell.and_then(value) else { continue };
        let text = match &value {
            _ if numbers => match number(&value) {
                Some(n) => n.to_string(),
                None => continue,
            },
            RustTsCellValue::Number(n) | RustTsCellValue::Date(n) => n.to_string(),
            RustTsCellValue::Text(text) | RustTsCellValue::Error(text) => escaped(text),
            RustTsCellValue::Bool(flag) => String::from(if *flag { "TRUE" } else { "FALSE" }),
            RustTsCellValue::Link(link) => escaped(&link.0),
            RustTsCellValue::Rich(texts) => texts.iter().map(|t| escaped(&t.0)).collect(),
            _ => continue,
        };
        let _ = write!(out, "<c:pt idx=\"{at}\"><c:v>{text}</c:v></c:pt>");
    }
    let _ = write!(out, "</c:{kind}Cache></c:{kind}Ref>");
}

/// The number format of the first cell that has a value.
fn chart_format<'a>(mut cells: impl Iterator<Item = &'a Cell>, book: &Book) -> String {
    let Some(cell) = cells.find(|c| c.value.is_some()) else { return String::from("General") };
    match cell.style.parts[NUMBER_FORMAT] {
        0 if is_date(&cell.value) => String::from("m/d/yyyy"),
        0 => String::from("General"),
        number => book.texts[NUMBER_FORMAT].list[number as usize - 1].clone(),
    }
}

fn chart_series_xml(out: &mut String, chart: &ChartModel, series: &ChartSeries, at: usize, book: &Book) {
    let kind = chart.kind.as_str();
    let _ = write!(out, "<c:ser><c:idx val=\"{at}\"/><c:order val=\"{at}\"/>");
    if let Some(name) = &series.name {
        let _ = write!(out, "<c:tx><c:v>{}</c:v></c:tx>", escaped(name));
    }
    let fill = series.color.as_ref().map(|c| format!("<a:solidFill><a:srgbClr val=\"{c}\"/></a:solidFill>"));
    match kind {
        "line" => {
            let _ = write!(out, "<c:spPr><a:ln w=\"28575\" cap=\"rnd\">{}<a:round/></a:ln></c:spPr>", fill.as_deref().unwrap_or(""));
            out.push_str("<c:marker><c:symbol val=\"none\"/></c:marker>");
        }
        // The points alone, without a line between them.
        "scatter" => {
            out.push_str("<c:spPr><a:ln w=\"19050\"><a:noFill/></a:ln></c:spPr>");
            out.push_str("<c:marker><c:symbol val=\"circle\"/><c:size val=\"6\"/>");
            if let Some(fill) = &fill {
                let _ = write!(out, "<c:spPr>{fill}<a:ln w=\"9525\">{fill}</a:ln></c:spPr>");
            }
            out.push_str("</c:marker>");
        }
        _ => {
            if let Some(fill) = &fill {
                let _ = write!(out, "<c:spPr>{fill}</c:spPr>");
            }
            if matches!(kind, "column" | "bar") {
                out.push_str("<c:invertIfNegative val=\"0\"/>");
            }
        }
    }
    let (first, second) = if kind == "scatter" { ("xVal", "yVal") } else { ("cat", "val") };
    if let Some(categories) = &series.categories {
        let _ = write!(out, "<c:{first}>");
        chart_cells_xml(out, categories, false, book);
        let _ = write!(out, "</c:{first}>");
    }
    let _ = write!(out, "<c:{second}>");
    chart_cells_xml(out, &series.values, true, book);
    let _ = write!(out, "</c:{second}>");
    if matches!(kind, "line" | "scatter") {
        out.push_str("<c:smooth val=\"0\"/>");
    }
    out.push_str("</c:ser>");
}

fn chart_axis_xml(out: &mut String, chart: &ChartModel, categories: bool, format: &str) {
    let (id, other) = if categories { (1, 2) } else { (2, 1) };
    let place = if categories == (chart.kind == "bar") { "l" } else { "b" };
    let tag = if categories && chart.kind != "scatter" { "catAx" } else { "valAx" };
    let _ = write!(out, "<c:{tag}><c:axId val=\"{id}\"/><c:scaling><c:orientation val=\"minMax\"/></c:scaling><c:delete val=\"0\"/><c:axPos val=\"{place}\"/>");
    if !categories {
        out.push_str("<c:majorGridlines><c:spPr><a:ln w=\"9525\"><a:solidFill><a:srgbClr val=\"D9D9D9\"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>");
    }
    if let Some(title) = if categories { &chart.category_title } else { &chart.value_title } {
        chart_title_xml(out, title, 1000);
    }
    let _ = write!(out, "<c:numFmt formatCode=\"{}\" sourceLinked=\"1\"/><c:majorTickMark val=\"none\"/><c:minorTickMark val=\"none\"/><c:tickLblPos val=\"{}\"/><c:crossAx val=\"{other}\"/><c:crosses val=\"autoZero\"/>", escaped(format), if categories { "low" } else { "nextTo" });
    out.push_str(match tag {
        "catAx" => "<c:auto val=\"1\"/><c:lblAlgn val=\"ctr\"/><c:lblOffset val=\"100\"/><c:noMultiLvlLbl val=\"0\"/>",
        _ if matches!(chart.kind.as_str(), "scatter" | "area") => "<c:crossBetween val=\"midCat\"/>",
        _ => "<c:crossBetween val=\"between\"/>",
    });
    let _ = write!(out, "</c:{tag}>");
}

fn chart_xml(chart: &ChartModel, book: &Book) -> String {
    let mut out = format!("{HEAD}<c:chartSpace xmlns:c=\"{CHART_MAIN}\" xmlns:a=\"{DRAWING_MAIN}\" xmlns:r=\"{RELATIONS}\"><c:roundedCorners val=\"0\"/><c:chart>");
    if let Some(title) = &chart.title {
        chart_title_xml(&mut out, title, 1400);
    }
    let _ = write!(out, "<c:autoTitleDeleted val=\"{}\"/><c:plotArea><c:layout/>", i32::from(chart.title.is_none()));
    let kind = chart.kind.as_str();
    let round = matches!(kind, "pie" | "doughnut");
    let tag = match kind {
        "column" | "bar" => "barChart",
        "line" => "lineChart",
        "area" => "areaChart",
        "pie" => "pieChart",
        "doughnut" => "doughnutChart",
        _ => "scatterChart",
    };
    let _ = write!(out, "<c:{tag}>");
    if tag == "barChart" {
        let _ = write!(out, "<c:barDir val=\"{}\"/>", if kind == "bar" { "bar" } else { "col" });
    }
    if kind == "scatter" {
        out.push_str("<c:scatterStyle val=\"lineMarker\"/>");
    } else if !round {
        let grouping = if chart.grouping == "clustered" && tag != "barChart" { "standard" } else { chart.grouping };
        let _ = write!(out, "<c:grouping val=\"{grouping}\"/>");
    }
    let _ = write!(out, "<c:varyColors val=\"{}\"/>", i32::from(round));
    for (series, at) in chart.series.iter().zip(0..) {
        chart_series_xml(&mut out, chart, series, at, book);
    }
    if let Some(labels) = chart.labels {
        out.push_str("<c:dLbls>");
        for shown in ["showLegendKey", "showVal", "showCatName", "showSerName", "showPercent", "showBubbleSize"] {
            let _ = write!(out, "<c:{shown} val=\"{}\"/>", i32::from(shown == labels));
        }
        out.push_str("</c:dLbls>");
    }
    match tag {
        "barChart" => out.push_str(if chart.grouping == "clustered" { "<c:gapWidth val=\"100\"/>" } else { "<c:gapWidth val=\"100\"/><c:overlap val=\"100\"/>" }),
        "lineChart" => out.push_str("<c:marker val=\"1\"/>"),
        "pieChart" => out.push_str("<c:firstSliceAng val=\"0\"/>"),
        "doughnutChart" => out.push_str("<c:firstSliceAng val=\"0\"/><c:holeSize val=\"50\"/>"),
        _ => {}
    }
    if !round {
        out.push_str("<c:axId val=\"1\"/><c:axId val=\"2\"/>");
    }
    let _ = write!(out, "</c:{tag}>");
    if !round {
        let format = |cells: Option<&ChartCells>| {
            let found = cells.and_then(|c| Some((book.sheets.iter().find(|s| s.id == c.sheet)?, c.area)));
            found.map_or_else(|| String::from("General"), |(sheet, [top, left, bottom, right])| {
                chart_format((top..=bottom).flat_map(|row| (left..=right).map(move |column| (row, column))).filter_map(|(row, column)| sheet.found(row, column)), book)
            })
        };
        let first = chart.series.first();
        chart_axis_xml(&mut out, chart, true, &format(first.and_then(|s| s.categories.as_ref())));
        chart_axis_xml(&mut out, chart, false, &if chart.grouping == "percentStacked" { String::from("0%") } else { format(first.map(|s| &s.values)) });
    }
    out.push_str("</c:plotArea>");
    if let Some(legend) = chart.legend {
        let _ = write!(out, "<c:legend><c:legendPos val=\"{legend}\"/><c:overlay val=\"0\"/></c:legend>");
    }
    out.push_str("<c:plotVisOnly val=\"1\"/><c:dispBlanksAs val=\"gap\"/></c:chart></c:chartSpace>");
    out
}

/// The frame of a chart in the drawing of its sheet.
fn chart_frame_xml(chart: &Chart, number: usize, id: usize) -> String {
    let usual = format!("Chart {number}");
    format!("<xdr:graphicFrame macro=\"\"><xdr:nvGraphicFramePr><xdr:cNvPr id=\"{}\" name=\"{}\"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/></xdr:xfrm><a:graphic><a:graphicData uri=\"{CHART_MAIN}\"><c:chart xmlns:c=\"{CHART_MAIN}\" xmlns:r=\"{RELATIONS}\" r:id=\"rId{id}\"/></a:graphicData></a:graphic></xdr:graphicFrame>", number + 1, escaped(chart.name.as_deref().unwrap_or(&usual)))
}
`;

/** sheet.addChart({ type, title, categories, series, range }) */
export const CHART_CALLS = String.raw`
/// A text that is given and not empty.
fn given_text(value: &Value, key: &str) -> Option<String> {
    Some(text_of(value, key)).filter(|t| !t.is_empty())
}

impl RustTsWorksheet {
    /// "B2:B13" in this sheet, or "Data!B2:B13"
    fn chart_cells(&self, text: &str) -> Result<ChartCells, RustTsError> {
        let (sheet, area) = if text.contains('!') {
            let (name, area) = named_area(text).ok_or_else(|| failure(format!("Invalid Address: {text}")))?;
            let sheet = self.book.open().sheets.iter().find(|s| s.name == name).map(|s| s.id);
            (sheet.ok_or_else(|| failure(format!("the workbook has no worksheet {name}")))?, area)
        } else {
            (self.id, area_of(text)?)
        };
        if area[0] != area[2] && area[1] != area[3] {
            return Err(failure(format!("the cells of a series are in one column or in one row, not in {text}")));
        }
        Ok(ChartCells { sheet, area })
    }

    pub fn try_add_chart(&self, chart: impl serde::Serialize) -> Result<(), RustTsError> {
        let chart = json(chart);
        let kind = text_of(&chart, "type");
        if !["column", "bar", "line", "pie", "doughnut", "area", "scatter"].contains(&kind.as_str()) {
            return Err(failure(format!("{kind} is not a type of chart")));
        }
        let shared = given_text(&chart, "categories");
        let mut series = Vec::new();
        for given in chart.get("series").and_then(Value::as_array).into_iter().flatten() {
            let color = given.get("color").map(|c| text_of(c, "argb")).unwrap_or_default();
            let color = color.get(color.len().saturating_sub(6)..).unwrap_or_default();
            let categories = given_text(given, "categories").or_else(|| shared.clone());
            series.push(ChartSeries {
                name: given_text(given, "name"),
                color: (color.len() == 6 && color.bytes().all(|b| b.is_ascii_hexdigit())).then(|| color.to_string()),
                categories: categories.map(|c| self.chart_cells(&c)).transpose()?,
                values: self.chart_cells(&text_of(given, "values"))?,
            });
        }
        if series.is_empty() || kind == "pie" && series.len() > 1 {
            return Err(failure(String::from(if kind == "pie" { "a pie chart has one series" } else { "a chart has at least one series" })));
        }
        let place = text_of(&chart, "range");
        let [top, left, bottom, right] = area_of(&place)?.map(i64::from);
        // One series needs no legend, except for the parts of a pie.
        let usual = if series.len() > 1 || matches!(kind.as_str(), "pie" | "doughnut") { "bottom" } else { "none" };
        let legend = match given_text(&chart, "legend").as_deref().unwrap_or(usual) {
            "right" => Some("r"),
            "left" => Some("l"),
            "top" => Some("t"),
            "bottom" => Some("b"),
            _ => None,
        };
        let model = ChartModel {
            title: given_text(&chart, "title"),
            grouping: match chart.get("stacked") {
                Some(Value::Bool(true)) => "stacked",
                Some(Value::String(text)) if text == "percent" => "percentStacked",
                _ => "clustered",
            },
            labels: match chart.get("labels") {
                Some(Value::Bool(true)) => Some("showVal"),
                Some(Value::String(text)) if text == "percent" => Some("showPercent"),
                _ => None,
            },
            category_title: given_text(&chart, "categoryTitle"),
            value_title: given_text(&chart, "valueTitle"),
            kind,
            series,
            legend,
        };
        let chart = Chart { name: None, from: [left - 1, 0, top - 1, 0], to: Some([right, 0, bottom, 0]), size: (0, 0), edit_as: String::from("oneCell"), body: ChartBody::Made(model) };
        self.with(|s| s.parts.charts.push(chart));
        Ok(())
    }

    #[allow(dead_code)]
    pub fn add_chart(&self, chart: impl serde::Serialize) {
        self.try_add_chart(chart).unwrap_or_else(|error| error.uncaught())
    }
}
`;

/** The charts of a file. */
export const CHARTS_READER = String.raw`
/// A chart of the drawing of a sheet, with its document as it is.
fn read_chart(anchor: &Node, links: &HashMap<String, (String, String)>, files: &mut Files) -> Option<Chart> {
    let frame = anchor.child("graphicFrame")?;
    let chart = frame.child("graphic")?.child("graphicData")?.child("chart")?;
    let (kind, file) = links.get(&*chart.get("r:id").or_else(|| chart.get("id"))?)?;
    if kind != "chart" {
        return None;
    }
    let mut text = files.text(file)?;
    // The shapes drawn on the chart, the workbook of a chart that comes from another program, and the link
    // to a pivot table: the chart keeps its cells.
    for name in ["c:userShapes", "c:externalData", "c:pivotSource"] {
        cut_element(&mut text, name);
    }
    // A picture that fills a part of the chart is another file, which is not kept.
    if text.contains(" r:embed=") || text.contains(" r:id=") {
        return None;
    }
    let place = |name: &str| {
        let node = anchor.child(name)?;
        Some(["col", "colOff", "row", "rowOff"].map(|n| node.child(n).and_then(|v| v.text.trim().parse().ok()).unwrap_or(0)))
    };
    Some(Chart {
        name: frame.child("nvGraphicFramePr").and_then(|p| p.child("cNvPr")).and_then(|p| p.get("name")).map(|n| n.into_owned()),
        from: place("from").unwrap_or_default(),
        to: place("to"),
        size: anchor.child("ext").map_or((0, 0), |e| (e.number("cx").unwrap_or(0.0) as i64, e.number("cy").unwrap_or(0.0) as i64)),
        edit_as: anchor.get("editAs").map_or_else(|| String::from("twoCell"), |e| e.into_owned()),
        body: ChartBody::Kept(text),
    })
}

/// Removes <name .../>, or <name ...>...</name>.
fn cut_element(text: &mut String, name: &str) {
    let open = format!("<{name}");
    let Some(start) = text.find(&open) else { return };
    let Some(end) = text[start..].find('>').map(|at| start + at + 1) else { return };
    let close = format!("</{name}>");
    let end = if text[..end].ends_with("/>") { end } else { text[end..].find(&close).map_or(end, |at| end + at + close.len()) };
    text.replace_range(start..end, "");
}
`;
