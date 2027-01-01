// The runtime of papaparse (csv.ts): rust_ts/csv.rs.
//
// It follows the reader and the writer of papaparse 5.5 and later: the separator and the line ends that it
// guesses, the quotes, the malformed texts and the errors of the result. The rows are read into the type
// of the program without an object in between, and the fields of a struct are written directly.

/** The result of Papa.parse: also in the programs that only name its type. */
const resultTypes = `/// The result of Papa.parse<T>(text, { ... }).
#[derive(Debug, Clone)]
#[allow(dead_code)]
pub struct RustTsCsvResult<T> {
    pub data: Vec<T>,
    pub errors: Vec<RustTsCsvError>,
    pub meta: RustTsCsvMeta,
}

/// What papaparse accepts, but finds suspect.
#[derive(Debug, Clone)]
#[allow(dead_code)]
pub struct RustTsCsvError {
    pub r#type: String,
    pub code: String,
    pub message: String,
    /// The index of the row in the data.
    pub row: Option<i32>,
}

#[derive(Debug, Clone)]
#[allow(dead_code)]
pub struct RustTsCsvMeta {
    pub delimiter: String,
    pub linebreak: String,
    pub truncated: bool,
    /// The names of the columns, with the option header.
    pub fields: Option<Vec<String>>,
}
`;

const reader = `
// ---------- reading ----------

/// The columns whose texts become numbers and booleans.
#[allow(dead_code)]
pub enum RustTsCsvTyping<'a> {
    None,
    All,
    Columns(&'a [&'a str]),
}

/// The options of Papa.parse.
pub struct RustTsCsvReader<'a> {
    /// Empty: guessed.
    pub delimiter: &'a str,
    pub newline: &'a str,
    pub quote: char,
    pub escape: char,
    pub header: bool,
    pub typing: RustTsCsvTyping<'a>,
    pub preview: usize,
    pub comments: &'a str,
    /// skipEmptyLines: 1 for true, 2 for "greedy".
    pub skip_empty: u8,
    pub transform_header: Option<&'a dyn Fn(&str, i32) -> String>,
    pub transform: Option<&'a dyn Fn(&str) -> String>,
}

impl Default for RustTsCsvReader<'_> {
    fn default() -> Self {
        RustTsCsvReader { delimiter: "", newline: "", quote: '"', escape: '"', header: false, typing: RustTsCsvTyping::None, preview: 0, comments: "", skip_empty: 0, transform_header: None, transform: None }
    }
}

type Row<'t> = Vec<Cow<'t, str>>;

fn issue(kind: &str, code: &str, message: String, row: Option<usize>) -> RustTsCsvError {
    RustTsCsvError { r#type: kind.to_owned(), code: code.to_owned(), message, row: row.map(|r| r as i32) }
}

/// The characters that cannot separate two values.
fn forbidden(text: &str) -> bool {
    matches!(text, "\\r" | "\\n" | "\\"" | "\\u{feff}")
}

/// The rows of a text, and true when \`preview\` stopped the reading.
fn split_rows<'t>(input: &'t str, delimiter: &str, newline: &str, (quote, escape): (char, char), comments: &str, preview: usize, errors: &mut Vec<RustTsCsvError>) -> (Vec<Row<'t>>, bool) {
    let mut data: Vec<Row<'t>> = Vec::new();
    if input.is_empty() {
        return (data, false);
    }
    let comments = if forbidden(comments) { "" } else { comments };
    if !input.contains(quote) {
        for (i, line) in input.split(newline).enumerate() {
            if !comments.is_empty() && line.starts_with(comments) {
                continue;
            }
            data.push(line.split(delimiter).map(Cow::Borrowed).collect());
            if preview > 0 && i >= preview {
                data.truncate(preview);
                return (data, true);
            }
        }
        return (data, false);
    }

    let bytes = input.as_bytes();
    let find = |what: &str, from: usize| input.get(from..).and_then(|rest| rest.find(what)).map(|at| at + from);
    let find_quote = |from: usize| bytes.get(from..).and_then(|rest| rest.iter().position(|b| *b == quote as u8)).map(|at| at + from);
    let escaped: String = [escape, quote].iter().collect();
    let closed = quote.to_string();
    let content = |from: usize, to: usize| {
        let text = &input[from..to];
        if text.contains(&escaped) { Cow::Owned(text.replace(&escaped, &closed)) } else { Cow::Borrowed(text) }
    };
    let mut row: Row<'t> = Vec::new();
    let mut cursor = 0;
    let mut next_delimiter = find(delimiter, 0);
    let mut next_newline = find(newline, 0);
    loop {
        if bytes.get(cursor) == Some(&(quote as u8)) {
            let mut search = cursor;
            cursor += 1;
            loop {
                let Some(end) = find_quote(search + 1) else {
                    errors.push(issue("Quotes", "MissingQuotes", "Quoted field unterminated".to_owned(), Some(data.len())));
                    row.push(Cow::Borrowed(&input[cursor..]));
                    data.push(row);
                    return (data, false);
                };
                search = end;
                if end == bytes.len() - 1 {
                    row.push(content(cursor, end));
                    data.push(row);
                    return (data, false);
                }
                if quote == escape && bytes[end + 1] == escape as u8 {
                    search += 1;
                    continue;
                }
                if quote != escape && end != 0 && bytes[end - 1] == escape as u8 {
                    continue;
                }
                if next_delimiter.is_some_and(|at| at < end + 1) {
                    next_delimiter = find(delimiter, end + 1);
                }
                if next_newline.is_some_and(|at| at < end + 1) {
                    next_newline = find(newline, end + 1);
                }
                // The spaces between the quote and what follows it.
                let spaces = |to: Option<usize>| to.map_or(0, |to| if input[end + 1..to].chars().all(is_space) { to - end - 1 } else { 0 });
                let nearest = match (next_delimiter, next_newline) {
                    (Some(d), Some(n)) => Some(d.min(n)),
                    (d, None) => d,
                    (None, _) => None,
                };
                let after = end + 1 + spaces(nearest);
                if input[after..].starts_with(delimiter) {
                    row.push(content(cursor, end));
                    cursor = after + delimiter.len();
                    if next_delimiter.is_some_and(|at| at < cursor) {
                        next_delimiter = find(delimiter, cursor);
                    }
                    if next_newline.is_some_and(|at| at < cursor) {
                        next_newline = find(newline, cursor);
                    }
                    break;
                }
                let after = end + 1 + spaces(next_newline);
                if input[after..].starts_with(newline) {
                    row.push(content(cursor, end));
                    data.push(std::mem::take(&mut row));
                    cursor = after + newline.len();
                    next_newline = find(newline, cursor);
                    if next_delimiter.is_some_and(|at| at < cursor) {
                        next_delimiter = find(delimiter, cursor);
                    }
                    if preview > 0 && data.len() >= preview {
                        return (data, true);
                    }
                    break;
                }
                errors.push(issue("Quotes", "InvalidQuotes", "Trailing quote on quoted field is malformed".to_owned(), Some(data.len())));
                search += 1;
            }
            continue;
        }
        if !comments.is_empty() && row.is_empty() && input[cursor..].starts_with(comments) {
            let Some(end) = next_newline else { return (data, false) };
            cursor = end + newline.len();
            next_newline = find(newline, cursor);
            if next_delimiter.is_some_and(|at| at < cursor) {
                next_delimiter = find(delimiter, cursor);
            }
            continue;
        }
        if let Some(end) = next_delimiter {
            if next_newline.map_or(true, |line| end < line) {
                row.push(Cow::Borrowed(&input[cursor..end]));
                cursor = end + delimiter.len();
                next_delimiter = find(delimiter, cursor);
                continue;
            }
        }
        let Some(end) = next_newline else { break };
        row.push(Cow::Borrowed(&input[cursor..end]));
        data.push(std::mem::take(&mut row));
        cursor = end + newline.len();
        next_newline = find(newline, cursor);
        if preview > 0 && data.len() >= preview {
            return (data, true);
        }
    }
    row.push(Cow::Borrowed(&input[cursor..]));
    data.push(row);
    (data, false)
}

fn guess_newline(input: &str, quote: char) -> &'static str {
    // The first 1,048,576 UTF-16 units.
    const LENGTH: usize = 1 << 20;
    let mut start = input;
    if input.len() > LENGTH {
        let mut units = 0;
        let end = input.char_indices().find(|(_, c)| { units += c.len_utf16(); units > LENGTH }).map_or(input.len(), |(at, _)| at);
        start = &input[..end];
    }
    // Without the texts between quotes.
    let mut kept = String::with_capacity(start.len());
    let mut rest = start;
    while let Some(open) = rest.find(quote) {
        let Some(length) = rest[open + 1..].find(quote) else { break };
        kept.push_str(&rest[..open]);
        rest = &rest[open + length + 2..];
    }
    kept.push_str(rest);
    let Some(first) = kept.find('\\r') else { return "\\n" };
    if kept.find('\\n').is_some_and(|at| at < first) {
        return "\\n";
    }
    let pieces = kept.split('\\r').count();
    let with_line = kept.split('\\r').filter(|piece| piece.starts_with('\\n')).count();
    if 2 * with_line >= pieces { "\\r\\n" } else { "\\r" }
}

fn is_empty_row(row: &[Cow<'_, str>], skip: u8) -> bool {
    if skip == 2 { row.iter().all(|cell| cell.chars().all(is_space)) } else { row.len() == 1 && row[0].is_empty() }
}

/// The separator that gives the most regular rows.
fn guess_delimiter(input: &str, newline: &str, comments: &str, skip: u8) -> Result<Option<&'static str>, RustTsError> {
    let mut best: Option<(&'static str, usize, f64)> = None;
    for delimiter in [",", "\\t", "|", ";", "\\u{1e}", "\\u{1f}"] {
        refuse_same(comments, delimiter)?;
        let (rows, _) = split_rows(input, delimiter, newline, ('"', '"'), comments, 10, &mut Vec::new());
        let (mut delta, mut fields, mut empty, mut previous) = (0, 0, 0, None);
        for row in &rows {
            if skip > 0 && is_empty_row(row, skip) {
                empty += 1;
                continue;
            }
            let count = row.len();
            fields += count;
            if let Some(before) = previous {
                delta += count.abs_diff(before);
            }
            previous = Some(count);
        }
        let average = fields as f64 / (rows.len() - empty) as f64;
        if average > 1.99 && best.map_or(true, |(_, least, most)| delta < least || (delta == least && average > most)) {
            best = Some((delimiter, delta, average));
        }
    }
    Ok(best.map(|(delimiter, ..)| delimiter))
}

fn refuse_same(comments: &str, delimiter: &str) -> Result<(), RustTsError> {
    if comments == delimiter { Err(RustTsError::new("Error", "Comment character same as delimiter".to_owned())) } else { Ok(()) }
}

/// The names of the columns: two columns never have the same one.
fn name_columns(row: &mut Row<'_>, options: &RustTsCsvReader<'_>) {
    let mut used: HashSet<String> = row.iter().map(|name| name.to_string()).collect();
    let mut counts: HashMap<String, usize> = HashMap::new();
    let mut renamed = false;
    for i in 0..row.len() {
        let mut name = row[i].strip_prefix('\\u{feff}').unwrap_or(&row[i]).to_owned();
        if let Some(change) = options.transform_header {
            name = change(&name, i as i32);
        }
        if let Some(&count) = counts.get(&name) {
            let mut suffix = count;
            let other = loop {
                let other = format!("{name}_{suffix}");
                suffix += 1;
                if !used.contains(&other) {
                    break other;
                }
            };
            used.insert(other.clone());
            row[i] = Cow::Owned(other);
            counts.insert(name.clone(), suffix);
            renamed = true;
        } else {
            counts.insert(name.clone(), 1);
            row[i] = Cow::Owned(name.clone());
        }
        used.insert(name);
    }
    if renamed {
        eprintln!("Duplicate headers found and renamed.");
    }
}

/// Papa.parse<T>(text, { ... })
pub fn rust_ts_csv_parse<T: DeserializeOwned>(text: &str, options: &RustTsCsvReader<'_>) -> Result<RustTsCsvResult<T>, RustTsError> {
    let input = text.strip_prefix('\\u{feff}').unwrap_or(text);
    let newline = if options.newline.is_empty() { guess_newline(input, options.quote) } else { options.newline };
    let guessed = if options.delimiter.is_empty() { guess_delimiter(input, newline, options.comments, options.skip_empty)? } else { Some(options.delimiter) };
    let delimiter = guessed.filter(|d| !forbidden(d)).unwrap_or(",");
    refuse_same(options.comments, delimiter)?;
    let preview = if options.preview > 0 && options.header { options.preview + 1 } else { options.preview };
    let mut errors = Vec::new();
    let (mut rows, truncated) = split_rows(input, delimiter, newline, (options.quote, options.escape), options.comments, preview, &mut errors);
    if guessed.is_none() {
        errors.push(issue("Delimiter", "UndetectableDelimiter", "Unable to auto-detect delimiting character; defaulted to ','".to_owned(), None));
    }
    if options.header {
        if let Some(first) = rows.first_mut() {
            name_columns(first, options);
        }
    }
    if options.skip_empty > 0 {
        rows.retain(|row| !is_empty_row(row, options.skip_empty));
    }
    let mut fields: Option<Vec<String>> = None;
    if options.header {
        fields = Some(if rows.is_empty() { Vec::new() } else { rows.remove(0).into_iter().map(Cow::into_owned).collect() });
    }
    let mut data = Vec::with_capacity(rows.len());
    for (index, mut row) in rows.into_iter().enumerate() {
        if let Some(change) = options.transform {
            for cell in &mut row {
                *cell = Cow::Owned(change(cell));
            }
        }
        if let Some(names) = &fields {
            if row.len() != names.len() {
                let (code, text) = if row.len() > names.len() { ("TooManyFields", "Too many") } else { ("TooFewFields", "Too few") };
                errors.push(issue("FieldMismatch", code, format!("{text} fields: expected {} fields but parsed {}", names.len(), row.len()), Some(index)));
            }
        }
        data.push(T::deserialize(RowReader { names: fields.as_deref(), row: &row, typing: &options.typing }).map_err(|error| {
            let empty = if row.len() == 1 && row[0].is_empty() { " (an empty line: the option skipEmptyLines leaves it out)" } else { "" };
            RustTsError::new("Error", match error.0.strip_prefix("missing field \`") {
                Some(name) => format!("data[{index}].{} is missing{empty}", name.trim_end_matches('\`')),
                None => format!("data[{index}]{}{empty}", error.0),
            })
        })?);
    }
    Ok(RustTsCsvResult { data, errors, meta: RustTsCsvMeta { delimiter: delimiter.to_owned(), linebreak: newline.to_owned(), truncated, fields } })
}

/// Why a row does not have the type of the program.
#[derive(Debug)]
struct Mismatch(String);

impl std::fmt::Display for Mismatch {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Mismatch {}

impl de::Error for Mismatch {
    fn custom<M: std::fmt::Display>(message: M) -> Self {
        Mismatch(message.to_string())
    }
}

/// A row: an object with the names of the columns, or an array.
struct RowReader<'r> {
    names: Option<&'r [String]>,
    row: &'r [Cow<'r, str>],
    typing: &'r RustTsCsvTyping<'r>,
}

impl<'de> de::Deserializer<'de> for RowReader<'_> {
    type Error = Mismatch;

    fn deserialize_any<V: de::Visitor<'de>>(self, visitor: V) -> Result<V::Value, Mismatch> {
        let cells = Cells { reader: self, at: 0 };
        if cells.reader.names.is_some() { visitor.visit_map(cells) } else { visitor.visit_seq(cells) }
    }

    serde::forward_to_deserialize_any! {
        bool i8 i16 i32 i64 i128 u8 u16 u32 u64 u128 f32 f64 char str string bytes byte_buf option unit
        unit_struct newtype_struct seq tuple tuple_struct map struct enum identifier ignored_any
    }
}

struct Cells<'r> {
    reader: RowReader<'r>,
    at: usize,
}

impl Cells<'_> {
    fn cell(&self, at: usize) -> Cell<'_> {
        let name = self.reader.names.map(|names| names[at].as_str());
        let typed = match self.reader.typing {
            RustTsCsvTyping::None => false,
            RustTsCsvTyping::All => true,
            RustTsCsvTyping::Columns(columns) => name.is_some_and(|name| columns.contains(&name)),
        };
        Cell { text: &self.reader.row[at], typed }
    }
}

impl<'de> de::MapAccess<'de> for Cells<'_> {
    type Error = Mismatch;

    fn next_key_seed<K: de::DeserializeSeed<'de>>(&mut self, seed: K) -> Result<Option<K::Value>, Mismatch> {
        let names = self.reader.names.unwrap_or_default();
        if self.at >= self.reader.row.len().min(names.len()) {
            return Ok(None);
        }
        seed.deserialize(de::value::StrDeserializer::new(&names[self.at])).map(Some)
    }

    fn next_value_seed<V: de::DeserializeSeed<'de>>(&mut self, seed: V) -> Result<V::Value, Mismatch> {
        let at = self.at;
        self.at += 1;
        seed.deserialize(self.cell(at)).map_err(|error| Mismatch(format!(".{}{}", self.reader.names.unwrap_or_default()[at], error.0)))
    }
}

impl<'de> de::SeqAccess<'de> for Cells<'_> {
    type Error = Mismatch;

    fn next_element_seed<S: de::DeserializeSeed<'de>>(&mut self, seed: S) -> Result<Option<S::Value>, Mismatch> {
        let at = self.at;
        if at >= self.reader.row.len() {
            return Ok(None);
        }
        self.at += 1;
        seed.deserialize(self.cell(at)).map(Some).map_err(|error| Mismatch(format!("[{at}]{}", error.0)))
    }

    fn size_hint(&self) -> Option<usize> {
        Some(self.reader.row.len() - self.at)
    }
}

/// A value of a row, read as the type of its field.
struct Cell<'r> {
    text: &'r str,
    typed: bool,
}

impl Cell<'_> {
    /// The number of a text that dynamicTyping converts.
    fn number(&self) -> Option<f64> {
        let text = self.text.trim_matches(is_space);
        let digits = text.strip_prefix('-').unwrap_or(text);
        if !digits.starts_with(|c: char| c.is_ascii_digit() || c == '.') || !digits.bytes().all(|b| matches!(b, b'0'..=b'9' | b'.' | b'e' | b'E' | b'+' | b'-')) {
            return None;
        }
        text.parse().ok().filter(|x: &f64| x.abs() < 9_007_199_254_740_992.0)
    }

    fn mismatch(&self, expected: &str) -> Mismatch {
        Mismatch(format!(": expected {expected}, not {:?}", self.text))
    }
}

impl<'de> de::Deserializer<'de> for Cell<'_> {
    type Error = Mismatch;

    fn deserialize_any<V: de::Visitor<'de>>(self, visitor: V) -> Result<V::Value, Mismatch> {
        visitor.visit_str(self.text)
    }

    fn deserialize_bool<V: de::Visitor<'de>>(self, visitor: V) -> Result<V::Value, Mismatch> {
        match self.text {
            "true" | "TRUE" => visitor.visit_bool(true),
            "false" | "FALSE" => visitor.visit_bool(false),
            _ => Err(self.mismatch("a boolean")),
        }
    }

    fn deserialize_i64<V: de::Visitor<'de>>(self, visitor: V) -> Result<V::Value, Mismatch> {
        match self.number() {
            Some(x) if x.fract() == 0.0 => visitor.visit_i64(x as i64).map_err(|_: Mismatch| self.mismatch("a smaller integer")),
            _ => Err(self.mismatch("an integer")),
        }
    }

    fn deserialize_i8<V: de::Visitor<'de>>(self, visitor: V) -> Result<V::Value, Mismatch> { self.deserialize_i64(visitor) }
    fn deserialize_i16<V: de::Visitor<'de>>(self, visitor: V) -> Result<V::Value, Mismatch> { self.deserialize_i64(visitor) }
    fn deserialize_i32<V: de::Visitor<'de>>(self, visitor: V) -> Result<V::Value, Mismatch> { self.deserialize_i64(visitor) }
    fn deserialize_u8<V: de::Visitor<'de>>(self, visitor: V) -> Result<V::Value, Mismatch> { self.deserialize_i64(visitor) }
    fn deserialize_u16<V: de::Visitor<'de>>(self, visitor: V) -> Result<V::Value, Mismatch> { self.deserialize_i64(visitor) }
    fn deserialize_u32<V: de::Visitor<'de>>(self, visitor: V) -> Result<V::Value, Mismatch> { self.deserialize_i64(visitor) }
    fn deserialize_u64<V: de::Visitor<'de>>(self, visitor: V) -> Result<V::Value, Mismatch> { self.deserialize_i64(visitor) }
    fn deserialize_f32<V: de::Visitor<'de>>(self, visitor: V) -> Result<V::Value, Mismatch> { self.deserialize_f64(visitor) }

    fn deserialize_f64<V: de::Visitor<'de>>(self, visitor: V) -> Result<V::Value, Mismatch> {
        match self.number() {
            Some(x) => visitor.visit_f64(x),
            None => Err(self.mismatch("a number")),
        }
    }

    fn deserialize_option<V: de::Visitor<'de>>(self, visitor: V) -> Result<V::Value, Mismatch> {
        if self.typed && self.text.is_empty() { visitor.visit_none() } else { visitor.visit_some(self) }
    }

    serde::forward_to_deserialize_any! {
        i128 u128 char str string bytes byte_buf unit unit_struct newtype_struct seq tuple tuple_struct map struct enum identifier ignored_any
    }
}
`;

const writer = `
// ---------- writing ----------

/// The option quotes: the values that always have quotes.
#[allow(dead_code)]
pub enum RustTsCsvQuotes<'a> {
    Needed,
    All,
    Columns(&'a [bool]),
}

/// The options of Papa.unparse.
pub struct RustTsCsvWriter<'a> {
    pub delimiter: &'a str,
    pub newline: &'a str,
    pub quote: char,
    pub escape: char,
    pub header: bool,
    pub quotes: RustTsCsvQuotes<'a>,
    /// skipEmptyLines: 1 for true, 2 for "greedy".
    pub skip_empty: u8,
    pub escape_formulae: bool,
    /// The option columns: used for the rows that are objects.
    pub columns: Option<&'a [String]>,
    /// Papa.unparse({ fields, data })
    pub fields: Option<&'a [String]>,
}

impl Default for RustTsCsvWriter<'_> {
    fn default() -> Self {
        RustTsCsvWriter { delimiter: ",", newline: "\\r\\n", quote: '"', escape: '"', header: true, quotes: RustTsCsvQuotes::Needed, skip_empty: 0, escape_formulae: false, columns: None, fields: None }
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Missing,
    /// A number or a boolean.
    Plain,
    Text,
}

/// The values of a row, one after the other in the same text.
#[derive(Default)]
struct Line {
    text: String,
    /// The end of each value in the text.
    cells: Vec<(usize, Kind)>,
    /// The fields of an object.
    keys: Vec<Cow<'static, str>>,
    keyed: bool,
}

impl Line {
    fn read<T: Serialize + ?Sized>(&mut self, row: &T) -> Result<(), Refused> {
        self.text.clear();
        self.cells.clear();
        self.keys.clear();
        self.keyed = false;
        row.serialize(LineWriter(self))
    }

    fn push<T: Serialize + ?Sized>(&mut self, value: &T) -> Result<(), Refused> {
        let kind = value.serialize(Value(&mut self.text))?;
        self.cells.push((self.text.len(), kind));
        Ok(())
    }

    fn get(&self, at: usize) -> (&str, Kind) {
        self.cells.get(at).map_or(("", Kind::Missing), |&(end, kind)| (&self.text[if at == 0 { 0 } else { self.cells[at - 1].0 }..end], kind))
    }

    /// The value of a column: the keys are often in the order of the columns.
    fn find(&self, name: &str, near: usize) -> (&str, Kind) {
        if self.keys.get(near).is_some_and(|key| key == name) {
            return self.get(near);
        }
        self.keys.iter().position(|key| key == name).map_or(("", Kind::Missing), |at| self.get(at))
    }
}

impl RustTsCsvWriter<'_> {
    fn write(&self, out: &mut String, (text, kind): (&str, Kind), column: usize) {
        if kind == Kind::Missing {
            return;
        }
        let formula = self.escape_formulae && kind == Kind::Text && starts_formula(text);
        let quoted = formula
            || match self.quotes {
                RustTsCsvQuotes::Needed => false,
                RustTsCsvQuotes::All => true,
                RustTsCsvQuotes::Columns(columns) => columns.get(column).copied().unwrap_or(false),
            }
            || self.delimiter.is_empty()
            || text.bytes().any(|b| matches!(b, b'"' | b'\\r' | b'\\n' | b' ' | 0xef) || b == self.quote as u8 || b == self.delimiter.as_bytes()[0]) && self.needs_quotes(text);
        if !quoted {
            out.push_str(text);
            return;
        }
        out.push(self.quote);
        if formula {
            // The quote that stops the formula can be the one of the texts.
            if self.quote == '\\'' {
                out.push(self.escape);
            }
            out.push('\\'');
        }
        for c in text.chars() {
            if c == self.quote {
                out.push(self.escape);
            }
            out.push(c);
        }
        out.push(self.quote);
    }

    fn needs_quotes(&self, text: &str) -> bool {
        text.contains(&['"', '\\r', '\\n', '\\u{feff}', self.quote][..]) || text.starts_with(' ') || text.ends_with(' ') || text.contains(self.delimiter)
    }
}

/// /^[=+\\-@\\t\\r].*$/: the dot does not match the end of a line.
fn starts_formula(text: &str) -> bool {
    text.starts_with(&['=', '+', '-', '@', '\\t', '\\r'][..]) && !text[1..].contains(&['\\n', '\\r', '\\u{2028}', '\\u{2029}'][..])
}

/// Papa.unparse(rows, { ... })
pub fn rust_ts_csv_unparse<T: Serialize>(rows: &[T], options: &RustTsCsvWriter<'_>) -> String {
    let default = RustTsCsvWriter::default();
    let delimiter = if options.delimiter.contains(&['"', '\\r', '\\n', '\\u{feff}'][..]) { default.delimiter } else { options.delimiter };
    let options = &RustTsCsvWriter { delimiter, quotes: match options.quotes {
        RustTsCsvQuotes::Needed => RustTsCsvQuotes::Needed,
        RustTsCsvQuotes::All => RustTsCsvQuotes::All,
        RustTsCsvQuotes::Columns(columns) => RustTsCsvQuotes::Columns(columns),
    }, ..*options };
    let mut line = Line::default();
    let read = |line: &mut Line, row: &T| line.read(row).unwrap_or_else(|error| panic!("{}", error.0));
    let mut keyed = true;
    let mut names: Vec<String> = Vec::new();
    if let Some(first) = rows.first() {
        read(&mut line, first);
        keyed = line.keyed;
    }
    if let Some(fields) = options.fields {
        names = fields.to_vec();
    } else if keyed {
        names = options.columns.map_or_else(|| line.keys.iter().map(|key| key.to_string()).collect(), <[String]>::to_vec);
    }
    let with_names = !names.is_empty();
    let mut out = String::new();
    if with_names && options.header {
        for (i, name) in names.iter().enumerate() {
            if i > 0 {
                out.push_str(delimiter);
            }
            options.write(&mut out, (name, Kind::Text), i);
        }
        if !rows.is_empty() {
            out.push_str(options.newline);
        }
    }
    for (index, row) in rows.iter().enumerate() {
        read(&mut line, row);
        let columns = if with_names { names.len() } else { line.cells.len() };
        let nothing = line.cells.is_empty();
        let empty = match options.skip_empty {
            0 => false,
            2 if with_names => (0..columns).all(|i| (if keyed { line.find(&names[i], i) } else { line.get(i) }).0.chars().all(is_space)),
            2 => line.text.chars().all(is_space),
            _ => !with_names && line.cells.len() == 1 && line.text.is_empty(),
        };
        if empty {
            continue;
        }
        for i in 0..columns {
            if i > 0 && !nothing {
                out.push_str(delimiter);
            }
            options.write(&mut out, if with_names && keyed { line.find(&names[i], i) } else { line.get(i) }, i);
        }
        if index < rows.len() - 1 && (options.skip_empty == 0 || (columns > 0 && !nothing)) {
            out.push_str(options.newline);
        }
    }
    out
}

/// A value that the compiler does not give to the writer.
#[derive(Debug)]
struct Refused(String);

impl std::fmt::Display for Refused {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Refused {}

impl ser::Error for Refused {
    fn custom<M: std::fmt::Display>(message: M) -> Self {
        Refused(message.to_string())
    }
}

fn refused<T>() -> Result<T, Refused> {
    Err(Refused("a row of a CSV text is an object or an array".to_owned()))
}

macro_rules! refuse {
    ($ok:ty; $($name:ident($($arg:ty),*))*) => { $(fn $name(self, $(_: $arg),*) -> Result<$ok, Refused> { refused() })* };
}

/// Reads a row: its fields, or its elements.
struct LineWriter<'a>(&'a mut Line);

impl<'a> ser::Serializer for LineWriter<'a> {
    type Ok = ();
    type Error = Refused;
    type SerializeSeq = Self;
    type SerializeTuple = Self;
    type SerializeTupleStruct = ser::Impossible<(), Refused>;
    type SerializeTupleVariant = ser::Impossible<(), Refused>;
    type SerializeMap = Self;
    type SerializeStruct = Self;
    type SerializeStructVariant = ser::Impossible<(), Refused>;

    refuse! { (); serialize_bool(bool) serialize_i8(i8) serialize_i16(i16) serialize_i32(i32) serialize_i64(i64) serialize_u8(u8) serialize_u16(u16) serialize_u32(u32) serialize_u64(u64)
        serialize_f32(f32) serialize_f64(f64) serialize_char(char) serialize_str(&str) serialize_bytes(&[u8]) serialize_none() serialize_unit() serialize_unit_struct(&'static str)
        serialize_unit_variant(&'static str, u32, &'static str) }
    refuse! { Self::SerializeTupleStruct; serialize_tuple_struct(&'static str, usize) }
    refuse! { Self::SerializeTupleVariant; serialize_tuple_variant(&'static str, u32, &'static str, usize) }
    refuse! { Self::SerializeStructVariant; serialize_struct_variant(&'static str, u32, &'static str, usize) }

    fn serialize_some<T: Serialize + ?Sized>(self, value: &T) -> Result<(), Refused> { value.serialize(self) }
    fn serialize_newtype_struct<T: Serialize + ?Sized>(self, _: &'static str, value: &T) -> Result<(), Refused> { value.serialize(self) }
    fn serialize_newtype_variant<T: Serialize + ?Sized>(self, _: &'static str, _: u32, _: &'static str, _: &T) -> Result<(), Refused> { refused() }
    fn serialize_seq(self, _: Option<usize>) -> Result<Self, Refused> { Ok(self) }
    fn serialize_tuple(self, _: usize) -> Result<Self, Refused> { Ok(self) }
    fn serialize_map(self, _: Option<usize>) -> Result<Self, Refused> {
        self.0.keyed = true;
        Ok(self)
    }
    fn serialize_struct(self, _: &'static str, _: usize) -> Result<Self, Refused> {
        self.0.keyed = true;
        Ok(self)
    }
}

impl ser::SerializeSeq for LineWriter<'_> {
    type Ok = ();
    type Error = Refused;
    fn serialize_element<T: Serialize + ?Sized>(&mut self, value: &T) -> Result<(), Refused> { self.0.push(value) }
    fn end(self) -> Result<(), Refused> { Ok(()) }
}

impl ser::SerializeTuple for LineWriter<'_> {
    type Ok = ();
    type Error = Refused;
    fn serialize_element<T: Serialize + ?Sized>(&mut self, value: &T) -> Result<(), Refused> { self.0.push(value) }
    fn end(self) -> Result<(), Refused> { Ok(()) }
}

impl ser::SerializeMap for LineWriter<'_> {
    type Ok = ();
    type Error = Refused;
    fn serialize_key<T: Serialize + ?Sized>(&mut self, key: &T) -> Result<(), Refused> {
        let mut name = String::new();
        key.serialize(Value(&mut name))?;
        self.0.keys.push(Cow::Owned(name));
        Ok(())
    }
    fn serialize_value<T: Serialize + ?Sized>(&mut self, value: &T) -> Result<(), Refused> { self.0.push(value) }
    fn end(self) -> Result<(), Refused> { Ok(()) }
}

impl ser::SerializeStruct for LineWriter<'_> {
    type Ok = ();
    type Error = Refused;
    fn serialize_field<T: Serialize + ?Sized>(&mut self, key: &'static str, value: &T) -> Result<(), Refused> {
        self.0.keys.push(Cow::Borrowed(key));
        self.0.push(value)
    }
    fn end(self) -> Result<(), Refused> { Ok(()) }
}

/// Writes a value as String(value) does.
struct Value<'a>(&'a mut String);

impl Value<'_> {
    fn plain(self, value: std::fmt::Arguments<'_>) -> Result<Kind, Refused> {
        let _ = self.0.write_fmt(value);
        Ok(Kind::Plain)
    }
}

impl<'a> ser::Serializer for Value<'a> {
    type Ok = Kind;
    type Error = Refused;
    type SerializeSeq = List<'a>;
    type SerializeTuple = List<'a>;
    type SerializeTupleStruct = ser::Impossible<Kind, Refused>;
    type SerializeTupleVariant = ser::Impossible<Kind, Refused>;
    type SerializeMap = Object;
    type SerializeStruct = Object;
    type SerializeStructVariant = ser::Impossible<Kind, Refused>;

    fn serialize_bool(self, v: bool) -> Result<Kind, Refused> { self.plain(format_args!("{v}")) }
    fn serialize_i8(self, v: i8) -> Result<Kind, Refused> { self.plain(format_args!("{v}")) }
    fn serialize_i16(self, v: i16) -> Result<Kind, Refused> { self.plain(format_args!("{v}")) }
    fn serialize_i32(self, v: i32) -> Result<Kind, Refused> { self.plain(format_args!("{v}")) }
    fn serialize_i64(self, v: i64) -> Result<Kind, Refused> { self.plain(format_args!("{v}")) }
    fn serialize_u8(self, v: u8) -> Result<Kind, Refused> { self.plain(format_args!("{v}")) }
    fn serialize_u16(self, v: u16) -> Result<Kind, Refused> { self.plain(format_args!("{v}")) }
    fn serialize_u32(self, v: u32) -> Result<Kind, Refused> { self.plain(format_args!("{v}")) }
    fn serialize_u64(self, v: u64) -> Result<Kind, Refused> { self.plain(format_args!("{v}")) }
    fn serialize_f32(self, v: f32) -> Result<Kind, Refused> { self.serialize_f64(f64::from(v)) }
    fn serialize_f64(self, v: f64) -> Result<Kind, Refused> { self.plain(format_args!("{}", rust_ts_double_text(v))) }
    fn serialize_char(self, v: char) -> Result<Kind, Refused> {
        self.0.push(v);
        Ok(Kind::Text)
    }
    fn serialize_str(self, v: &str) -> Result<Kind, Refused> {
        self.0.push_str(v);
        Ok(Kind::Text)
    }
    fn serialize_bytes(self, _: &[u8]) -> Result<Kind, Refused> { refused() }
    fn serialize_none(self) -> Result<Kind, Refused> { Ok(Kind::Missing) }
    fn serialize_unit(self) -> Result<Kind, Refused> { Ok(Kind::Missing) }
    fn serialize_unit_struct(self, _: &'static str) -> Result<Kind, Refused> { Ok(Kind::Missing) }
    fn serialize_unit_variant(self, _: &'static str, _: u32, name: &'static str) -> Result<Kind, Refused> { self.serialize_str(name) }
    fn serialize_some<T: Serialize + ?Sized>(self, value: &T) -> Result<Kind, Refused> { value.serialize(self) }
    fn serialize_newtype_struct<T: Serialize + ?Sized>(self, _: &'static str, value: &T) -> Result<Kind, Refused> { value.serialize(self) }
    fn serialize_newtype_variant<T: Serialize + ?Sized>(self, _: &'static str, _: u32, _: &'static str, _: &T) -> Result<Kind, Refused> { refused() }
    fn serialize_seq(self, _: Option<usize>) -> Result<List<'a>, Refused> { Ok(List(self.0, true)) }
    fn serialize_tuple(self, _: usize) -> Result<List<'a>, Refused> { Ok(List(self.0, true)) }
    fn serialize_map(self, _: Option<usize>) -> Result<Object, Refused> {
        self.0.push_str("[object Object]");
        Ok(Object)
    }
    fn serialize_struct(self, _: &'static str, _: usize) -> Result<Object, Refused> { self.serialize_map(None) }
    refuse! { Self::SerializeTupleStruct; serialize_tuple_struct(&'static str, usize) }
    refuse! { Self::SerializeTupleVariant; serialize_tuple_variant(&'static str, u32, &'static str, usize) }
    refuse! { Self::SerializeStructVariant; serialize_struct_variant(&'static str, u32, &'static str, usize) }
}

/// An array in a cell: its elements with a comma.
struct List<'a>(&'a mut String, bool);

impl ser::SerializeSeq for List<'_> {
    type Ok = Kind;
    type Error = Refused;
    fn serialize_element<T: Serialize + ?Sized>(&mut self, value: &T) -> Result<(), Refused> {
        if !std::mem::replace(&mut self.1, false) {
            self.0.push(',');
        }
        value.serialize(Value(self.0)).map(|_| ())
    }
    fn end(self) -> Result<Kind, Refused> { Ok(Kind::Text) }
}

impl ser::SerializeTuple for List<'_> {
    type Ok = Kind;
    type Error = Refused;
    fn serialize_element<T: Serialize + ?Sized>(&mut self, value: &T) -> Result<(), Refused> { ser::SerializeSeq::serialize_element(self, value) }
    fn end(self) -> Result<Kind, Refused> { Ok(Kind::Text) }
}

/// An object in a cell: its fields are not written.
struct Object;

impl ser::SerializeMap for Object {
    type Ok = Kind;
    type Error = Refused;
    fn serialize_key<T: Serialize + ?Sized>(&mut self, _: &T) -> Result<(), Refused> { Ok(()) }
    fn serialize_value<T: Serialize + ?Sized>(&mut self, _: &T) -> Result<(), Refused> { Ok(()) }
    fn end(self) -> Result<Kind, Refused> { Ok(Kind::Text) }
}

impl ser::SerializeStruct for Object {
    type Ok = Kind;
    type Error = Refused;
    fn serialize_field<T: Serialize + ?Sized>(&mut self, _: &'static str, _: &T) -> Result<(), Refused> { Ok(()) }
    fn end(self) -> Result<Kind, Refused> { Ok(Kind::Text) }
}
`;

const spaces = `
/// The white space of JavaScript.
fn is_space(c: char) -> bool {
    (c.is_whitespace() && c != '\\u{85}') || c == '\\u{feff}'
}
`;

/** The parts that the program uses; `numbers` writes a double as JavaScript does. */
export function csvText(uses: { reads: boolean; writes: boolean; types: boolean }, numbers: string): string {
  const { reads, writes, types } = uses;
  return (reads ? "use super::error::RustTsError;\nuse serde::de::{self, DeserializeOwned};\n" : "") +
    (writes ? "use serde::ser::{self, Serialize};\nuse std::fmt::Write;\n" : "") +
    (reads || writes ? "use std::borrow::Cow;\n" : "") + (reads ? "use std::collections::{HashMap, HashSet};\n" : "") + (reads || writes ? "\n" : "") +
    (types ? resultTypes : "") + (reads ? reader : "") + (writes ? writer + "\n" + numbers : "") + (reads || writes ? spaces : "");
}
