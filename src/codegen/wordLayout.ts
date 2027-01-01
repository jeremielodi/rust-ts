// The Rust code that writes the parts of a Word file (wordRuntime.ts): the paragraphs, the tables, the
// images, the lists, the styles, the notes, the table of contents and the package.

export const WORD_LAYOUT = String.raw`
// ---------- the writer ----------

const BULLETS: &str = "default-bullet-numbering";
const OFFICE: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/// The links of a part to the other files: the number, the kind, the target, and whether it is outside.
type Relations = Vec<(String, String, String, bool)>;

/// A list: its instance, or the paragraph that starts it again.
#[derive(Clone, Copy, Debug, PartialEq)]
enum ListKey {
    Instance(i64),
    Restart(usize),
}

struct Abstract {
    reference: String,
    id: usize,
    levels: RustTsWord,
}

#[derive(Default)]
struct Numbering {
    abstracts: Vec<Abstract>,
    /// The reference, the instance, the number of the list and that of its definition.
    lists: Vec<(String, ListKey, usize, usize)>,
}

/// The notes that the references bring with them: new FootnoteReferenceRun({ children }).
#[derive(Default)]
struct Notes {
    own: Vec<(usize, i64, RustTsWord)>,
    highest: i64,
}

struct Media {
    bytes: Arc<Vec<u8>>,
    kind: String,
    name: String,
}

/// The hyperlink that is being written: an image inside it opens the same address.
struct Link {
    id: String,
    address: Option<String>,
}

struct Writer {
    relations: Relations,
    /// The images of the part.
    used: std::collections::BTreeSet<usize>,
    media: Vec<Media>,
    numbering: Numbering,
    /// The lists that started again, in this part.
    restarted: HashMap<String, usize>,
    links: Vec<Link>,
    /// A paragraph used twice has one link.
    linked: HashMap<(usize, usize), String>,
    link_count: usize,
    /// The width of the text, in the section and in the cell.
    section_width: f64,
    width: f64,
    in_document: bool,
    footnotes: Notes,
    endnotes: Notes,
    contents: Vec<(RustTsWord, f64)>,
    bookmarks: i64,
    open_bookmarks: HashMap<String, Vec<i64>>,
    drawings: i64,
}

fn address(part: &Arc<WordPart>) -> usize {
    Arc::as_ptr(part) as usize
}

fn field(name: &str, value: impl Into<RustTsWord>) -> (String, RustTsWord) {
    (name.to_string(), value.into())
}

impl Writer {
    fn relation(&mut self, kind: &str, target: &str, external: bool) -> String {
        self.link_count += 1;
        let id = format!("rIdLink{}", self.link_count);
        self.relations.push((id.clone(), format!("{OFFICE}/{kind}"), target.to_string(), external));
        id
    }

    /// The number of a list, which its first paragraph makes.
    fn list(&mut self, reference: &str, key: ListKey) -> Made<usize> {
        if let Some((_, _, number, _)) = self.numbering.lists.iter().find(|(name, k, _, _)| name == reference && *k == key) {
            return Ok(*number);
        }
        let Some(definition) = self.numbering.abstracts.iter().find(|a| a.reference == reference).map(|a| a.id) else {
            return failed(format!("A paragraph or style uses the numbering \"{reference}\", which isn't in the numbering option. Add it there with its levels"));
        };
        let number = self.numbering.lists.len() + 1;
        self.numbering.lists.push((reference.to_string(), key, number, definition));
        Ok(number)
    }

    /// The layout of a paragraph: "<w:pPr>". A style is not in the order of the lists.
    fn paragraph_properties(&mut self, options: &RustTsWord, paragraph: Option<usize>) -> Made<Xml> {
        let mut xml = Xml::new("w:pPr");
        let get = |name: &str| options.get(name);
        let numbering = get("numbering");
        if let Some(style) = get("style").when().or_else(|| get("heading").when()) {
            xml.push(Xml::new("w:pStyle").maybe("w:val", style.shown()));
        } else if paragraph.is_some() && (get("bullet").truthy() || (numbering.truthy() && !numbering.get("custom").truthy())) {
            xml.push(Xml::val("w:pStyle", "ListParagraph"));
        }
        for (name, option) in [("w:keepNext", "keepNext"), ("w:keepLines", "keepLines"), ("w:pageBreakBefore", "pageBreakBefore")] {
            xml.extend(on_off(name, get(option)));
        }
        if let Some(frame) = get("frame").when() {
            xml.push(frame_properties(frame)?);
        }
        xml.extend(on_off("w:widowControl", get("widowControl")));
        let number = |level: &RustTsWord, list: usize| -> Made<Xml> {
            if level.number().map_or(false, |n| n > 9.0) {
                return failed(String::from("Level cannot be greater than 9. Read more here: https://answers.microsoft.com/en-us/msoffice/forum/all/does-word-support-more-than-9-list-levels/d130fdcd-1781-446d-8c84-c6c79124e4d7"));
            }
            Ok(Xml::new("w:numPr").holding(Xml::new("w:ilvl").maybe("w:val", level.shown())).holding(Xml::val("w:numId", list)))
        };
        if get("bullet").truthy() && numbering.given().is_none() {
            xml.push(number(get("bullet").get("level"), 1)?);
        }
        if numbering.truthy() {
            let reference = numbering.get("reference").shown().unwrap_or_default();
            let instance = numbering.get("instance").number();
            let key = match (instance, paragraph) {
                (Some(n), _) => ListKey::Instance(n as i64),
                (None, Some(paragraph)) if numbering.get("restart").truthy() => {
                    self.restarted.insert(reference.clone(), paragraph);
                    ListKey::Restart(paragraph)
                }
                _ => self.restarted.get(&reference).map_or(ListKey::Instance(0), |id| ListKey::Restart(*id)),
            };
            let list = self.list(&reference, key)?;
            xml.push(number(numbering.get("level"), list)?);
        } else if numbering.given().is_some() {
            xml.push(number(&RustTsWord::Number(0.0), 0)?);
        }
        xml.extend(on_off("w:suppressLineNumbers", get("suppressLineNumbers")));
        let sides = [("w:top", "top"), ("w:left", "left"), ("w:bottom", "bottom"), ("w:right", "right"), ("w:between", "between")];
        if get("thematicBreak").truthy() {
            let line = RustTsWord::Object(vec![field("color", "auto"), field("space", 1), field("style", "single"), field("size", 6)]);
            let sides_given = get("border").clone().or(Vec::new()).spread(RustTsWord::Object(vec![field("bottom", line)]));
            xml.push_filled(borders("w:pBdr", &sides_given, &sides)?);
        } else if let Some(options) = get("border").when() {
            xml.push_filled(borders("w:pBdr", options, &sides)?);
        }
        if let Some(options) = get("shading").when() {
            xml.push(shading(options)?);
        }
        let mut tabs = Xml::new("w:tabs");
        let mut tab = |kind: Option<String>, position: &RustTsWord, leader: Option<String>| -> Made<()> {
            tabs.push(Xml::new("w:tab").maybe("w:val", kind).maybe("w:pos", sized(position, true)?).maybe("w:leader", leader));
            Ok(())
        };
        if let Some(position) = get("rightTabStop").given() {
            tab(Some(String::from("right")), position, None)?;
        }
        for stop in get("tabStops").items() {
            tab(stop.get("type").shown(), stop.get("position"), stop.get("leader").shown())?;
        }
        if let Some(position) = get("leftTabStop").given() {
            tab(Some(String::from("left")), position, None)?;
        }
        xml.push_filled(tabs);
        if let Some(wrap) = get("wordWrap").given() {
            xml.push(if wrap.truthy() { Xml::val("w:wordWrap", 0) } else { Xml::new("w:wordWrap") });
        }
        for (name, option) in [
            ("w:overflowPunct", "overflowPunctuation"), ("w:autoSpaceDE", "autoSpaceLatinAndEastAsianText"),
            ("w:autoSpaceDN", "autoSpaceEastAsianText"), ("w:bidi", "bidirectional"),
        ] {
            xml.extend(on_off(name, get(option)));
        }
        if let Some(space) = get("spacing").when() {
            let mut spacing = Xml::new("w:spacing");
            for (name, option) in [("w:after", "after"), ("w:before", "before"), ("w:line", "line")] {
                spacing = spacing.maybe(name, whole_or_text(space.get(option))?);
            }
            for (name, option) in [("w:lineRule", "lineRule"), ("w:beforeAutospacing", "beforeAutoSpacing"), ("w:afterAutospacing", "afterAutoSpacing")] {
                spacing = spacing.maybe(name, space.get(option).shown());
            }
            xml.push(spacing);
        }
        if let Some(indent) = get("indent").when() {
            let mut written = Xml::new("w:ind");
            for (name, option) in [("w:start", "start"), ("w:end", "end"), ("w:left", "left"), ("w:right", "right")] {
                written = written.maybe(name, sized(indent.get(option), true)?);
            }
            for (name, option) in [("w:hanging", "hanging"), ("w:firstLine", "firstLine")] {
                written = written.maybe(name, sized(indent.get(option), false)?);
            }
            xml.push(written.maybe("w:firstLineChars", whole_or_text(indent.get("firstLineChars"))?));
        }
        xml.extend(on_off("w:contextualSpacing", get("contextualSpacing")));
        if let Some(alignment) = get("alignment").when().and_then(RustTsWord::shown) {
            let side = match alignment.as_str() {
                "left" if get("bidirectional").truthy() => "right",
                "right" if get("bidirectional").truthy() => "left",
                other => other,
            };
            xml.push(Xml::val("w:jc", side));
        }
        if let Some(level) = get("outlineLevel").given() {
            xml.push(Xml::new("w:outlineLvl").maybe("w:val", level.shown()));
        }
        if let Some(run) = get("run").when() {
            xml.push_filled(run_properties(run)?);
        }
        Ok(xml)
    }

    fn paragraph(&mut self, options: &RustTsWord, id: usize, section: Option<Xml>) -> Made<Xml> {
        let mut xml = Xml::new("w:p");
        let mut properties = if options.text().is_some() { Xml::new("w:pPr") } else { self.paragraph_properties(options, Some(id))? };
        properties.extend(section);
        xml.push_filled(properties);
        if let Some(text) = if options.text().is_some() { Some(options) } else { options.get("text").when() } {
            xml.extend(self.text_run(text, id)?);
        }
        for child in options.get("children").items() {
            xml.extend(self.inline(child, id)?);
        }
        Ok(xml)
    }

    // ---------- the texts ----------

    fn text_run(&mut self, options: &RustTsWord, paragraph: usize) -> Made<Vec<Xml>> {
        if options.text().is_some() {
            return self.run(&NULL, std::slice::from_ref(options), 0, paragraph);
        }
        let breaks = options.get("break").number().map_or(0, |n| n.ceil() as usize);
        match options.get("children") {
            RustTsWord::List(children) => self.run(options, children, breaks, paragraph),
            _ => self.run(options, options.get("text").given().map_or(&[], std::slice::from_ref), breaks, paragraph),
        }
    }

    /// A run ends at a field, and at a run inside it: what follows is in the next ones.
    fn run(&mut self, options: &RustTsWord, children: &[RustTsWord], breaks: usize, paragraph: usize) -> Made<Vec<Xml>> {
        let mut xml = Xml::new("w:r");
        xml.push_filled(run_properties(options)?);
        let mut empty = breaks == 0;
        for _ in 0..breaks {
            xml.push(Xml::new("w:br"));
        }
        for (i, child) in children.iter().enumerate() {
            let rest = &children[i + 1..];
            let following = if let Some(text) = child.text() {
                let instruction = match text {
                    "CURRENT" => "PAGE",
                    "TOTAL_PAGES" => "NUMPAGES",
                    "TOTAL_PAGES_IN_SECTION" => "SECTIONPAGES",
                    "SECTION" => "SECTION",
                    _ => {
                        xml.extend(text_lines(text));
                        empty = false;
                        continue;
                    }
                };
                let properties = run_properties(options)?;
                let part = |content: Xml| {
                    let mut run = Xml::new("w:r");
                    run.push_filled(properties.clone());
                    run.holding(content)
                };
                let mut parts = vec![part(space_preserved("w:instrText", instruction)), part(field_char("separate")), part(field_char("end"))];
                if empty {
                    xml.push(field_char("begin"));
                } else {
                    parts.insert(0, part(field_char("begin")));
                }
                parts
            } else {
                let inside = self.inline(child, paragraph)?;
                if inside.iter().all(|child| child.name != "w:r") {
                    empty &= inside.is_empty();
                    xml.extend(inside);
                    continue;
                }
                inside
            };
            let mut runs = vec![xml];
            runs.extend(following);
            if !rest.is_empty() {
                runs.extend(self.run(options, rest, 0, paragraph)?);
            }
            return Ok(runs);
        }
        Ok(vec![xml])
    }

    /// A child of a paragraph, of a link or of a run.
    fn inline(&mut self, child: &RustTsWord, paragraph: usize) -> Made<Vec<Xml>> {
        let part = match child {
            RustTsWord::Part(part) => part,
            RustTsWord::Text(text) => return Ok(vec![Xml::new("w:r").holding(space_preserved("w:t", text.as_str()))]),
            _ => return Ok(Vec::new()),
        };
        let options = &part.options;
        match part.class {
            "TextRun" => self.text_run(options, paragraph),
            "PageBreak" => Ok(vec![Xml::new("w:r").holding(Xml::new("w:br").with("w:type", "page"))]),
            "ColumnBreak" => Ok(vec![Xml::new("w:r").holding(Xml::new("w:br").with("w:type", "column"))]),
            "Tab" => Ok(vec![Xml::new("w:tab")]),
            "NoBreakHyphen" => Ok(vec![Xml::new("w:noBreakHyphen")]),
            "SoftHyphen" => Ok(vec![Xml::new("w:softHyphen")]),
            "CarriageReturn" => Ok(vec![Xml::new("w:cr")]),
            "ImageRun" => self.image(options).map(|image| vec![image]),
            "Bookmark" => {
                let id = address(part);
                let mut inside = vec![Xml::new("w:bookmarkStart").maybe("w:name", options.get("id").shown()).with("w:id", id)];
                for child in options.get("children").items() {
                    inside.extend(self.inline(child, paragraph)?);
                }
                inside.push(Xml::new("w:bookmarkEnd").with("w:id", id));
                Ok(inside)
            }
            "InternalHyperlink" => {
                let anchor = options.get("anchor").shown().unwrap_or_default();
                self.link_count += 1;
                let link = Link { id: format!("rIdLink{}", self.link_count), address: Some(format!("#{anchor}")) };
                self.hyperlink(options, paragraph, link, Some(&anchor), false).map(|link| vec![link])
            }
            "ExternalHyperlink" => {
                let address_text = options.get("link").shown().unwrap_or_default();
                // The place in the page is apart: Word opens the address, then goes there.
                let (target, anchor) = match address_text.find('#') {
                    Some(i) if i > 0 && (1..=255).contains(&address_text[i + 1..].encode_utf16().count()) => (&address_text[..i], Some(&address_text[i + 1..])),
                    _ => (address_text.as_str(), None),
                };
                let key = (paragraph, address(part));
                let id = match self.linked.get(&key) {
                    Some(id) => id.clone(),
                    None => {
                        let id = self.relation("hyperlink", target, true);
                        self.linked.insert(key, id.clone());
                        id
                    }
                };
                let link = Link { id, address: anchor.map(|_| address_text.clone()) };
                self.hyperlink(options, paragraph, link, anchor, true).map(|link| vec![link])
            }
            "FootnoteReferenceRun" => self.note_reference(part, options, true),
            "EndnoteReferenceRun" => self.note_reference(part, options, false),
            class => failed(format!("{class} cannot be in a paragraph")),
        }
    }

    fn hyperlink(&mut self, options: &RustTsWord, paragraph: usize, link: Link, anchor: Option<&str>, external: bool) -> Made<Xml> {
        let id = if external { Some(link.id.clone()) } else { None };
        let mut xml = Xml::new("w:hyperlink").with("w:history", 1).maybe("w:anchor", anchor.map(String::from)).maybe("r:id", id).maybe("w:tooltip", options.get("tooltip").shown());
        self.links.push(link);
        for child in options.get("children").items() {
            xml.extend(self.inline(child, paragraph)?);
        }
        self.links.pop();
        Ok(xml)
    }

    fn note_reference(&mut self, part: &Arc<WordPart>, options: &RustTsWord, foot: bool) -> Made<Vec<Xml>> {
        let id = match options.number() {
            Some(id) => id as i64,
            // A note belongs to the body: docx writes nothing in a header.
            None if !self.in_document => return Ok(Vec::new()),
            None => {
                let notes = if foot { &mut self.footnotes } else { &mut self.endnotes };
                match notes.own.iter().find(|(of, _, _)| *of == address(part)) {
                    Some((_, id, _)) => *id,
                    None => {
                        notes.highest += 1;
                        notes.own.push((address(part), notes.highest, options.get("children").clone()));
                        notes.highest
                    }
                }
            }
        };
        let (style, name) = if foot { ("FootnoteReference", "w:footnoteReference") } else { ("EndnoteReference", "w:endnoteReference") };
        Ok(vec![note_mark(style, Xml::new(name).with("w:id", id))])
    }

    // ---------- the images ----------

    fn image(&mut self, options: &RustTsWord) -> Made<Xml> {
        let RustTsWord::Bytes(bytes) = options.get("data") else { return failed(String::from("the data of an ImageRun is a Buffer")) };
        let kind = match options.get("type").text() {
            Some(kind) => kind,
            None => match [("png", &b"\x89PNG\r\n\x1a\n"[..]), ("jpg", b"\xff\xd8\xff"), ("gif", b"GIF87a"), ("gif", b"GIF89a"), ("bmp", b"BM")].iter().find(|(_, start)| bytes.starts_with(start)) {
                Some((kind, _)) => kind,
                None => return failed(String::from("ImageRun: type isn't given, and data isn't a PNG, JPEG, GIF or BMP file to read it from. Give its type")),
            },
        };
        let number = match self.media.iter().position(|m| m.kind == kind && m.bytes == *bytes) {
            Some(number) => number,
            None => {
                let name = format!("image{}.{kind}", self.media.iter().filter(|m| m.kind == kind).count() + 1);
                self.media.push(Media { bytes: bytes.clone(), kind: kind.to_string(), name });
                self.media.len() - 1
            }
        };
        self.used.insert(number);
        let transformation = options.get("transformation");
        let size = |name: &str, side: &str| -> Made<f64> {
            let value = round(transformation.get(name).number().unwrap_or(f64::NAN) * 9525.0);
            if value > 2_147_483_647.0 {
                return failed(format!("Invalid drawing {side} {value} EMUs ({} pixels). Word won't open a drawing with a {side} over 2147483647 EMUs (225456 pixels). Sizes such as an ImageRun's transformation are in pixels, not EMUs", round(value / 9525.0)));
            }
            Ok(value)
        };
        let (width, height) = (size("width", "width")?, size("height", "height")?);
        let locks = options.get("locks");
        let locked = |name: &str, default: bool| locks.get(name).given().map_or(default, RustTsWord::truthy);

        let mut properties = Xml::new("wp:docPr").with("id", 1);
        let alt = options.get("altText");
        properties = properties.with("name", alt.get("name").shown().unwrap_or_default())
            .maybe("descr", alt.get("description").when().and_then(RustTsWord::shown)).maybe("title", alt.get("title").when().and_then(RustTsWord::shown));
        let click = self.click();
        properties.extend(click.as_ref().map(|id| Xml::new("a:hlinkClick").with("xmlns:a", "http://schemas.openxmlformats.org/drawingml/2006/main").with("r:id", id)));

        let mut frame = Xml::new("wp:cNvGraphicFramePr");
        if locked("aspectRatio", true) || locked("selection", false) || locked("size", false) {
            let one = |on: bool| if on { Some(String::from("1")) } else { None };
            frame.push(Xml::new("a:graphicFrameLocks").with("xmlns:a", "http://schemas.openxmlformats.org/drawingml/2006/main")
                .maybe("noSelect", one(locked("selection", false))).maybe("noChangeAspect", one(locked("aspectRatio", true))).maybe("noResize", one(locked("size", false))));
        }

        let mut description = Xml::new("pic:cNvPr").with("id", 0).with("name", "").with("descr", "");
        description.extend(click.map(|id| Xml::new("a:hlinkClick").with("r:id", id)));
        let one = |on: bool| if on { Some(String::from("1")) } else { None };
        let kept = Xml::new("pic:cNvPicPr").holding(Xml::new("a:picLocks").maybe("noRot", one(locked("rotation", false)))
            .maybe("noChangeAspect", one(locked("aspectRatio", true))).with("noChangeArrowheads", 1).maybe("noCrop", one(locked("cropping", false))));
        let mut source = Xml::new("a:srcRect");
        for (name, side) in [("l", "left"), ("t", "top"), ("r", "right"), ("b", "bottom")] {
            if let Some(part) = options.get("crop").get(side).number() {
                if !(0.0..=100.0).contains(&part) {
                    return failed(format!("Invalid crop {side} {part}. Expected a number from 0 to 100"));
                }
                source = source.with(name, round(part * 1000.0));
            }
        }
        let flip = transformation.get("flip");
        let rotation = transformation.get("rotation").when().and_then(RustTsWord::number).map(|degrees| round(degrees * 60_000.0).to_string());
        let place = Xml::new("a:xfrm").maybe("flipV", flip.get("vertical").shown()).maybe("flipH", flip.get("horizontal").shown()).maybe("rot", rotation)
            .holding(Xml::new("a:off").with("x", 0).with("y", 0)).holding(Xml::new("a:ext").with("cx", width).with("cy", height));
        let picture = Xml::new("pic:pic").with("xmlns:pic", "http://schemas.openxmlformats.org/drawingml/2006/picture")
            .holding(Xml::new("pic:nvPicPr").holding(description).holding(kept))
            .holding(Xml::new("pic:blipFill").holding(Xml::new("a:blip").with("r:embed", format!("{{{number}}}")).with("cstate", "none")).holding(source)
                .holding(Xml::new("a:stretch").holding(Xml::new("a:fillRect"))))
            .holding(Xml::new("pic:spPr").with("bwMode", "auto").holding(place)
                .holding(Xml::new("a:prstGeom").with("prst", "rect").holding(Xml::new("a:avLst"))));
        let graphic = Xml::new("a:graphic").with("xmlns:a", "http://schemas.openxmlformats.org/drawingml/2006/main")
            .holding(Xml::new("a:graphicData").with("uri", "http://schemas.openxmlformats.org/drawingml/2006/picture").holding(picture));

        let extent = Xml::new("wp:extent").with("cx", width).with("cy", height);
        let effect = Xml::new("wp:effectExtent").with("t", 0).with("r", 0).with("b", 0).with("l", 0);
        let floating = options.get("floating");
        let mut drawing = if floating.truthy() { anchor(floating, height)? } else { Xml::new("wp:inline").with("distT", 0).with("distB", 0).with("distL", 0).with("distR", 0) };
        drawing.push(extent);
        drawing.push(effect);
        if floating.truthy() {
            drawing.push(wrapping(floating)?);
        }
        for part in [properties, frame, graphic] {
            drawing.push(part);
        }
        let mut xml = Xml::new("w:r");
        xml.push_filled(run_properties(options.get("run"))?);
        Ok(xml.holding(Xml::new("w:drawing").holding(drawing)))
    }

    /// The link of an image that is in a hyperlink.
    fn click(&mut self) -> Option<String> {
        let link = self.links.last()?;
        let (id, address) = (link.id.clone(), link.address.clone());
        let Some(address) = address else { return Some(id) };
        let image = format!("{id}Image");
        if !self.relations.iter().any(|(known, _, _, _)| *known == image) {
            let external = !address.starts_with('#');
            self.relations.push((image.clone(), format!("{OFFICE}/hyperlink"), address, external));
        }
        Some(image)
    }

    // ---------- the tables ----------

    fn table(&mut self, options: &RustTsWord) -> Made<Xml> {
        let given: Vec<&Arc<WordPart>> = options.get("rows").items().iter().filter_map(|row| row.part("TableRow")).collect();
        let mut rows: Vec<Vec<Cell>> = given.iter().map(|row| row.options.get("children").items().iter().filter_map(|cell| cell.part("TableCell"))
            .map(|cell| Cell { options: &cell.options, left: None }).collect()).collect();
        // A cell on several rows has an empty cell in each of the next ones.
        for i in 0..rows.len().saturating_sub(1) {
            let mut column = 0;
            for j in 0..rows[i].len() {
                let cell = rows[i][j];
                if cell.row_span() > 1.0 {
                    let place = place_of_column(&rows[i + 1], column);
                    rows[i + 1].insert(place, Cell { options: cell.options, left: Some(cell.row_span() - 1.0) });
                }
                column += cell.span();
            }
        }
        let width = options.get("width").given().cloned().unwrap_or_else(|| RustTsWord::Object(vec![field("size", 100)]));
        let fixed: Option<Vec<f64>> = options.get("columnWidths").given().map(|widths| widths.items().iter().filter_map(RustTsWord::number).collect());
        let available = self.width;
        let columns = match &fixed {
            Some(widths) => widths.clone(),
            None => column_widths(&rows, &width, available)?,
        };
        let mut scale = 1.0;
        if let Some(widths) = &fixed {
            let total: f64 = widths.iter().sum();
            let wanted = preferred_width(&width, available)?.unwrap_or(0.0);
            if total > 0.0 && wanted > total {
                scale = wanted / total;
            }
        }

        let mut xml = Xml::new("w:tbl");
        xml.push_filled(table_properties(options, &width)?);
        let mut grid = Xml::new("w:tblGrid");
        for width in &columns {
            grid.push(Xml::new("w:gridCol").with("w:w", positive(*width)?));
        }
        xml.push(grid);
        for (row, cells) in given.iter().zip(&rows) {
            if cells.is_empty() {
                continue;
            }
            let mut written = Xml::new("w:tr");
            written.push_filled(row_properties(&row.options)?);
            let mut column = 0;
            for cell in cells {
                let spanned = columns.get(column..).unwrap_or(&[]);
                let spanned = &spanned[..spanned.len().min(cell.span())];
                let sum: f64 = spanned.iter().sum();
                let whole_span = spanned.len() == cell.span();
                let own = cell.options.get("width").given().is_some();
                let set = if fixed.is_some() && !own && whole_span && round(sum * scale) > 0.0 { Some(round(sum * scale)) } else { None };
                self.width = if spanned.is_empty() { self.section_width } else if !own && whole_span { sum * scale } else { sum };
                let mut content = self.cell(cell, set)?;
                self.width = available;
                if let Some(keep) = row.options.get("keepNext").given() {
                    keep_next(&mut content, keep);
                }
                written.push(content);
                column += cell.span();
            }
            xml.push(written);
        }
        Ok(xml)
    }

    fn cell(&mut self, cell: &Cell, column_width: Option<f64>) -> Made<Xml> {
        let options = cell.options;
        let mut properties = Xml::new("w:tcPr");
        if let Some(width) = column_width {
            properties.push(Xml::new("w:tcW").with("w:type", "dxa").with("w:w", width));
        } else if let Some(width) = options.get("width").when() {
            properties.push(table_width("w:tcW", width.get("type").text().unwrap_or("auto"), width.get("size"))?);
        }
        if let Some(span) = options.get("columnSpan").when().and_then(RustTsWord::number) {
            properties.push(Xml::val("w:gridSpan", whole(span)?));
        }
        if cell.left.is_some() {
            properties.push(Xml::val("w:vMerge", "continue"));
        } else if let Some(merge) = options.get("verticalMerge").when() {
            properties.push(Xml::new("w:vMerge").maybe("w:val", merge.shown()));
        } else if cell.row_span() > 1.0 {
            properties.push(Xml::val("w:vMerge", "restart"));
        }
        if let Some(sides) = options.get("borders").when() {
            properties.push_filled(borders("w:tcBorders", sides, &[
                ("w:top", "top"), ("w:start", "start"), ("w:left", "left"), ("w:bottom", "bottom"), ("w:end", "end"), ("w:right", "right"),
                ("w:tl2br", "diagonalDown"), ("w:tr2bl", "diagonalUp"),
            ])?);
        }
        if let Some(options) = options.get("shading").when() {
            properties.push(shading(options)?);
        }
        // The cells that continue another one keep these options, but this one.
        if cell.left.is_none() && matches!(options.get("wrapText"), RustTsWord::Bool(false)) {
            properties.push(Xml::new("w:noWrap"));
        }
        if let Some(options) = options.get("margins").when() {
            properties.push_filled(margins("w:tcMar", options)?);
        }
        if let Some(direction) = options.get("textDirection").when() {
            properties.push(Xml::new("w:textDirection").maybe("w:val", direction.shown()));
        }
        if let Some(align) = options.get("verticalAlign").when() {
            properties.push(Xml::new("w:vAlign").maybe("w:val", align.shown()));
        }
        let mut xml = Xml::new("w:tc");
        xml.push_filled(properties);
        let children = options.get("children").items();
        if cell.left.is_some() {
            // Its paragraph has the alignment of the last one.
            let mut layout = Vec::new();
            if let Some(last) = children.last().and_then(|child| child.part("Paragraph")) {
                layout = vec![field("alignment", last.options.get("alignment").clone()), field("bidirectional", last.options.get("bidirectional").clone())];
            }
            xml.push(self.paragraph(&RustTsWord::Object(layout), 0, None)?);
            return Ok(xml);
        }
        for child in children {
            xml.extend(self.block(child, None)?);
        }
        // Word needs a paragraph at the end of a cell.
        if children.last().and_then(|child| child.part("Paragraph")).is_none() {
            xml.push(Xml::new("w:p"));
        }
        Ok(xml)
    }

    /// A child of a section, of a cell, of a header or of a note.
    fn block(&mut self, child: &RustTsWord, section: Option<Xml>) -> Made<Option<Xml>> {
        let RustTsWord::Part(part) = child else { return Ok(None) };
        match part.class {
            "Paragraph" => self.paragraph(&part.options, address(part), section),
            "Table" => self.table(&part.options),
            "TableOfContents" => self.table_of_contents(&part.options),
            class => failed(format!("{class} must be in a Paragraph")),
        }.map(Some)
    }

    fn blocks(&mut self, children: &RustTsWord) -> Made<Vec<Xml>> {
        let mut blocks = Vec::new();
        for child in children.items() {
            blocks.extend(self.block(child, None)?);
        }
        Ok(blocks)
    }

    // ---------- the table of contents ----------

    fn table_of_contents(&mut self, arguments: &RustTsWord) -> Made<Xml> {
        let title = arguments.items().first().and_then(RustTsWord::shown).unwrap_or_else(|| String::from("Table of Contents"));
        let options = arguments.items().get(1).unwrap_or(&NULL);
        let mut properties = Xml::new("w:sdtPr");
        if !title.is_empty() {
            properties.push(Xml::val("w:alias", title));
        }
        properties.push(Xml::new("w:docPartObj").holding(Xml::val("w:docPartGallery", "Table of Contents")).holding(Xml::new("w:docPartUnique")));
        let content = Xml::new("w:sdtContent").holding(Xml::new("w:p").holding(contents_field(options))).holding(Xml::new("w:p").holding(Xml::new("w:r").holding(field_char("end"))));
        self.contents.push((options.clone(), self.section_width));
        let mut xml = Xml::new("w:sdt").holding(properties).holding(content);
        xml.contents = self.contents.len();
        Ok(xml)
    }

    /// The entries of the tables of contents, from the headings of the body: Word updates the numbers of the pages.
    fn fill_contents(&mut self, body: &mut Vec<Xml>, styles: &Xml) -> Made<()> {
        if self.contents.is_empty() {
            return Ok(());
        }
        let styles = ParagraphStyles::of(styles);
        let mut marks = Vec::new();
        let mut names: std::collections::HashSet<String> = std::collections::HashSet::new();
        body.iter().for_each(|block| bookmark_marks(block, &mut marks));
        names.extend(marks.iter().filter_map(|(_, name)| name.clone()));
        // The heading of each table: its level, its title and its bookmark.
        let mut entries: Vec<Vec<(i64, String, String)>> = self.contents.iter().map(|_| Vec::new()).collect();
        let contents = self.contents.clone();
        let mut open: Vec<(String, String)> = Vec::new();
        let mut place = 0;
        let mut headings = 0;
        each_block(body, &mut |block| {
            if block.name != "w:p" {
                return;
            }
            let mut marks = Vec::new();
            bookmark_marks(block, &mut marks);
            let mut inside: Vec<String> = open.iter().map(|(_, name)| name.clone()).collect();
            for (id, name) in marks {
                match name {
                    Some(name) => {
                        inside.push(name.clone());
                        open.push((id, name));
                    }
                    None => open.retain(|(known, _)| *known != id),
                }
            }
            let text = paragraph_text(block);
            let levels: Vec<Option<i64>> = contents.iter().map(|(options, _)| styles.level_in(options, block, &text, &inside)).collect();
            if levels.iter().all(Option::is_none) {
                return;
            }
            let name = loop {
                place += 1;
                let name = format!("_Toc{place}");
                if !names.contains(&name) {
                    break name;
                }
            };
            headings += 1;
            let start = usize::from(block.children().next().map_or(false, |child| child.name == "w:pPr"));
            block.nodes.insert(start, Node::Element(Xml::new("w:bookmarkStart").with("w:name", &name).with("w:id", format!("toc{headings}"))));
            block.push(Xml::new("w:bookmarkEnd").with("w:id", format!("toc{headings}")));
            for (level, entries) in levels.iter().zip(entries.iter_mut()) {
                if let Some(level) = level {
                    entries.push((*level, text.clone(), name.clone()));
                }
            }
        });
        let mut written = Vec::new();
        for ((options, width), entries) in contents.iter().zip(&entries) {
            written.push(if entries.is_empty() { None } else { Some(self.contents_entries(options, *width, entries, &styles)?) });
        }
        each_block(body, &mut |block| {
            if block.contents == 0 {
                return;
            }
            if let Some(content) = written[block.contents - 1].take() {
                block.nodes.pop();
                block.push(content);
            }
        });
        Ok(())
    }

    fn contents_entries(&mut self, options: &RustTsWord, width: f64, entries: &[(i64, String, String)], styles: &ParagraphStyles) -> Made<Xml> {
        let hidden = options.get("pageNumbersEntryLevelsRange").when().map(|range| level_range(range).unwrap_or((1, 9)));
        let leader = options.get("tabLeader").shown().unwrap_or_else(|| String::from("dot"));
        let linked = options.get("hyperlink").truthy();
        let mut content = Xml::new("w:sdtContent");
        for (i, (level, title, bookmark)) in entries.iter().enumerate() {
            let mut runs = Vec::new();
            let title = if options.get("preserveTabInEntries").truthy() { title.clone() } else { title.replace('\t', " ") };
            let lines: Vec<String> = if options.get("preserveNewLineInEntries").truthy() { title.split('\n').map(String::from).collect() } else { vec![title.replace('\n', " ")] };
            for (i, line) in lines.iter().enumerate() {
                let mut run = Xml::new("w:r");
                if i > 0 {
                    run.push(Xml::new("w:br"));
                }
                for (j, part) in line.split('\t').enumerate() {
                    if j > 0 {
                        run.push(Xml::new("w:tab"));
                    }
                    if !part.is_empty() {
                        run.push(space_preserved("w:t", part));
                    }
                }
                runs.push(run);
            }
            if hidden.map_or(true, |(from, to)| *level < from || *level > to) {
                let separator = match options.get("entryAndPageNumberSeparator").when() {
                    Some(text) => text_lines(text.text().unwrap_or("")),
                    None => vec![Xml::new("w:tab")],
                };
                let mut run = Xml::new("w:r");
                run.extend(separator);
                runs.push(run);
                runs.push(Xml::new("w:r").holding(field_char("begin").with("w:dirty", true))
                    .holding(space_preserved("w:instrText", format!("PAGEREF {bookmark}{}", if linked { " \\h" } else { "" })))
                    .holding(field_char("separate")).holding(field_char("end")));
            }
            let tab = RustTsWord::Object(vec![field("type", "right"), field("position", width), field("leader", leader.as_str())]);
            let layout = RustTsWord::Object(vec![field("style", styles.entry_style(*level)), (String::from("tabStops"), RustTsWord::List(vec![tab]))]);
            let mut paragraph = self.paragraph(&layout, 0, None)?;
            if i == 0 {
                paragraph.push(contents_field(options));
            }
            if linked {
                let mut link = Xml::new("w:hyperlink").with("w:history", 1).with("w:anchor", bookmark);
                link.extend(runs);
                paragraph.push(link);
            } else {
                paragraph.extend(runs);
            }
            content.push(paragraph);
        }
        Ok(content.holding(Xml::new("w:p").holding(Xml::new("w:r").holding(field_char("end")))))
    }

    // ---------- the styles ----------

    fn style(&mut self, kind: &str, options: &RustTsWord) -> Made<Xml> {
        let id = options.get("id").shown();
        let mut xml = Xml::new("w:style").with("w:type", kind).maybe("w:styleId", id.clone());
        if let Some(name) = options.get("name").when() {
            xml.push(Xml::new("w:name").maybe("w:val", name.shown()));
        }
        for (name, option) in [("w:basedOn", "basedOn"), ("w:next", "next"), ("w:link", "link")] {
            if let Some(value) = options.get(option).when().and_then(RustTsWord::shown) {
                if option != "basedOn" || Some(&value) != id.as_ref() {
                    xml.push(Xml::val(name, value));
                }
            }
        }
        if let Some(priority) = options.get("uiPriority").number() {
            xml.push(Xml::val("w:uiPriority", whole(priority)?));
        }
        for (name, option) in [("w:semiHidden", "semiHidden"), ("w:unhideWhenUsed", "unhideWhenUsed"), ("w:qFormat", "quickFormat")] {
            xml.extend(on_off(name, options.get(option)));
        }
        if kind == "paragraph" {
            xml.push_filled(self.paragraph_properties(options.get("paragraph"), None)?);
        }
        xml.push_filled(run_properties(options.get("run"))?);
        Ok(xml)
    }

    fn styles(&mut self, options: &RustTsWord) -> Made<Xml> {
        let given = options.get("default");
        let document = given.get("document");
        let mut defaults = Xml::new("w:docDefaults");
        let mut run = Xml::new("w:rPrDefault");
        run.push_filled(run_properties(document.get("run"))?);
        let mut paragraph = Xml::new("w:pPrDefault");
        paragraph.push_filled(self.paragraph_properties(document.get("paragraph"), None)?);
        defaults.push(run);
        defaults.push(paragraph);

        let mut styles: Vec<Xml> = Vec::new();
        for (key, kind, default) in default_styles(document.get("run").get("size"))? {
            let written = if key == "normalTable" {
                let size = |name: &'static str, width: u32| Xml::new(name).with("w:type", "dxa").with("w:w", width);
                let margins = Xml::new("w:tblCellMar").holding(size("w:top", 0)).holding(size("w:left", 108)).holding(size("w:bottom", 0)).holding(size("w:right", 108));
                let mut table = self.style(kind, &default)?;
                table.attributes.push(("w:default", String::from("true")));
                table.holding(Xml::new("w:tblPr").holding(size("w:tblInd", 0)).holding(margins))
            } else {
                self.style(kind, &merged(&default, given.get(key)))?
            };
            styles.push(written);
        }
        let contents = styles.iter().position(|style| style.attribute("w:styleId") == Some("TOC1")).unwrap_or(0);
        let defaults_count = styles.len();
        for style in options.get("paragraphStyles").items() {
            styles.push(self.style("paragraph", style)?);
        }
        let usual = RustTsWord::Object(vec![field("uiPriority", 99), field("unhideWhenUsed", true)]);
        for style in options.get("characterStyles").items() {
            styles.push(self.style("character", &merged(&usual, style))?);
        }

        // The last style of a name wins.
        let ids: Vec<Option<String>> = styles.iter().map(|style| style.attribute("w:styleId").map(String::from)).collect();
        let name_of = |style: &Xml| style.child("w:name").and_then(|name| name.attribute("w:val")).unwrap_or("").to_lowercase();
        let is_contents = |i: usize| i < defaults_count && i >= contents && i < contents + 9;
        let last = |i: usize| ids[i].is_none() || ids.iter().rposition(|id| *id == ids[i]) == Some(i);
        let others: Vec<String> = styles.iter().enumerate().filter(|(i, style)| last(*i) && !is_contents(*i) && style.attribute("w:type") == Some("paragraph")).map(|(_, style)| name_of(style)).collect();
        let mut xml = Xml::new("w:styles").holding(defaults);
        for (i, mut style) in styles.into_iter().enumerate() {
            if !last(i) || (is_contents(i) && others.contains(&name_of(&style))) {
                continue;
            }
            if matches!(ids[i].as_deref(), Some("Normal" | "DefaultParagraphFont")) {
                style.attributes.push(("w:default", String::from("1")));
            }
            xml.push(style);
        }
        Ok(xml)
    }

    fn numbering_xml(&mut self) -> Made<Vec<Xml>> {
        let abstracts = std::mem::take(&mut self.numbering.abstracts);
        let mut written = Vec::new();
        for definition in &abstracts {
            let mut xml = Xml::new("w:abstractNum").with("w:abstractNumId", definition.id).with("w15:restartNumberingAfterBreak", 0).holding(Xml::val("w:multiLevelType", "hybridMultilevel"));
            for level in definition.levels.items() {
                xml.push(self.level(level)?);
            }
            written.push(xml);
        }
        for (reference, _, number, definition) in &self.numbering.lists {
            let mut xml = Xml::new("w:num").with("w:numId", number).holding(Xml::val("w:abstractNumId", definition));
            let levels = abstracts.iter().find(|a| a.reference == *reference).map_or(&[][..], |a| a.levels.items());
            // The bullets start again at their first level only.
            for level in if reference == BULLETS { &levels[..1] } else { levels } {
                xml.push(Xml::new("w:lvlOverride").maybe("w:ilvl", level.get("level").shown()).holding(Xml::val("w:startOverride", whole(level.get("start").number().unwrap_or(1.0))?)));
            }
            written.push(xml);
        }
        Ok(written)
    }

    fn level(&mut self, options: &RustTsWord) -> Made<Xml> {
        let level = options.get("level").number().unwrap_or(0.0);
        if level > 8.0 {
            return failed(String::from("Level cannot be greater than 8, the last of Word's nine levels. Read more here: https://answers.microsoft.com/en-us/msoffice/forum/all/does-word-support-more-than-9-list-levels/d130fdcd-1781-446d-8c84-c6c79124e4d7"));
        }
        let style = options.get("style");
        let mut xml = Xml::new("w:lvl").with("w:ilvl", whole(level)?).with("w:tentative", 1).holding(Xml::val("w:start", whole(options.get("start").number().unwrap_or(1.0))?));
        if let Some(format) = options.get("format").when() {
            xml.push(Xml::new("w:numFmt").maybe("w:val", format.shown()));
        }
        if let Some(style) = style.get("style").when() {
            xml.push(Xml::new("w:pStyle").maybe("w:val", style.shown()));
        }
        if options.get("isLegalNumberingStyle").truthy() {
            xml.push(Xml::new("w:isLgl"));
        }
        if let Some(suffix) = options.get("suffix").when() {
            xml.push(Xml::new("w:suff").maybe("w:val", suffix.shown()));
        }
        if let Some(text) = options.get("text").when() {
            xml.push(Xml::new("w:lvlText").maybe("w:val", text.shown()));
        }
        xml.push(Xml::val("w:lvlJc", match options.get("alignment").text() {
            Some("center") => "center",
            Some("end" | "right") => "right",
            _ => "left",
        }));
        xml.push_filled(self.paragraph_properties(style.get("paragraph"), None)?);
        xml.push_filled(run_properties(&style.get("run").clone().or(Vec::new()).spread(RustTsWord::Object(vec![field("highlight", RustTsWord::Null), field("math", RustTsWord::Null)])))?);
        Ok(xml)
    }

    // ---------- the parts ----------

    /// Starts a part: its links, its images and its lists.
    fn start(&mut self, in_document: bool, width: f64) {
        self.in_document = in_document;
        self.section_width = width;
        self.width = width;
        self.used.clear();
        self.restarted.clear();
        self.linked.clear();
    }

    /// The relations of the part, with its images after the others.
    fn finish(&mut self, blocks: &mut [Xml], first_image: usize) -> Relations {
        let images: Vec<usize> = self.used.iter().copied().collect();
        for block in blocks {
            self.number(block, &images, first_image);
        }
        let mut relations = std::mem::take(&mut self.relations);
        for (i, image) in images.iter().enumerate() {
            relations.push((format!("rId{}", first_image + i), format!("{OFFICE}/image"), format!("media/{}", self.media[*image].name), false));
        }
        relations
    }

    /// The numbers of the bookmarks and of the drawings, and the images of the part.
    fn number(&mut self, xml: &mut Xml, images: &[usize], first_image: usize) {
        match xml.name {
            "w:bookmarkStart" | "w:bookmarkEnd" => {
                let starts = xml.name == "w:bookmarkStart";
                if let Some((_, id)) = xml.attributes.iter_mut().find(|(name, _)| *name == "w:id") {
                    let open = self.open_bookmarks.entry(id.clone()).or_default();
                    *id = match if starts { None } else { open.pop() } {
                        Some(number) => number.to_string(),
                        None => {
                            self.bookmarks += 1;
                            if starts {
                                open.push(self.bookmarks);
                            }
                            self.bookmarks.to_string()
                        }
                    };
                }
            }
            "wp:docPr" => {
                self.drawings += 1;
                xml.attributes[0].1 = self.drawings.to_string();
            }
            "a:blip" => {
                let number = xml.attributes[0].1.trim_matches(|c| c == '{' || c == '}').parse().unwrap_or(0);
                let place = images.iter().position(|image| *image == number).unwrap_or(0);
                xml.attributes[0].1 = format!("rId{}", first_image + place);
            }
            _ => {}
        }
        for node in &mut xml.nodes {
            if let Node::Element(child) = node {
                self.number(child, images, first_image);
            }
        }
    }
}

impl RustTsWord {
    /// The object, or the fields when there is none.
    fn or(self, fields: Vec<(String, RustTsWord)>) -> Self {
        if matches!(self, Self::Object(_)) { self } else { Self::Object(fields) }
    }
}

fn frame_properties(options: &RustTsWord) -> Made<Xml> {
    let mut xml = Xml::new("w:framePr").maybe("w:anchorLock", options.get("anchorLock").shown()).maybe("w:dropCap", options.get("dropCap").shown());
    let (position, anchor, space, alignment) = (options.get("position"), options.get("anchor"), options.get("space"), options.get("alignment"));
    for (name, value) in [("w:w", options.get("width")), ("w:h", options.get("height")), ("w:x", position.get("x")), ("w:y", position.get("y"))] {
        xml = xml.maybe(name, whole_or_text(value)?);
    }
    xml = xml.maybe("w:hAnchor", anchor.get("horizontal").shown()).maybe("w:vAnchor", anchor.get("vertical").shown());
    xml = xml.maybe("w:hSpace", whole_or_text(space.get("horizontal"))?).maybe("w:vSpace", whole_or_text(space.get("vertical"))?);
    xml = xml.maybe("w:hRule", options.get("rule").shown()).maybe("w:xAlign", alignment.get("x").shown()).maybe("w:yAlign", alignment.get("y").shown());
    Ok(xml.maybe("w:lines", whole_or_text(options.get("lines"))?).maybe("w:wrap", options.get("wrap").shown()))
}

// ---------- the floating images ----------

fn anchor(floating: &RustTsWord, height: f64) -> Made<Xml> {
    let margins = floating.get("margins");
    let mut xml = Xml::new("wp:anchor");
    for (name, side) in [("distT", "top"), ("distB", "bottom"), ("distL", "left"), ("distR", "right")] {
        xml = xml.with(name, whole_or_text(margins.get(side))?.unwrap_or_else(|| String::from("0")));
    }
    let on = |option: &str, default: bool| if floating.get(option).given().map_or(default, RustTsWord::truthy) { "1" } else { "0" };
    let order = match floating.get("zIndex").number() {
        Some(index) if index.floor() >= 0.0 => (index.floor() + 2.0).min(4_294_967_295.0),
        Some(index) => index.floor(),
        None => height,
    };
    xml = xml.with("simplePos", 0).with("allowOverlap", on("allowOverlap", true)).with("behindDoc", on("behindDocument", false)).with("locked", on("lockAnchor", false))
        .with("layoutInCell", on("layoutInCell", true)).with("relativeHeight", order);
    xml.push(Xml::new("wp:simplePos").with("x", 0).with("y", 0));
    for (name, option) in [("wp:positionH", "horizontalPosition"), ("wp:positionV", "verticalPosition")] {
        let position = floating.get(option);
        let place = match (position.get("align").when(), position.get("offset").given()) {
            (Some(align), _) => Xml::new("wp:align").text(align.shown().unwrap_or_default()),
            (None, Some(offset)) => Xml::new("wp:posOffset").text(whole_or_text(offset)?.unwrap_or_default()),
            _ => return failed(String::from("There is no configuration provided for floating position (Align or offset)")),
        };
        xml.push(Xml::new(name).with("relativeFrom", position.get("relative").shown().unwrap_or_else(|| String::from("page"))).holding(place));
    }
    Ok(xml)
}

/// How the text goes around a floating image.
fn wrapping(floating: &RustTsWord) -> Made<Xml> {
    let (wrap, margins) = (floating.get("wrap"), floating.get("margins"));
    let sides: &[(&'static str, &str)] = &[("distT", "top"), ("distB", "bottom"), ("distL", "left"), ("distR", "right")];
    let (mut xml, sides) = match wrap.get("type").number().map(|kind| kind as i64) {
        Some(1) => (Xml::new("wp:wrapSquare").with("wrapText", wrap.get("side").when().and_then(RustTsWord::shown).unwrap_or_else(|| String::from("bothSides"))), sides),
        Some(3) => (Xml::new("wp:wrapTopAndBottom"), &sides[..2]),
        _ => return Ok(Xml::new("wp:wrapNone")),
    };
    for (name, side) in sides {
        let margin = whole_or_text(margins.get(side))?;
        xml = xml.maybe(name, margin.or_else(|| if margins.given().is_none() { Some(String::from("0")) } else { None }));
    }
    Ok(xml)
}

// ---------- the parts of a table ----------

#[derive(Clone, Copy)]
struct Cell<'w> {
    options: &'w RustTsWord,
    /// The cell continues the one above: the rows that are left.
    left: Option<f64>,
}

impl Cell<'_> {
    fn span(&self) -> usize {
        self.options.get("columnSpan").when().and_then(RustTsWord::number).map_or(1, |n| n as usize)
    }

    fn row_span(&self) -> f64 {
        self.left.unwrap_or_else(|| self.options.get("rowSpan").number().unwrap_or(1.0))
    }
}

/// Where a new cell goes in the row, to start at this column.
fn place_of_column(cells: &[Cell], column: usize) -> usize {
    let mut reached = 0;
    for (i, cell) in cells.iter().enumerate() {
        reached += cell.span();
        if reached > column {
            return i;
        }
    }
    cells.len()
}

fn table_width(name: &'static str, kind: &str, size: &RustTsWord) -> Made<Xml> {
    let number = match size {
        RustTsWord::Number(n) => Some(*n),
        RustTsWord::Text(text) => split_number(text).filter(|(_, rest)| rest.is_empty()).map(|(n, _)| n),
        _ => None,
    };
    let size = match number {
        Some(n) if kind == "pct" => Some(whole(round(n * 50.0))?),
        _ => width_text(size)?,
    };
    Ok(Xml::new(name).with("w:type", kind).maybe("w:w", size))
}

fn margins(name: &'static str, options: &RustTsWord) -> Made<Xml> {
    let kind = options.get("marginUnitType").text().unwrap_or("dxa");
    let mut xml = Xml::new(name);
    for (side, option) in [("w:top", "top"), ("w:left", "left"), ("w:bottom", "bottom"), ("w:right", "right")] {
        if let Some(size) = options.get(option).given() {
            xml.push(table_width(side, kind, size)?);
        }
    }
    Ok(xml)
}

fn cell_spacing(options: &RustTsWord) -> Made<Xml> {
    Ok(Xml::new("w:tblCellSpacing").with("w:type", options.get("type").text().unwrap_or("dxa")).maybe("w:w", width_text(options.get("value"))?))
}

/// "<w:x/>" or "<w:x w:val="off"/>"
fn on_or_off(name: &'static str, value: &RustTsWord) -> Option<Xml> {
    value.given().map(|value| if value.truthy() { Xml::new(name) } else { Xml::val(name, "off") })
}

fn table_properties(options: &RustTsWord, width: &RustTsWord) -> Made<Xml> {
    let mut xml = Xml::new("w:tblPr");
    let style = options.get("style").when();
    if let Some(style) = style {
        xml.push(Xml::new("w:tblStyle").maybe("w:val", style.shown()));
    }
    let float = options.get("float");
    let inline = float.get("relativeVerticalPosition").text() == Some("inline");
    if float.truthy() && !inline {
        let mut place = Xml::new("w:tblpPr");
        for (name, option) in [("w:leftFromText", "leftFromText"), ("w:rightFromText", "rightFromText"), ("w:topFromText", "topFromText"), ("w:bottomFromText", "bottomFromText")] {
            place = place.maybe(name, sized(float.get(option), false)?);
        }
        for (name, option) in [("w:tblpX", "absoluteHorizontalPosition"), ("w:tblpY", "absoluteVerticalPosition")] {
            place = place.maybe(name, sized(float.get(option), true)?);
        }
        for (name, option) in [("w:horzAnchor", "horizontalAnchor"), ("w:tblpXSpec", "relativeHorizontalPosition"), ("w:tblpYSpec", "relativeVerticalPosition"), ("w:vertAnchor", "verticalAnchor")] {
            place = place.maybe(name, float.get(option).shown());
        }
        xml.push(place);
        if let Some(overlap) = float.get("overlap").when() {
            xml.push(Xml::new("w:tblOverlap").maybe("w:val", overlap.shown()));
        }
    }
    xml.extend(on_or_off("w:bidiVisual", options.get("visuallyRightToLeft")));
    xml.push(table_width("w:tblW", width.get("type").text().unwrap_or("auto"), width.get("size"))?);
    let side = float.get("relativeHorizontalPosition").text().filter(|side| inline && matches!(*side, "left" | "center" | "right"));
    if let Some(alignment) = options.get("alignment").when().and_then(RustTsWord::text).or(side) {
        xml.push(Xml::val("w:jc", alignment));
    }
    if let Some(spacing) = options.get("cellSpacing").when() {
        xml.push(cell_spacing(spacing)?);
    }
    if let Some(indent) = options.get("indent").when() {
        xml.push(table_width("w:tblInd", indent.get("type").text().unwrap_or("auto"), indent.get("size"))?);
    }
    // Without a style, the sides that are not given have a thin line.
    if style.is_none() || options.get("borders").truthy() {
        let line = RustTsWord::Object(vec![field("style", "single"), field("size", 4), field("color", "auto")]);
        let mut sides = Xml::new("w:tblBorders");
        for (name, side) in [("w:top", "top"), ("w:left", "left"), ("w:bottom", "bottom"), ("w:right", "right"), ("w:insideH", "insideHorizontal"), ("w:insideV", "insideVertical")] {
            match options.get("borders").get(side).given() {
                Some(options) => sides.push(border(name, options)?),
                None if style.is_none() => sides.push(border(name, &line)?),
                None => {}
            }
        }
        xml.push_filled(sides);
    }
    if let Some(layout) = options.get("layout").when() {
        xml.push(Xml::new("w:tblLayout").maybe("w:type", layout.shown()));
    }
    if let Some(options) = options.get("margins").when() {
        xml.push_filled(margins("w:tblCellMar", options)?);
    }
    if let Some(look) = options.get("tableLook").when() {
        let mut shown = Xml::new("w:tblLook");
        for (name, option) in [("w:firstRow", "firstRow"), ("w:lastRow", "lastRow"), ("w:firstColumn", "firstColumn"), ("w:lastColumn", "lastColumn"), ("w:noHBand", "noHBand"), ("w:noVBand", "noVBand")] {
            shown = shown.maybe(name, look.get(option).shown());
        }
        xml.push(shown);
    }
    Ok(xml)
}

fn row_properties(options: &RustTsWord) -> Made<Xml> {
    let mut xml = Xml::new("w:trPr");
    xml.extend(on_or_off("w:cantSplit", options.get("cantSplit")));
    xml.extend(on_or_off("w:tblHeader", options.get("tableHeader")));
    if let Some(height) = options.get("height").when() {
        xml.push(Xml::new("w:trHeight").maybe("w:val", sized(height.get("value"), false)?).maybe("w:hRule", height.get("rule").shown()));
    }
    if let Some(spacing) = options.get("cellSpacing").when() {
        xml.push(cell_spacing(spacing)?);
    }
    Ok(xml)
}

/// The paragraphs of the cell stay with the next row.
fn keep_next(cell: &mut Xml, keep: &RustTsWord) {
    for node in &mut cell.nodes {
        let Node::Element(paragraph) = node else { continue };
        if paragraph.name != "w:p" {
            continue;
        }
        let Some(mark) = on_off("w:keepNext", keep) else { continue };
        match paragraph.nodes.first_mut() {
            Some(Node::Element(properties)) if properties.name == "w:pPr" => {
                if properties.child("w:keepNext").is_none() {
                    let place = usize::from(properties.child("w:pStyle").is_some());
                    properties.nodes.insert(place, Node::Element(mark));
                }
            }
            _ => paragraph.nodes.insert(0, Node::Element(Xml::new("w:pPr").holding(mark))),
        }
    }
}

/// The width in twips, when the options give one.
fn preferred_width(width: &RustTsWord, reference: f64) -> Made<Option<f64>> {
    let size = width.get("size");
    let value = match (width.get("type").text(), size) {
        (Some("pct"), RustTsWord::Number(n)) => n / 100.0 * reference,
        (Some("pct" | "dxa"), RustTsWord::Text(text)) if text.ends_with('%') => text[..text.len() - 1].trim().parse::<f64>().unwrap_or(f64::NAN) / 100.0 * reference,
        (Some("pct" | "dxa"), size) => twips(size)?,
        _ => return Ok(None),
    };
    Ok(if value > 0.0 { Some(value) } else { None })
}

struct Span {
    start: usize,
    span: usize,
    width: f64,
}

/// The widths of the columns, from those of the cells: the cells on one column first, then the others, and
/// what is left for the columns without a width.
fn column_widths(rows: &[Vec<Cell>], width: &RustTsWord, available: f64) -> Made<Vec<f64>> {
    let count = rows.iter().map(|row| row.iter().map(Cell::span).sum()).max().unwrap_or(0);
    if count == 0 {
        return Ok(Vec::new());
    }
    let table = preferred_width(width, available)?.unwrap_or(available);
    let mut widths: Vec<Option<f64>> = vec![None; count];
    let mut spans = Vec::new();
    for row in rows {
        let mut column = 0;
        for cell in row {
            if let Some(width) = preferred_width(cell.options.get("width"), table)? {
                if cell.span() == 1 {
                    widths[column].get_or_insert(width);
                } else {
                    spans.push(Span { start: column, span: cell.span(), width });
                }
            }
            column += cell.span();
        }
    }
    if !spans.is_empty() {
        let groups = grouped(&widths, &spans, count, table);
        spans.extend(groups);
    }
    spans.sort_by(|a, b| a.span.cmp(&b.span).then(a.width.total_cmp(&b.width)));
    for Span { start, span, width } in spans {
        let columns = start..(start + span).min(count);
        let missing: Vec<usize> = columns.clone().filter(|i| widths[*i].is_none()).collect();
        let left = width - columns.map(|i| widths[i].unwrap_or(0.0)).sum::<f64>();
        if left > 0.0 {
            for i in &missing {
                widths[*i] = Some(left / missing.len() as f64);
            }
        }
    }
    let missing = widths.iter().filter(|width| width.is_none()).count();
    let left = table - widths.iter().flatten().sum::<f64>();
    let share = if left > 0.0 { left / missing as f64 } else { table / count as f64 };
    Ok(widths.into_iter().map(|width| round(width.unwrap_or(share))).collect())
}

/// The groups of columns between two edges that are known.
fn grouped(widths: &[Option<f64>], spans: &[Span], count: usize, table: f64) -> Vec<Span> {
    let singles = widths.iter().enumerate().filter_map(|(start, width)| width.map(|width| (start, 1, width)));
    let cells: Vec<(usize, usize, f64)> = singles.chain(spans.iter().map(|s| (s.start, s.span, s.width))).collect();
    let mut edges = std::collections::BTreeMap::new();
    for (column, place) in [(0, 0.0), (count, table)] {
        edges.entry(column).or_insert(place);
        let mut size = 0;
        while size != edges.len() {
            size = edges.len();
            for (start, span, width) in &cells {
                match (edges.get(start).copied(), edges.get(&(start + span)).copied()) {
                    (Some(left), None) => edges.insert(start + span, left + width),
                    (None, Some(right)) => edges.insert(*start, right - width),
                    _ => None,
                };
            }
        }
    }
    let places: Vec<(usize, f64)> = edges.into_iter().collect();
    places.windows(2).map(|pair| Span { start: pair[0].0, span: pair[1].0 - pair[0].0, width: pair[1].1 - pair[0].1 }).collect()
}

// ---------- reading the headings ----------

/// The paragraphs and the tables of contents, in the order of the document.
fn each_block(blocks: &mut [Xml], visit: &mut dyn FnMut(&mut Xml)) {
    for block in blocks {
        each_inside(block, visit);
    }
}

fn each_inside(block: &mut Xml, visit: &mut dyn FnMut(&mut Xml)) {
    if block.name == "w:p" || block.contents > 0 {
        return visit(block);
    }
    if matches!(block.name, "w:tbl" | "w:tr" | "w:tc") {
        for node in &mut block.nodes {
            if let Node::Element(child) = node {
                each_inside(child, visit);
            }
        }
    }
}

/// The bookmarks of the element: the number, and the name where it starts.
fn bookmark_marks(xml: &Xml, marks: &mut Vec<(String, Option<String>)>) {
    let id = || xml.attribute("w:id").unwrap_or("").to_string();
    match xml.name {
        "w:bookmarkStart" => marks.push((id(), Some(xml.attribute("w:name").unwrap_or("").to_string()))),
        "w:bookmarkEnd" => marks.push((id(), None)),
        _ => xml.children().for_each(|child| bookmark_marks(child, marks)),
    }
}

/// The text of a paragraph, without the instructions of its fields.
fn paragraph_text(paragraph: &Xml) -> String {
    fn read(xml: &Xml, fields: &mut Vec<bool>, out: &mut String) {
        match xml.name {
            "w:r" | "w:hyperlink" => xml.children().for_each(|child| read(child, fields, out)),
            "w:fldChar" => match xml.attribute("w:fldCharType") {
                Some("begin") => fields.push(false),
                Some("separate") => {
                    if let Some(shown) = fields.last_mut() {
                        *shown = true;
                    }
                }
                _ => {
                    fields.pop();
                }
            },
            _ if fields.contains(&false) => {}
            "w:t" => xml.nodes.iter().for_each(|node| if let Node::Text(text) = node { out.push_str(text) }),
            "w:tab" => out.push('\t'),
            "w:br" if xml.attribute("w:type").is_none() => out.push('\n'),
            "w:cr" => out.push('\n'),
            "w:noBreakHyphen" => out.push('-'),
            _ => {}
        }
    }
    let mut text = String::new();
    let mut fields = Vec::new();
    paragraph.children().for_each(|child| read(child, &mut fields, &mut text));
    text
}

fn level_range(range: &RustTsWord) -> Option<(i64, i64)> {
    let (from, to) = range.text()?.split_once('-')?;
    Some((from.trim().parse().ok()?, to.trim().parse().ok()?))
}

/// The styles of the paragraphs: the name, the base and the outline level, by id.
struct ParagraphStyles(Vec<(String, String, Option<String>, Option<i64>)>);

impl ParagraphStyles {
    fn of(styles: &Xml) -> Self {
        let value = |xml: &Xml, name: &str| xml.child(name).and_then(|child| child.attribute("w:val")).map(String::from);
        ParagraphStyles(styles.children().filter(|style| style.name == "w:style" && style.attribute("w:type") == Some("paragraph")).map(|style| {
            let outline = style.child("w:pPr").and_then(|properties| value(properties, "w:outlineLvl")).and_then(|level| level.parse().ok());
            (style.attribute("w:styleId").unwrap_or("").to_string(), value(style, "w:name").unwrap_or_default(), value(style, "w:basedOn"), outline)
        }).collect())
    }

    fn get(&self, id: &str) -> Option<&(String, String, Option<String>, Option<i64>)> {
        self.0.iter().find(|style| style.0 == id)
    }

    /// "heading 2" → 2
    fn heading(&self, id: &str) -> Option<i64> {
        let name = self.get(id).map_or(id, |style| style.1.as_str()).to_lowercase();
        let digit = name.strip_prefix("heading")?;
        match digit.strip_prefix(' ').unwrap_or(digit).as_bytes() {
            [level @ b'1'..=b'9'] => Some(i64::from(level - b'0')),
            _ => None,
        }
    }

    fn outline(&self, id: &str, depth: usize) -> Option<i64> {
        let style = self.get(id);
        if let Some(level) = style.and_then(|style| style.3) {
            return Some(level);
        }
        if let Some(heading) = self.heading(id) {
            return Some(heading - 1);
        }
        let base = style?.2.as_ref()?;
        if depth > self.0.len() { None } else { self.outline(base, depth + 1) }
    }

    /// The level of the paragraph in a table of contents.
    fn level_in(&self, options: &RustTsWord, paragraph: &Xml, text: &str, bookmarks: &[String]) -> Option<i64> {
        if text.trim().is_empty() || options.get("entriesFromBookmark").when().and_then(RustTsWord::text).map_or(false, |name| !bookmarks.iter().any(|b| b == name)) {
            return None;
        }
        let properties = paragraph.child("w:pPr");
        let value = |name: &str| properties.and_then(|p| p.child(name)).and_then(|child| child.attribute("w:val"));
        let style = value("w:pStyle");
        let names: Vec<String> = style.into_iter().chain(style.and_then(|id| self.get(id)).map(|style| style.1.as_str())).map(str::to_lowercase).collect();
        let listed = options.get("stylesWithLevels").items();
        if let Some(found) = listed.iter().find(|s| s.get("styleName").text().map_or(false, |name| names.contains(&name.to_lowercase()))) {
            return found.get("level").number().map(|level| level as i64);
        }
        let outlined = options.get("useAppliedParagraphOutlineLevel").truthy();
        let range = match options.get("headingStyleRange").when() {
            Some(range) => level_range(range),
            None if !listed.is_empty() || outlined => None,
            None => Some((1, 9)),
        };
        let within = |level: i64, (from, to): (i64, i64)| level >= from && level <= to;
        if let (Some(range), Some(heading)) = (range, style.and_then(|id| self.heading(id))) {
            if within(heading, range) {
                return Some(heading);
            }
        }
        if !outlined {
            return None;
        }
        let level = value("w:outlineLvl").and_then(|level| level.parse().ok()).or_else(|| style.and_then(|id| self.outline(id, 0)))? + 1;
        if within(level, range.unwrap_or((1, 9))) { Some(level) } else { None }
    }

    fn entry_style(&self, level: i64) -> String {
        let name = format!("toc {level}");
        self.0.iter().find(|style| style.1.to_lowercase() == name).map_or_else(|| format!("TOC{level}"), |style| style.0.clone())
    }
}

/// The start of the field: its instruction tells Word what to list.
fn contents_field(options: &RustTsWord) -> Xml {
    let mut instruction = String::from("TOC");
    let mut add = |letter: char, value: Option<String>| {
        let _ = match value {
            Some(value) => write!(instruction, " \\{letter} \"{value}\""),
            None => write!(instruction, " \\{letter}"),
        };
    };
    let text = |name: &str| options.get(name).when().and_then(RustTsWord::shown);
    if let Some(name) = text("entriesFromBookmark") {
        add('b', Some(name));
    }
    if options.get("hyperlink").truthy() {
        add('h', None);
    }
    for (letter, name) in [('n', "pageNumbersEntryLevelsRange"), ('o', "headingStyleRange"), ('p', "entryAndPageNumberSeparator")] {
        if let Some(value) = text(name) {
            add(letter, Some(value));
        }
    }
    let styles: Vec<String> = options.get("stylesWithLevels").items().iter().map(|s| format!("{},{}", s.get("styleName").shown().unwrap_or_default(), s.get("level").shown().unwrap_or_default())).collect();
    if !styles.is_empty() {
        add('t', Some(styles.join(",")));
    }
    for (letter, name) in [('u', "useAppliedParagraphOutlineLevel"), ('w', "preserveTabInEntries"), ('x', "preserveNewLineInEntries"), ('z', "hideTabAndPageNumbersInWebView")] {
        if options.get(name).truthy() {
            add(letter, None);
        }
    }
    let dirty = options.get("beginDirty").shown().unwrap_or_else(|| String::from("true"));
    Xml::new("w:r").holding(field_char("begin").with("w:dirty", dirty)).holding(space_preserved("w:instrText", instruction)).holding(field_char("separate"))
}

// ---------- the styles of docx ----------

/// The option of styles.default, the kind of style and its options.
fn default_styles(size: &RustTsWord) -> Made<Vec<(&'static str, &'static str, RustTsWord)>> {
    let object = |fields: Vec<(String, RustTsWord)>| RustTsWord::Object(fields);
    let named = |id: &str, name: &str, fields: Vec<(String, RustTsWord)>| object([vec![field("id", id), field("name", name)], fields].concat());
    let normal = || field("basedOn", "Normal");
    let heading = |id: &str, name: &str, run: Vec<(String, RustTsWord)>| named(id, name, vec![normal(), field("next", "Normal"), field("quickFormat", true), field("run", object(run))]);
    let hidden = || vec![field("semiHidden", true), field("unhideWhenUsed", true)];
    let note = |id: &str, name: &str| named(id, name, [vec![
        field("link", format!("{id}Char")), normal(), field("uiPriority", 99),
        field("paragraph", object(vec![field("spacing", object(vec![field("after", 0), field("line", 240), field("lineRule", "auto")]))])), field("run", object(vec![field("size", 20)])),
    ], hidden()].concat());
    let character = |id: &str, name: &str, fields: Vec<(String, RustTsWord)>| named(id, name, [vec![field("uiPriority", 99), field("unhideWhenUsed", true), field("basedOn", "DefaultParagraphFont")], fields].concat());
    let small = || field("run", object(vec![field("size", 20)]));
    let above = || field("run", object(vec![field("superScript", true)]));
    let (blue, dark) = (|| field("color", "2E74B5"), || field("color", "1F4D78"));

    let mut styles = vec![
        ("normal", "paragraph", named("Normal", "Normal", vec![field("quickFormat", true)])),
        ("defaultParagraphFont", "character", named("DefaultParagraphFont", "Default Paragraph Font", [vec![field("uiPriority", 1)], hidden()].concat())),
        ("normalTable", "table", named("TableNormal", "Normal Table", [vec![field("uiPriority", 99)], hidden()].concat())),
        ("title", "paragraph", heading("Title", "Title", vec![field("size", 56)])),
        ("heading1", "paragraph", heading("Heading1", "heading 1", vec![blue(), field("size", 32)])),
        ("heading2", "paragraph", heading("Heading2", "heading 2", vec![blue(), field("size", 26)])),
        ("heading3", "paragraph", heading("Heading3", "heading 3", vec![dark(), field("size", 24)])),
        ("heading4", "paragraph", heading("Heading4", "heading 4", vec![blue(), field("italics", true)])),
        ("heading5", "paragraph", heading("Heading5", "heading 5", vec![blue()])),
        ("heading6", "paragraph", heading("Heading6", "heading 6", vec![dark()])),
        ("strong", "paragraph", heading("Strong", "Strong", vec![field("bold", true)])),
        ("listParagraph", "paragraph", named("ListParagraph", "List Paragraph", vec![normal(), field("quickFormat", true)])),
        ("caption", "paragraph", named("Caption", "caption", [vec![
            normal(), field("next", "Normal"), field("uiPriority", 35), field("quickFormat", true), field("paragraph", object(vec![field("spacing", object(vec![field("after", 200)]))])),
            field("run", object(vec![field("italics", true), field("color", object(vec![field("theme", "dark2")])), field("size", 18)])),
        ], hidden()].concat())),
        ("bibliography", "paragraph", named("Bibliography", "Bibliography", vec![normal(), field("next", "Normal"), field("uiPriority", 37), field("unhideWhenUsed", true)])),
    ];
    // Each level of a table of contents is two letters further.
    let indent = match size {
        RustTsWord::Number(n) => round(n * 10.0),
        RustTsWord::Text(_) => round(twips(size)?),
        _ => 200.0,
    };
    for level in 1..10 {
        let mut layout = vec![field("spacing", object(vec![field("after", 100)]))];
        if level > 1 {
            layout.push(field("indent", object(vec![field("left", f64::from(level - 1) * indent)])));
        }
        styles.push(("contents", "paragraph", named(&format!("TOC{level}"), &format!("toc {level}"), [vec![normal(), field("next", "Normal"), field("uiPriority", 39), field("paragraph", object(layout))], hidden()].concat())));
    }
    styles.extend([
        ("hyperlink", "character", character("Hyperlink", "Hyperlink", vec![field("run", object(vec![field("color", "0563C1"), field("underline", object(vec![field("type", "single")]))]))])),
        ("footnoteReference", "character", character("FootnoteReference", "footnote reference", vec![field("semiHidden", true), above()])),
        ("footnoteText", "paragraph", note("FootnoteText", "footnote text")),
        ("footnoteTextChar", "character", character("FootnoteTextChar", "Footnote Text Char", vec![field("link", "FootnoteText"), field("semiHidden", true), small()])),
        ("endnoteReference", "character", character("EndnoteReference", "endnote reference", vec![field("semiHidden", true), above()])),
        ("endnoteText", "paragraph", note("EndnoteText", "endnote text")),
        ("endnoteTextChar", "character", character("EndnoteTextChar", "Endnote Text Char", vec![field("link", "EndnoteText"), field("semiHidden", true), small()])),
        ("lineNumber", "character", character("LineNumber", "line number", vec![field("semiHidden", true)])),
    ]);
    Ok(styles)
}

fn default_bullets() -> RustTsWord {
    RustTsWord::List("●○■●○■●●●".chars().zip(0..).map(|(bullet, level): (char, i32)| {
        let indent = RustTsWord::Object(vec![field("left", 720 * (level + 1)), field("hanging", 360)]);
        let style = RustTsWord::Object(vec![field("paragraph", RustTsWord::Object(vec![field("indent", indent)]))]);
        RustTsWord::Object(vec![field("level", level), field("format", "bullet"), field("text", bullet.to_string()), field("alignment", "left"), field("style", style)])
    }).collect())
}

// ---------- the sections and the notes ----------

/// The width of the text of a section, in twips.
fn text_width(properties: &RustTsWord) -> Made<f64> {
    let (size, margin, column) = (properties.get("page").get("size"), properties.get("page").get("margin"), properties.get("column"));
    let or = |value: &RustTsWord, default: f64| if value.given().is_some() { twips(value) } else { Ok(default) };
    let wide = size.get("orientation").text() == Some("landscape");
    let page = if wide { or(size.get("height"), 16838.0)? } else { or(size.get("width"), 11906.0)? };
    let width = page - or(margin.get("left"), 1440.0)? - or(margin.get("right"), 1440.0)? - or(margin.get("gutter"), 0.0)?;
    let count = column.get("count").number().unwrap_or(1.0);
    Ok(if count <= 1.0 { width } else { (width - or(column.get("space"), 720.0)? * (count - 1.0)) / count })
}

fn section_properties(properties: &RustTsWord, references: Vec<Xml>) -> Made<Xml> {
    let mut xml = Xml::new("w:sectPr");
    xml.extend(references);
    let page = properties.get("page");
    let (size, margin) = (page.get("size"), page.get("margin"));
    if let Some(kind) = properties.get("type").when() {
        xml.push(Xml::new("w:type").maybe("w:val", kind.shown()));
    }
    let side = |options: &RustTsWord, name: &str, default: i32, signed: bool| -> Made<Option<String>> {
        if options.get(name).given().is_some() { sized(options.get(name), signed) } else { Ok(Some(default.to_string())) }
    };
    let (width, height) = (side(size, "width", 11906, false)?, side(size, "height", 16838, false)?);
    let orientation = size.get("orientation").shown().unwrap_or_else(|| String::from("portrait"));
    let (width, height) = if orientation == "landscape" { (height, width) } else { (width, height) };
    xml.push(Xml::new("w:pgSz").maybe("w:w", width).maybe("w:h", height).with("w:orient", orientation).maybe("w:code", size.get("code").shown()));
    let mut margins = Xml::new("w:pgMar");
    for (name, option, default, signed) in [
        ("w:top", "top", 1440, true), ("w:right", "right", 1440, false), ("w:bottom", "bottom", 1440, true), ("w:left", "left", 1440, false),
        ("w:header", "header", 708, false), ("w:footer", "footer", 708, false), ("w:gutter", "gutter", 0, false),
    ] {
        margins = margins.maybe(name, side(margin, option, default, signed)?);
    }
    xml.push(margins);
    if let Some(options) = page.get("borders").when() {
        let place = options.get("pageBorders");
        let mut written = borders("w:pgBorders", options, &[("w:top", "pageBorderTop"), ("w:left", "pageBorderLeft"), ("w:bottom", "pageBorderBottom"), ("w:right", "pageBorderRight")])?;
        for (name, option) in [("w:display", "display"), ("w:offsetFrom", "offsetFrom"), ("w:zOrder", "zOrder")] {
            written = written.maybe(name, place.get(option).shown());
        }
        xml.push(written);
    }
    if let Some(lines) = properties.get("lineNumbers").when() {
        xml.push(Xml::new("w:lnNumType").maybe("w:countBy", whole_or_text(lines.get("countBy"))?).maybe("w:start", whole_or_text(lines.get("start"))?)
            .maybe("w:restart", lines.get("restart").shown()).maybe("w:distance", sized(lines.get("distance"), false)?));
    }
    let numbers = page.get("pageNumbers");
    let separator = numbers.get("separator").shown().map(|text| if text == "endash" { String::from("enDash") } else { text });
    xml.push(Xml::new("w:pgNumType").maybe("w:start", whole_or_text(numbers.get("start"))?).maybe("w:fmt", numbers.get("formatType").shown())
        .maybe("w:chapSep", separator).maybe("w:chapStyle", whole_or_text(numbers.get("chapterHeadingLevel"))?));
    if let Some(column) = properties.get("column").when() {
        xml.push(Xml::new("w:cols").maybe("w:space", sized(column.get("space"), false)?).maybe("w:num", whole_or_text(column.get("count"))?)
            .maybe("w:sep", column.get("separate").shown()).maybe("w:equalWidth", column.get("equalWidth").shown()));
    }
    if let Some(align) = properties.get("verticalAlign").when() {
        xml.push(Xml::new("w:vAlign").maybe("w:val", align.shown()));
    }
    xml.extend(on_off("w:titlePg", properties.get("titlePage")));
    if let Some(direction) = page.get("textDirection").when() {
        xml.push(Xml::new("w:textDirection").maybe("w:val", direction.shown()));
    }
    xml.extend(on_off("w:bidi", properties.get("bidirectional")));
    let grid = properties.get("grid");
    let pitch = whole_or_text(grid.get("linePitch"))?.unwrap_or_else(|| String::from("360"));
    let spacing = grid.get("charSpace").when().map_or(Ok(None), whole_or_text)?;
    xml.push(Xml::new("w:docGrid").maybe("w:type", grid.get("type").shown()).with("w:linePitch", pitch).maybe("w:charSpace", spacing));
    Ok(xml)
}

fn note_mark(style: &str, mark: Xml) -> Xml {
    Xml::new("w:r").holding(Xml::new("w:rPr").holding(Xml::val("w:rStyle", style))).holding(mark)
}

/// The notes that the options of the document give, in the order of their numbers.
fn given_notes(notes: &RustTsWord) -> Vec<(i64, &RustTsWord)> {
    let RustTsWord::Object(fields) = notes else { return Vec::new() };
    let mut list: Vec<(i64, &RustTsWord)> = fields.iter().filter_map(|(id, note)| Some((id.parse().ok()?, note.get("children")))).collect();
    list.sort_by_key(|(id, _)| *id);
    list
}

impl Writer {
    fn notes(&mut self, given: &[(i64, &RustTsWord)], foot: bool) -> Made<Vec<Xml>> {
        let (name, style, mark): (&'static str, _, &'static str) = if foot { ("w:footnote", "FootnoteReference", "w:footnoteRef") } else { ("w:endnote", "EndnoteReference", "w:endnoteRef") };
        let mark = note_mark(style, Xml::new(mark));
        let free = |mut id: i64| {
            while given.iter().any(|(taken, _)| *taken == id) {
                id -= 1;
            }
            id
        };
        let separator = free(-1);
        let continuation = if given.iter().any(|(taken, _)| *taken == 0) { free(separator - 1) } else { 0 };
        let mut written = Vec::new();
        for (kind, line, id) in [("separator", "w:separator", separator), ("continuationSeparator", "w:continuationSeparator", continuation)] {
            let spacing = Xml::new("w:spacing").with("w:after", 0).with("w:line", 240).with("w:lineRule", "auto");
            written.push(Xml::new(name).with("w:type", kind).with("w:id", id)
                .holding(Xml::new("w:p").holding(Xml::new("w:pPr").holding(spacing)).holding(mark.clone()).holding(Xml::new("w:r").holding(Xml::new(line)))));
        }
        let own: Vec<(i64, RustTsWord)> = (if foot { &self.footnotes } else { &self.endnotes }).own.iter().map(|(_, id, children)| (*id, children.clone())).collect();
        for (id, children) in given.iter().map(|(id, children)| (*id, *children)).chain(own.iter().map(|(id, children)| (*id, children))) {
            let mut note = Xml::new(name).with("w:id", id);
            let mut blocks = self.blocks(children)?;
            match blocks.first_mut() {
                Some(first) if first.name == "w:p" => {
                    let place = usize::from(first.children().next().map_or(false, |child| child.name == "w:pPr"));
                    first.nodes.insert(place, Node::Element(mark.clone()));
                }
                Some(_) => note.push(Xml::new("w:p").holding(mark.clone())),
                None => {}
            }
            note.extend(blocks);
            written.push(note);
        }
        Ok(written)
    }
}

// ---------- the package ----------

const HEAD: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>";
const HEAD_OPEN: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>";

/// The XML of a part: its first tag, as it is written, and what it holds.
fn part(head: &str, root: &str, children: &[Xml]) -> String {
    if children.is_empty() {
        return format!("{head}{}/>", root.trim_end_matches('>'));
    }
    let mut text = format!("{head}{root}");
    children.iter().for_each(|child| child.write(&mut text));
    let name = root[1..].split(' ').next().unwrap_or("");
    let _ = write!(text, "</{name}>");
    text
}

fn relations_part(relations: &Relations) -> String {
    let links: Vec<Xml> = relations.iter().map(|(id, kind, target, external)| {
        let link = Xml::new("Relationship").with("Id", id).with("Type", kind).with("Target", target);
        if *external { link.with("TargetMode", "External") } else { link }
    }).collect();
    part(HEAD_OPEN, "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">", &links)
}

/// The date and the time, as toISOString() writes them.
fn now() -> String {
    let millis = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64);
    let (days, time) = (millis.div_euclid(86_400_000), millis.rem_euclid(86_400_000));
    let shifted = days + 719_468;
    let era = shifted.div_euclid(146_097);
    let day = shifted.rem_euclid(146_097);
    let year = (day - day / 1_460 + day / 36_524 - day / 146_096) / 365;
    let of_year = day - (365 * year + year / 4 - year / 100);
    let month = (5 * of_year + 2) / 153;
    let (date, month) = (of_year - (153 * month + 2) / 5 + 1, if month < 10 { month + 3 } else { month - 9 });
    let year = year + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{date:02}T{:02}:{:02}:{:02}.{:03}Z", time / 3_600_000, time / 60_000 % 60, time / 1_000 % 60, time % 1_000)
}

fn core_properties(document: &RustTsWord) -> String {
    let mut children = Vec::new();
    let or = |name: &str, default: &str| document.get(name).shown().unwrap_or_else(|| default.to_string());
    for (name, text) in [
        ("dc:title", or("title", "")), ("dc:subject", or("subject", "")), ("dc:creator", or("creator", "Un-named")), ("cp:keywords", or("keywords", "")),
        ("dc:description", or("description", "")), ("cp:lastModifiedBy", or("lastModifiedBy", "Un-named")), ("cp:revision", or("revision", "1")),
    ] {
        if !text.is_empty() {
            children.push(Xml::new(name).text(text));
        }
    }
    for name in ["dcterms:created", "dcterms:modified"] {
        children.push(Xml::new(name).with("xsi:type", "dcterms:W3CDTF").text(now()));
    }
    part(HEAD, CORE_ROOT, &children)
}

fn custom_properties(properties: &RustTsWord) -> String {
    // The names are the same whatever their case: the last value wins.
    let mut kept: Vec<(String, String)> = Vec::new();
    for property in properties.items() {
        let (name, value) = (property.get("name").shown().unwrap_or_default(), property.get("value").shown().unwrap_or_default());
        match kept.iter_mut().find(|(known, _)| known.to_lowercase() == name.to_lowercase()) {
            Some(known) => *known = (name, value),
            None => kept.push((name, value)),
        }
    }
    let written: Vec<Xml> = kept.into_iter().zip(2..).map(|((name, value), id): (_, usize)| {
        Xml::new("property").with("fmtid", "{D5CDD505-2E9C-101B-9397-08002B2CF9AE}").with("pid", id).with("name", name).holding(Xml::new("vt:lpwstr").text(value))
    }).collect();
    part(HEAD, "<Properties xmlns=\"http://schemas.openxmlformats.org/officeDocument/2006/custom-properties\" xmlns:vt=\"http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes\">", &written)
}

fn settings(document: &RustTsWord) -> Made<String> {
    let mut children = vec![Xml::new("w:displayBackgroundShape")];
    let features = document.get("features");
    children.extend(on_off("w:trackRevisions", features.get("trackRevisions")));
    children.push(Xml::val("w:defaultTabStop", whole_or_text(document.get("defaultTabStop"))?.unwrap_or_else(|| String::from("720"))));
    let hyphens = document.get("hyphenation");
    children.extend(on_off("w:autoHyphenation", hyphens.get("autoHyphenation")));
    for (name, option) in [("w:consecutiveHyphenLimit", "consecutiveHyphenLimit"), ("w:hyphenationZone", "hyphenationZone")] {
        children.extend(whole_or_text(hyphens.get(option))?.map(|value| Xml::val(name, value)));
    }
    children.extend(on_off("w:doNotHyphenateCaps", hyphens.get("doNotHyphenateCaps")));
    children.extend(on_off("w:evenAndOddHeaders", &RustTsWord::Bool(document.get("evenAndOddHeaderAndFooters").truthy())));
    children.extend(on_off("w:updateFields", features.get("updateFields")));
    let version = document.get("compatibility").get("version").shown().or_else(|| document.get("compatabilityModeVersion").shown()).unwrap_or_else(|| String::from("15"));
    children.push(Xml::new("w:compat").holding(Xml::val("w:compatSetting", version).with("w:name", "compatibilityMode").with("w:uri", "http://schemas.microsoft.com/office/word")));
    Ok(part(HEAD, &format!("<w:settings {NAMESPACES} mc:Ignorable=\"w14 w15 wp14\">"), &children))
}

/// Packer.toBuffer(document)
pub fn rust_ts_word_file(document: &RustTsWord) -> Result<Vec<u8>, RustTsError> {
    let document = document.part("Document").map_or(&NULL, |part| &part.options);
    let sections = document.get("sections").items();
    let (footnotes, endnotes) = (given_notes(document.get("footnotes")), given_notes(document.get("endnotes")));
    let highest = |notes: &[(i64, &RustTsWord)]| notes.iter().map(|(id, _)| *id).max().unwrap_or(0).max(0);
    let mut writer = Writer {
        relations: Vec::new(), used: Default::default(), media: Vec::new(), numbering: Numbering::default(), restarted: HashMap::new(), links: Vec::new(),
        linked: HashMap::new(), link_count: 0, section_width: 0.0, width: 0.0, in_document: true, footnotes: Notes { own: Vec::new(), highest: highest(&footnotes) },
        endnotes: Notes { own: Vec::new(), highest: highest(&endnotes) }, contents: Vec::new(), bookmarks: 0, open_bookmarks: HashMap::new(), drawings: 0,
    };
    writer.numbering.abstracts.push(Abstract { reference: BULLETS.to_string(), id: 1, levels: default_bullets() });
    writer.numbering.lists.push((BULLETS.to_string(), ListKey::Instance(0), 1, 1));
    for (config, id) in document.get("numbering").get("config").items().iter().zip(2..) {
        let definition = Abstract { reference: config.get("reference").shown().unwrap_or_default(), id, levels: config.get("levels").clone() };
        match writer.numbering.abstracts.iter_mut().find(|a| a.reference == definition.reference) {
            Some(known) => *known = definition,
            None => writer.numbering.abstracts.push(definition),
        }
    }

    // The links of the document: the fixed parts, then the headers and the footers of each section.
    let mut number = 0;
    let mut link = |relations: &mut Relations, kind: &str, target: String| {
        number += 1;
        relations.push((format!("rId{number}"), format!("{OFFICE}/{kind}"), target, false));
        format!("rId{number}")
    };
    for name in ["styles", "numbering", "footnotes", "endnotes", "settings"] {
        link(&mut writer.relations, name, format!("{name}.xml"));
    }
    let (mut headers, mut footers): (Vec<&RustTsWord>, Vec<&RustTsWord>) = (Vec::new(), Vec::new());
    let mut layouts = Vec::new();
    for section in sections {
        let mut references = Vec::new();
        for (option, class, name, file, list) in [("headers", "Header", "w:headerReference", "header", &mut headers), ("footers", "Footer", "w:footerReference", "footer", &mut footers)] {
            for kind in ["default", "first", "even"] {
                if let Some(given) = section.get(option).get(kind).part(class) {
                    list.push(&given.options);
                    let id = link(&mut writer.relations, file, format!("{file}{}.xml", list.len()));
                    references.push(Xml::new(name).with("w:type", kind).with("r:id", id));
                }
            }
        }
        layouts.push(section_properties(section.get("properties"), references)?);
    }
    link(&mut writer.relations, "theme", String::from("theme/theme1.xml"));

    // The body: the layout of a section is in its last paragraph, and that of the last one at the end.
    let first_width = sections.first().map_or(Ok(9026.0), |section| text_width(section.get("properties")))?;
    writer.start(true, first_width);
    let uses = |paragraph: &Arc<WordPart>| sections.iter().flat_map(|section| section.get("children").items()).filter_map(|child| child.part("Paragraph")).filter(|other| Arc::ptr_eq(other, paragraph)).count();
    let mut body = Vec::new();
    for (i, (section, layout)) in sections.iter().zip(layouts).enumerate() {
        writer.section_width = text_width(section.get("properties"))?;
        writer.width = writer.section_width;
        let children = section.get("children").items();
        let mut layout = Some(layout);
        for (j, child) in children.iter().enumerate() {
            let ends = i + 1 < sections.len() && j + 1 == children.len() && child.part("Paragraph").map_or(false, |paragraph| uses(paragraph) == 1);
            let given = if ends { layout.take() } else { None };
            body.extend(writer.block(child, given)?);
        }
        if let Some(layout) = layout {
            body.push(if i + 1 < sections.len() { Xml::new("w:p").holding(Xml::new("w:pPr").holding(layout)) } else { layout });
        }
    }
    let styles = writer.styles(document.get("styles"))?;
    writer.fill_contents(&mut body, &styles)?;
    let first_image = writer.relations.len() + 1;
    let mut relations = writer.finish(&mut body, first_image);
    relations.push((format!("rId{}", relations.len() + 1), format!("{OFFICE}/fontTable"), String::from("fontTable.xml"), false));

    // The notes come first, so that the lists have the numbers of docx; the bookmarks follow the order of the parts.
    let mut written = Vec::new();
    for foot in [true, false] {
        writer.start(false, first_width);
        let notes = writer.notes(if foot { &footnotes } else { &endnotes }, foot)?;
        let used = std::mem::take(&mut writer.used);
        written.push((notes, std::mem::take(&mut writer.relations), used));
    }
    let mut files: Vec<(String, String)> = Vec::new();
    for (name, list) in [("header", &headers), ("footer", &footers)] {
        for (options, number) in list.iter().zip(1..) {
            writer.start(false, first_width);
            let mut blocks = writer.blocks(options.get("children"))?;
            let relations = writer.finish(&mut blocks, 0);
            let root = if name == "header" { format!("<w:hdr {NAMESPACES} {HEADER_NAMESPACES}>") } else { format!("<w:ftr {NAMESPACES}>") };
            files.push((format!("word/{name}{number}.xml"), part(HEAD_OPEN, &root, &blocks)));
            files.push((format!("word/_rels/{name}{number}.xml.rels"), relations_part(&relations)));
        }
    }
    for ((mut notes, links, used), name) in written.into_iter().zip(["footnotes", "endnotes"]) {
        writer.relations = links;
        writer.used = used;
        let first_image = writer.relations.len() + 1;
        let relations = writer.finish(&mut notes, first_image);
        let head = if name == "footnotes" { HEAD } else { HEAD_OPEN };
        files.push((format!("word/{name}.xml"), part(head, &format!("<w:{name} {NAMESPACES} mc:Ignorable=\"w14 w15 wp14\">"), &notes)));
        files.push((format!("word/_rels/{name}.xml.rels"), relations_part(&relations)));
    }
    let numbering = writer.numbering_xml()?;

    let mut content = Vec::new();
    if let Some(background) = document.get("background").when() {
        content.push(colored(Xml::new("w:background"), COLOR, background.get("color"))?);
    }
    let mut holder = Xml::new("w:body");
    holder.extend(body);
    content.push(holder);
    files.push((String::from("word/document.xml"), part(HEAD, &format!("<w:document mc:Ignorable=\"w14 w15 wp14\" {NAMESPACES} {BODY_NAMESPACES}>"), &content)));
    files.push((String::from("word/_rels/document.xml.rels"), relations_part(&relations)));
    files.push((String::from("word/styles.xml"), part(HEAD, STYLE_ROOT, &styles.children().cloned().collect::<Vec<_>>())));
    files.push((String::from("word/numbering.xml"), part(HEAD, &format!("<w:numbering mc:Ignorable=\"w14 w15 wp14\" {NAMESPACES}>"), &numbering)));
    files.push((String::from("word/settings.xml"), settings(document)?));
    files.push((String::from("word/fontTable.xml"), format!("{HEAD}{FONTS}")));
    files.push((String::from("word/_rels/fontTable.xml.rels"), relations_part(&Vec::new())));
    files.push((String::from("word/theme/theme1.xml"), format!("{HEAD}{THEME}")));
    files.push((String::from("docProps/core.xml"), core_properties(document)));
    files.push((String::from("docProps/custom.xml"), custom_properties(document.get("customProperties"))));
    files.push((String::from("docProps/app.xml"), format!("{HEAD}{APP}")));
    let package: Relations = [
        (format!("{OFFICE}/officeDocument"), "word/document.xml"), (String::from("http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties"), "docProps/core.xml"),
        (format!("{OFFICE}/extended-properties"), "docProps/app.xml"), (format!("{OFFICE}/custom-properties"), "docProps/custom.xml"),
    ].iter().zip(1..).map(|((kind, target), id)| (format!("rId{id}"), kind.clone(), target.to_string(), false)).collect();
    files.push((String::from("_rels/.rels"), relations_part(&package)));
    files.insert(0, (String::from("[Content_Types].xml"), content_types(headers.len(), footers.len())));
    Ok(packed(files, &writer.media))
}

fn content_types(headers: usize, footers: usize) -> String {
    let mut types = Vec::new();
    for (kind, extension) in [
        ("image/png", "png"), ("image/jpeg", "jpeg"), ("image/jpeg", "jpg"), ("image/bmp", "bmp"), ("image/gif", "gif"), ("image/svg+xml", "svg"),
        ("application/vnd.openxmlformats-package.relationships+xml", "rels"), ("application/xml", "xml"), ("application/vnd.openxmlformats-officedocument.obfuscatedFont", "odttf"),
    ] {
        types.push(Xml::new("Default").with("ContentType", kind).with("Extension", extension));
    }
    let office = |kind: &str| format!("application/vnd.openxmlformats-officedocument.{kind}+xml");
    let word = |kind: &str| office(&format!("wordprocessingml.{kind}"));
    let mut files = vec![
        (word("document.main"), String::from("/word/document.xml")), (word("styles"), String::from("/word/styles.xml")),
        (String::from("application/vnd.openxmlformats-package.core-properties+xml"), String::from("/docProps/core.xml")),
        (office("custom-properties"), String::from("/docProps/custom.xml")), (office("extended-properties"), String::from("/docProps/app.xml")),
    ];
    for name in ["numbering", "footnotes", "endnotes", "settings", "fontTable"] {
        files.push((word(name), format!("/word/{name}.xml")));
    }
    files.push((office("theme"), String::from("/word/theme/theme1.xml")));
    for (name, count) in [("header", headers), ("footer", footers)] {
        files.extend((1..=count).map(|number| (word(name), format!("/word/{name}{number}.xml"))));
    }
    types.extend(files.into_iter().map(|(kind, name)| Xml::new("Override").with("ContentType", kind).with("PartName", name)));
    part(HEAD_OPEN, "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">", &types)
}

fn packed(files: Vec<(String, String)>, media: &[Media]) -> Vec<u8> {
    let options = ::zip::write::SimpleFileOptions::default().compression_method(::zip::CompressionMethod::Deflated);
    let mut zip = ::zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let media = media.iter().map(|m| (format!("word/media/{}", m.name), m.bytes.as_slice()));
    for (name, bytes) in files.iter().map(|(name, xml)| (name.clone(), xml.as_bytes())).chain(media) {
        // Nothing of this writes to a file: the memory does not refuse it.
        zip.start_file(name, options).and_then(|()| Ok(zip.write_all(bytes)?)).expect("a part of the document is written in memory");
    }
    zip.finish().expect("the document is written in memory").into_inner()
}
`;
