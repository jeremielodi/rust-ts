// What a worksheet of exceljs holds beside its cells: the notes, the images and the protection. It is the
// Rust text that excelRuntime.ts adds to rust_ts/excel.rs when the program uses them, or when it reads a
// file: the parts of the file are then written again. The calls are in excelPartCalls.ts.

/** The model, its handles and its documents. */
export const PARTS = String.raw`
/// What a sheet holds beside its cells.
#[derive(Default)]
struct Parts {
    /// By row, then column.
    notes: BTreeMap<(u32, u32), Note>,
    images: Vec<Image>,
    /// The number of its image in the book.
    background: Option<usize>,
    protection: Option<serde_json::Map<String, Value>>,
    tables: Vec<Table>,
    charts: Vec<Chart>,
    pivots: Vec<Pivot>,
}

/// An image of the book.
struct Media {
    extension: String,
    bytes: Vec<u8>,
}

#[derive(Clone)]
struct Note {
    /// A text, or a rich one.
    text: RustTsCellValue,
    /// The margins: how they are set, and their sizes.
    inset_mode: Option<String>,
    inset: Option<String>,
    locked: String,
    lock_text: String,
    edit_as: String,
    /// The place of the note, in a file that was read.
    anchor: Option<String>,
}

impl Note {
    fn new(text: RustTsCellValue) -> Note {
        let yes = || String::from("True");
        Note { text, inset_mode: Some(String::from("auto")), inset: Some(inset(&[0.13, 0.13, 0.25, 0.25])), locked: yes(), lock_text: yes(), edit_as: String::from("absolute"), anchor: None }
    }
}

/// Centimetres, as the millimetres of the document.
fn inset(sizes: &[f64]) -> String {
    sizes.iter().map(|size| format!("{}mm", size * 10.0)).collect::<Vec<_>>().join(",")
}

/// The column and its offset, the row and its offset: from 0, in EMU.
type Anchor = [i64; 4];

struct Image {
    media: usize,
    from: Anchor,
    to: Option<Anchor>,
    /// In EMU: 9525 for a pixel.
    size: (i64, i64),
    edit_as: String,
    /// The address and the tooltip.
    link: Option<(String, Option<String>)>,
}

impl Sheet {
    /// { col: 1.5, row: 2 }: the fraction is a part of the width of the column, and of the height of the row.
    fn anchor(&mut self, place: &Value) -> Anchor {
        let native = |key: &str| number_of(place, key).unwrap_or(0.0) as i64;
        if place.get("nativeCol").is_some() {
            return [native("nativeCol"), native("nativeColOff"), native("nativeRow"), native("nativeRowOff")];
        }
        let split = |key: &str| {
            let at = number_of(place, key).unwrap_or(0.0).max(0.0);
            (at.floor(), at - at.floor())
        };
        let ((column, across), (row, down)) = (split("col"), split("row"));
        let width = self.columns.get(column as usize).and_then(|c| c.width).filter(|w| *w != COLUMN_WIDTH).map_or(640_000.0, |w| (w * 10_000.0).floor());
        let height = self.row(row as u32 + 1).height.filter(|h| *h != 0.0).map_or(180_000.0, |h| (h * 10_000.0).floor());
        [column as i64, (across * width).floor() as i64, row as i64, (down * height).floor() as i64]
    }
}

#[allow(dead_code)]
impl RustTsWorkbook {
    /// The number of the image, for the sheets that show it.
    pub fn add_image(&self, extension: &str, bytes: impl Into<Vec<u8>>) -> i32 {
        let mut book = self.open();
        book.media.push(Media { extension: extension.to_string(), bytes: bytes.into() });
        book.media.len() as i32 - 1
    }
}

/// The text after the comma of "data:image/png;base64,...", or the whole text.
#[allow(dead_code)]
pub fn rust_ts_image_text(text: &str) -> &str {
    text.split_once(',').map_or(text, |(_, text)| text)
}

#[allow(dead_code)]
impl RustTsWorksheet {
    /// An image of the book.
    fn media(&self, image: i32) -> Result<usize, RustTsError> {
        let count = self.book.open().media.len();
        usize::try_from(image).ok().filter(|i| *i < count).ok_or_else(|| failure(format!("the workbook has no image {image}")))
    }

    /// sheet.addImage(image, "B2:D6"), or { tl, br } or { tl, ext }
    pub fn try_add_image(&self, image: i32, place: impl serde::Serialize) -> Result<(), RustTsError> {
        let media = self.media(image)?;
        let place = json(place);
        let (from, to, size) = if let Value::String(text) = &place {
            let [top, left, bottom, right] = area_of(text)?.map(i64::from);
            ([left - 1, 0, top - 1, 0], Some([right, 0, bottom, 0]), (0, 0))
        } else {
            let given = |key: &str| place.get(key).filter(|v| !v.is_null());
            let size = given("ext").map_or((0, 0), |e| ["width", "height"].map(|k| (number_of(e, k).unwrap_or(0.0) * 9525.0).floor() as i64).into());
            self.with(|s| (s.anchor(&place["tl"]), given("br").map(|br| s.anchor(br)), size))
        };
        let edit_as = text_of(&place, "editAs");
        let link = place.get("hyperlinks").filter(|l| truthy(l.get("hyperlink"))).map(|l| (text_of(l, "hyperlink"), l.get("tooltip").filter(|t| !t.is_null()).map(|_| text_of(l, "tooltip"))));
        let image = Image { media, from, to, size, edit_as: if edit_as.is_empty() { String::from("oneCell") } else { edit_as }, link };
        self.with(|s| s.parts.images.push(image));
        Ok(())
    }

    pub fn add_image(&self, image: i32, place: impl serde::Serialize) {
        self.try_add_image(image, place).unwrap_or_else(|error| error.uncaught())
    }

    pub fn try_add_background_image(&self, image: i32) -> Result<(), RustTsError> {
        let media = self.media(image)?;
        self.with(|s| s.parts.background = Some(media));
        Ok(())
    }

    pub fn add_background_image(&self, image: i32) {
        self.try_add_background_image(image).unwrap_or_else(|error| error.uncaught())
    }

    pub fn unprotect(&self) {
        self.with(|s| s.parts.protection = None);
    }
}

#[allow(dead_code)]
impl RustTsCell {
    pub fn set_note(&self, text: impl RustTsCellData) {
        let note = text.cell().map(Note::new);
        self.sheet.with(|s| {
            s.cell(self.row, self.column);
            match note {
                Some(note) => { s.parts.notes.insert((self.row, self.column), note); }
                None => { s.parts.notes.remove(&(self.row, self.column)); }
            }
        });
    }

    /// cell.note = { texts, margins, protection, editAs }
    pub fn set_comment(&self, comment: impl serde::Serialize) {
        let comment = json(comment);
        let mut note = Note::new(RustTsCellValue::rich(comment.get("texts")));
        let given = |value: &Value, key: &str, usual: String| if truthy(value.get(key)) { text_of(value, key) } else { usual };
        let (margins, protection) = (&comment["margins"], &comment["protection"]);
        note.inset_mode = Some(given(margins, "insetmode", String::from("auto")));
        if let Some(Value::Array(sizes)) = margins.get("inset") {
            let mut all = [0.13, 0.13, 0.25, 0.25];
            for (size, given) in all.iter_mut().zip(sizes) {
                *size = given.as_f64().unwrap_or(*size);
            }
            note.inset = Some(inset(&all));
        }
        note.locked = given(protection, "locked", note.locked);
        note.lock_text = given(protection, "lockText", note.lock_text);
        note.edit_as = given(&comment, "editAs", note.edit_as);
        self.sheet.with(|s| {
            s.cell(self.row, self.column);
            s.parts.notes.insert((self.row, self.column), note);
        });
    }

    /// The text of the note, nothing for a cell that has none.
    pub fn note(&self) -> RustTsCellValue {
        self.sheet.with(|s| s.parts.notes.get(&(self.row, self.column)).map(|n| n.text.clone())).unwrap_or(RustTsCellValue::Empty)
    }
}

/// <sheetProtection>: what is allowed is written 0, and what is refused 1.
fn protection_sheet_xml(out: &mut String, sheet: &Sheet) {
    let Some(rules) = &sheet.parts.protection else { return };
    let given = |key: &str| rules.get(key);
    let mut fields = String::new();
    let refused = |key: &str| given(key).and_then(Value::as_bool) == Some(false);
    let on = truthy(given("sheet"));
    if on {
        fields.push_str(" sheet=\"1\"");
        for key in ["algorithmName", "hashValue", "saltValue", "spinCount", "password"] {
            attribute(&mut fields, key, given(key));
        }
    }
    for key in ["objects", "scenarios"] {
        if on && refused(key) {
            let _ = write!(fields, " {key}=\"1\"");
        }
    }
    for key in ["selectLockedCells", "selectUnlockedCells"] {
        if refused(key) {
            let _ = write!(fields, " {key}=\"1\"");
        }
    }
    for key in ["formatCells", "formatColumns", "formatRows", "insertColumns", "insertRows", "insertHyperlinks", "deleteColumns", "deleteRows", "sort", "autoFilter", "pivotTables"] {
        if truthy(given(key)) {
            let _ = write!(fields, " {key}=\"0\"");
        }
    }
    if !fields.is_empty() {
        let _ = write!(out, "<sheetProtection{fields}/>");
    }
}

/// The elements that name the documents of the parts, in the order that Excel needs.
fn parts_xml(out: &mut String, sheet: &Sheet, relations: &mut Vec<String>, book: &Book) {
    let parts = &sheet.parts;
    let mut add = |kind: &str, target: String| {
        relations.push(format!("Type=\"{RELATIONS}/{kind}\" Target=\"../{target}\""));
        format!(" r:id=\"rId{}\"", relations.len())
    };
    if !parts.images.is_empty() || !parts.charts.is_empty() {
        let id = add("drawing", format!("drawings/drawing{}.xml", sheet.id));
        let _ = write!(out, "<drawing{id}/>");
    }
    let notes = (!parts.notes.is_empty()).then(|| {
        add("comments", format!("comments{}.xml", sheet.id));
        add("vmlDrawing", format!("drawings/vmlDrawing{}.vml", sheet.id))
    });
    if let Some(id) = notes {
        let _ = write!(out, "<legacyDrawing{id}/>");
    }
    if let Some(image) = parts.background {
        let id = add("image", media_name(image, &book.media[image]));
        let _ = write!(out, "<picture{id}/>");
    }
    if !parts.tables.is_empty() {
        let _ = write!(out, "<tableParts count=\"{}\">", parts.tables.len());
        for number in table_numbers(sheet, book) {
            let id = add("table", format!("tables/table{number}.xml"));
            let _ = write!(out, "<tablePart{id}/>");
        }
        out.push_str("</tableParts>");
    }
    // No element of the sheet names its pivot tables.
    for number in pivot_numbers(sheet, book) {
        add("pivotTable", format!("pivotTables/pivotTable{number}.xml"));
    }
}

/// The numbers of the tables of a sheet: no other table of the workbook has them.
fn table_numbers(sheet: &Sheet, book: &Book) -> std::ops::Range<usize> {
    let before: usize = book.sheets.iter().take_while(|s| s.id != sheet.id).map(|s| s.parts.tables.len()).sum();
    before + 1..before + 1 + sheet.parts.tables.len()
}

fn media_name(number: usize, media: &Media) -> String {
    format!("media/image{}.{}", number + 1, escaped(&media.extension))
}

const DRAWING_MAIN: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";

/// The images and the charts of a sheet, and the files that they name.
fn drawing_xml(sheet: &Sheet, book: &Book) -> (String, Vec<String>) {
    let mut out = format!("{HEAD}<xdr:wsDr xmlns:xdr=\"http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing\" xmlns:a=\"{DRAWING_MAIN}\">");
    let mut relations: Vec<String> = Vec::new();
    let mut found: HashMap<usize, usize> = HashMap::new();
    let place = |tag: &str, at: &Anchor| format!("<xdr:{tag}><xdr:col>{}</xdr:col><xdr:colOff>{}</xdr:colOff><xdr:row>{}</xdr:row><xdr:rowOff>{}</xdr:rowOff></xdr:{tag}>", at[0], at[1], at[2], at[3]);
    for (image, number) in sheet.parts.images.iter().zip(1..) {
        let file = *found.entry(image.media).or_insert_with(|| {
            relations.push(format!("Type=\"{RELATIONS}/image\" Target=\"../{}\"", media_name(image.media, &book.media[image.media])));
            relations.len()
        });
        let kind = if image.to.is_some() { "twoCellAnchor" } else { "oneCellAnchor" };
        // Only an anchor of two cells says how it follows them.
        let edit = if image.to.is_some() { format!(" editAs=\"{}\"", escaped(&image.edit_as)) } else { String::new() };
        let _ = write!(out, "<xdr:{kind}{edit}>{}", place("from", &image.from));
        match &image.to {
            Some(to) => out.push_str(&place("to", to)),
            None => { let _ = write!(out, "<xdr:ext cx=\"{}\" cy=\"{}\"/>", image.size.0, image.size.1); }
        }
        let _ = write!(out, "<xdr:pic><xdr:nvPicPr><xdr:cNvPr id=\"{number}\" name=\"Picture {number}\">");
        if let Some((address, tooltip)) = &image.link {
            relations.push(format!("Type=\"{RELATIONS}/hyperlink\" Target=\"{}\" TargetMode=\"External\"", escaped(address)));
            let _ = write!(out, "<a:hlinkClick xmlns:r=\"{RELATIONS}\" r:id=\"rId{}\"", relations.len());
            if let Some(tooltip) = tooltip {
                let _ = write!(out, " tooltip=\"{}\"", escaped(tooltip));
            }
            out.push_str("/>");
        }
        let _ = write!(out, "</xdr:cNvPr><xdr:cNvPicPr><a:picLocks noChangeAspect=\"1\"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip xmlns:r=\"{RELATIONS}\" r:embed=\"rId{file}\" cstate=\"print\"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:{kind}>");
    }
    for (chart, number) in sheet.parts.charts.iter().zip(chart_numbers(sheet, book)) {
        relations.push(format!("Type=\"{RELATIONS}/chart\" Target=\"../charts/chart{number}.xml\""));
        let frame = chart_frame_xml(chart, sheet.parts.images.len() + number, relations.len());
        let _ = match &chart.to {
            Some(to) => write!(out, "<xdr:twoCellAnchor editAs=\"{}\">{}{}{frame}<xdr:clientData/></xdr:twoCellAnchor>", escaped(&chart.edit_as), place("from", &chart.from), place("to", to)),
            None => write!(out, "<xdr:oneCellAnchor>{}<xdr:ext cx=\"{}\" cy=\"{}\"/>{frame}<xdr:clientData/></xdr:oneCellAnchor>", place("from", &chart.from), chart.size.0, chart.size.1),
        };
    }
    out.push_str("</xdr:wsDr>");
    (out, relations)
}

/// The texts of the notes.
fn comments_xml(sheet: &Sheet) -> String {
    let mut out = format!("{HEAD}<comments xmlns=\"{MAIN}\"><authors><author>Author</author></authors><commentList>");
    for ((row, column), note) in &sheet.parts.notes {
        let _ = write!(out, "<comment ref=\"{}\" authorId=\"0\"><text>", address(*row, *column));
        let mut add = |text: &str, font: &str| {
            let _ = write!(out, "<r>{font}");
            text_xml(&mut out, text);
            out.push_str("</r>");
        };
        match &note.text {
            RustTsCellValue::Rich(texts) => texts.iter().for_each(|(text, font)| add(text, font)),
            RustTsCellValue::Text(text) => add(text, ""),
            _ => {}
        }
        out.push_str("</text></comment>");
    }
    out.push_str("</commentList></comments>");
    out
}

/// The boxes of the notes.
fn note_shapes_xml(sheet: &Sheet) -> String {
    let mut out = format!("{HEAD}<xml xmlns:v=\"urn:schemas-microsoft-com:vml\" xmlns:o=\"urn:schemas-microsoft-com:office:office\" xmlns:x=\"urn:schemas-microsoft-com:office:excel\"><o:shapelayout v:ext=\"edit\"><o:idmap v:ext=\"edit\" data=\"1\"/></o:shapelayout><v:shapetype id=\"_x0000_t202\" coordsize=\"21600,21600\" o:spt=\"202\" path=\"m,l,21600r21600,l21600,xe\"><v:stroke joinstyle=\"miter\"/><v:path gradientshapeok=\"t\" o:connecttype=\"rect\"/></v:shapetype>");
    for (((row, column), note), id) in sheet.parts.notes.iter().zip(1025..) {
        let option = |name: &str, value: &Option<String>| value.as_ref().map_or(String::new(), |v| format!(" {name}=\"{}\"", escaped(v)));
        let _ = write!(out, "<v:shape id=\"_x0000_s{id}\" type=\"#_x0000_t202\" style=\"position:absolute; margin-left:105.3pt;margin-top:10.5pt;width:97.8pt;height:59.1pt;z-index:1;visibility:hidden\" fillcolor=\"infoBackground [80]\" strokecolor=\"none [81]\"{}><v:fill color2=\"infoBackground [80]\"/><v:shadow color=\"none [81]\" obscured=\"t\"/><v:path o:connecttype=\"none\"/><v:textbox style=\"mso-direction-alt:auto\"{}><div style=\"text-align:left\"/></v:textbox><x:ClientData ObjectType=\"Note\">", option("o:insetmode", &note.inset_mode), option("inset", &note.inset));
        if note.edit_as == "absolute" {
            out.push_str("<x:MoveWithCells/>");
        }
        if note.edit_as != "twoCells" {
            out.push_str("<x:SizeWithCells/>");
        }
        let top = row.saturating_sub(2);
        let place = note.anchor.clone().unwrap_or_else(|| format!("{column}, 6, {top}, 14, {}, 2, {}, 16", column + 2, top + 4));
        let _ = write!(out, "<x:Anchor>{}</x:Anchor><x:Locked>{}</x:Locked><x:AutoFill>False</x:AutoFill><x:LockText>{}</x:LockText><x:Row>{}</x:Row><x:Column>{}</x:Column></x:ClientData></v:shape>", escaped(&place), escaped(&note.locked), escaped(&note.lock_text), row - 1, column - 1);
    }
    out.push_str("</xml>");
    out
}

/// The documents of the parts of a sheet, and their types.
fn part_files(sheet: &Sheet, book: &Book, formats: &mut Formats, files: &mut Vec<(String, String)>, types: &mut String) {
    let id = sheet.id;
    let mut add = |name: String, content: &str, xml: String| {
        if !content.is_empty() {
            let _ = write!(types, "<Override PartName=\"/{name}\" ContentType=\"application/vnd.openxmlformats-officedocument.{content}+xml\"/>");
        }
        files.push((name, xml));
    };
    if !sheet.parts.images.is_empty() || !sheet.parts.charts.is_empty() {
        let (xml, relations) = drawing_xml(sheet, book);
        add(format!("xl/drawings/drawing{id}.xml"), "drawing", xml);
        add(format!("xl/drawings/_rels/drawing{id}.xml.rels"), "", relations_xml(&relations));
    }
    if !sheet.parts.notes.is_empty() {
        add(format!("xl/comments{id}.xml"), "spreadsheetml.comments", comments_xml(sheet));
        add(format!("xl/drawings/vmlDrawing{id}.vml"), "", note_shapes_xml(sheet));
    }
    for (chart, number) in sheet.parts.charts.iter().zip(chart_numbers(sheet, book)) {
        let xml = match &chart.body {
            ChartBody::Made(model) => chart_xml(model, book),
            ChartBody::Kept(text) => text.clone(),
        };
        add(format!("xl/charts/chart{number}.xml"), "drawingml.chart", xml);
    }
    for (pivot, number) in sheet.parts.pivots.iter().zip(pivot_numbers(sheet, book)) {
        let (table, cache) = pivot_files_xml(pivot, number, book, formats);
        add(format!("xl/pivotTables/pivotTable{number}.xml"), "spreadsheetml.pivotTable", table);
        add(format!("xl/pivotTables/_rels/pivotTable{number}.xml.rels"), "", relations_xml(&[format!("Type=\"{RELATIONS}/pivotCacheDefinition\" Target=\"../pivotCache/pivotCacheDefinition{number}.xml\"")]));
        add(format!("xl/pivotCache/pivotCacheDefinition{number}.xml"), "spreadsheetml.pivotCacheDefinition", cache);
    }
    for (table, number) in sheet.parts.tables.iter().zip(table_numbers(sheet, book)) {
        add(format!("xl/tables/table{number}.xml"), "spreadsheetml.table", table_xml(sheet, table, number, formats));
    }
}

/// The types of the files that are known by their extension.
fn part_types(book: &Book, types: &mut String) {
    let mut extensions: Vec<&str> = book.media.iter().map(|m| m.extension.as_str()).collect();
    extensions.sort_unstable();
    extensions.dedup();
    for extension in extensions {
        let extension = escaped(extension);
        let _ = write!(types, "<Default Extension=\"{extension}\" ContentType=\"image/{}\"/>", if extension == "jpg" { "jpeg" } else { &extension });
    }
    if book.sheets.iter().any(|s| !s.parts.notes.is_empty()) {
        types.push_str("<Default Extension=\"vml\" ContentType=\"application/vnd.openxmlformats-officedocument.vmlDrawing\"/>");
    }
}
`;

/** sheet.protect(password, options) */
export const PROTECT = String.raw`
#[allow(dead_code)]
impl RustTsWorksheet {
    pub fn protect(&self, password: Option<&str>, options: impl serde::Serialize) {
        let mut options = object(json(options));
        let mut rules = serde_json::Map::new();
        rules.insert(String::from("sheet"), Value::Bool(true));
        // The turns are a whole number.
        let turns = options.remove("spinCount").map_or(100_000, |n| n.as_f64().map_or(100_000, |n| (n.max(0.0) + 0.5).floor() as u32));
        if let Some(password) = password.filter(|p| !p.is_empty()) {
            let salt = salt();
            let text = |bytes: &[u8]| Value::from(::base64::Engine::encode(&::base64::engine::general_purpose::STANDARD, bytes));
            rules.insert(String::from("algorithmName"), Value::from("SHA-512"));
            rules.insert(String::from("saltValue"), text(&salt));
            rules.insert(String::from("spinCount"), Value::from(turns));
            rules.insert(String::from("hashValue"), text(&password_hash(password, &salt, turns)));
        }
        rules.extend(options);
        self.with(|s| s.parts.protection = Some(rules));
    }
}

/// 16 bytes that are not the same twice: the keys of a RandomState come from the system.
fn salt() -> [u8; 16] {
    use std::hash::{BuildHasher, Hasher};
    let mut salt = [0; 16];
    for part in salt.chunks_mut(8) {
        let mut hasher = std::collections::hash_map::RandomState::new().build_hasher();
        hasher.write(now().as_bytes());
        part.copy_from_slice(&hasher.finish().to_le_bytes());
    }
    salt
}

/// The hash of a password that Excel compares.
fn password_hash(password: &str, salt: &[u8], turns: u32) -> Vec<u8> {
    use ::sha2::Digest;
    let mut first = ::sha2::Sha512::new();
    first.update(salt);
    password.encode_utf16().for_each(|unit| first.update(unit.to_le_bytes()));
    let mut key = first.finalize();
    for turn in 0..turns {
        let mut next = ::sha2::Sha512::new();
        next.update(key);
        next.update(turn.to_le_bytes());
        key = next.finalize();
    }
    key.to_vec()
}
`;

/** The parts of a file, in the model. */
export const PARTS_READER = String.raw`
/// The images of the file, by their place.
fn read_media(files: &mut Files, book: &mut Book) -> HashMap<String, usize> {
    let mut found = HashMap::new();
    let names: Vec<String> = files.zip.file_names().map(|n| n.trim_start_matches('/').to_string()).filter(|n| n.starts_with("xl/media/")).collect();
    for name in names {
        let Some(extension) = name.rsplit_once('.').map(|(_, e)| e.to_string()) else { continue };
        if let Some(bytes) = files.bytes(&name) {
            found.insert(name, book.media.len());
            book.media.push(Media { extension, bytes });
        }
    }
    found
}

fn protection_rules(node: &Node) -> serde_json::Map<String, Value> {
    let mut rules = options(node, &["spinCount"], &["algorithmName", "hashValue", "saltValue", "password"]);
    for (name, value) in attributes(node.attributes) {
        let no = matches!(value, "0" | "false");
        match name {
            "sheet" if !no => put(&mut rules, name, Some(Value::Bool(true))),
            "objects" | "scenarios" | "selectLockedCells" | "selectUnlockedCells" if !no => put(&mut rules, name, Some(Value::Bool(false))),
            "sheet" | "objects" | "scenarios" | "selectLockedCells" | "selectUnlockedCells" => {}
            _ if no => put(&mut rules, name, Some(Value::Bool(true))),
            _ => {}
        }
    }
    rules
}

/// The documents that a sheet names: its notes, its images and its background.
fn read_parts(files: &mut Files, sheet: &mut Sheet, links: &HashMap<String, (String, String)>, media: &HashMap<String, usize>, styles: &FileStyles) {
    let place = |kind: &str| links.values().find(|(k, _)| k == kind).map(|(_, place)| place.as_str());
    let mut tables: Vec<&str> = links.values().filter(|(k, _)| k == "table").map(|(_, place)| place.as_str()).collect();
    tables.sort_unstable();
    sheet.parts.tables = tables.into_iter().filter_map(|p| read_table(&files.text(p)?, styles)).collect();
    let mut pivots: Vec<&str> = links.values().filter(|(k, _)| k == "pivotTable").map(|(_, place)| place.as_str()).collect();
    pivots.sort_unstable();
    sheet.parts.pivots = pivots.into_iter().filter_map(|p| read_pivot(p, files, &styles.formats)).collect();
    sheet.parts.background = place("image").and_then(|p| media.get(p)).copied();
    if let Some(text) = place("comments").and_then(|p| files.text(p)) {
        let shapes = place("vmlDrawing").and_then(|p| files.text(p)).unwrap_or_default();
        read_notes(&Node::of(&text), &Node::of(&shapes), sheet);
    }
    if let Some(name) = place("drawing") {
        let Some(text) = files.text(name) else { return };
        let links = files.relations(name);
        let drawing = Node::of(&text);
        sheet.parts.images = drawing.children.iter().filter_map(|anchor| read_image(anchor, &links, media)).collect();
        sheet.parts.charts = drawing.children.iter().filter_map(|anchor| read_chart(anchor, &links, files)).collect();
    }
}

fn read_notes(notes: &Node, shapes: &Node, sheet: &mut Sheet) {
    for comment in notes.child("commentList").into_iter().flat_map(|l| l.all("comment")) {
        let Some(place) = comment.get("ref").and_then(|r| place_of(&r).ok()) else { continue };
        let text = match comment.child("text").map_or(RustTsCellValue::Rich(Vec::new()), string_value) {
            RustTsCellValue::Rich(mut texts) if texts.len() == 1 && texts[0].1.is_empty() => RustTsCellValue::Text(texts.remove(0).0),
            text => text,
        };
        sheet.cell(place.0, place.1);
        sheet.parts.notes.insert(place, Note::new(text));
    }
    for shape in shapes.all("shape") {
        let Some(data) = shape.child("ClientData") else { continue };
        let text = |name: &str| data.child(name).map(|n| n.text.trim().to_string());
        let number = |name: &str| text(name).and_then(|t| t.parse::<u32>().ok());
        let (Some(row), Some(column)) = (number("Row"), number("Column")) else { continue };
        let Some(note) = sheet.parts.notes.get_mut(&(row + 1, column + 1)) else { continue };
        note.inset_mode = shape.get("o:insetmode").map(|m| m.into_owned());
        note.inset = shape.child("textbox").and_then(|t| t.get("inset")).map(|i| i.into_owned());
        note.anchor = text("Anchor").filter(|a| !a.is_empty());
        note.locked = text("Locked").unwrap_or_else(|| String::from("True"));
        note.lock_text = text("LockText").unwrap_or_else(|| String::from("True"));
        let marks = ["MoveWithCells", "SizeWithCells"].iter().filter(|n| data.child(n).is_some()).count();
        note.edit_as = String::from(["twoCells", "oneCells", "absolute"][marks]);
    }
}

fn read_image(anchor: &Node, links: &HashMap<String, (String, String)>, media: &HashMap<String, usize>) -> Option<Image> {
    let id = |node: &Node, name: &str| attributes(node.attributes).find(|(n, _)| n.rsplit(':').next() == Some(name)).and_then(|(_, id)| links.get(id));
    let picture = anchor.child("pic")?;
    let (_, file) = id(picture.child("blipFill")?.child("blip")?, "embed")?;
    let place = |name: &str| {
        let node = anchor.child(name)?;
        Some(["col", "colOff", "row", "rowOff"].map(|n| node.child(n).and_then(|v| v.text.trim().parse().ok()).unwrap_or(0)))
    };
    let link = picture.child("nvPicPr").and_then(|p| p.child("cNvPr")).and_then(|p| p.child("hlinkClick"));
    Some(Image {
        media: *media.get(file)?,
        from: place("from")?,
        to: place("to"),
        size: anchor.child("ext").map_or((0, 0), |e| (e.number("cx").unwrap_or(0.0) as i64, e.number("cy").unwrap_or(0.0) as i64)),
        edit_as: anchor.get("editAs").map_or_else(|| String::from("oneCell"), |e| e.into_owned()),
        link: link.and_then(|l| Some((id(l, "id")?.1.clone(), l.get("tooltip").map(|t| t.into_owned())))),
    })
}
`;
