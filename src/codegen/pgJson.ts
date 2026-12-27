// Columns of an unannotated QueryResult, in the JSON representation of node-postgres.
const columns = (textDates: boolean) => String.raw`
impl RustTsPgResult {
    pub fn ${textDates ? "json_rows_text_dates" : "json_rows"}(&self) -> Vec<serde_json::Value> {
        use sqlx::{Column, Row};
        self.rows.iter().map(|row| {
            let mut fields = serde_json::Map::new();
            for (i, column) in row.columns().iter().enumerate() {
                let value = pg_json_column(row, i).unwrap_or_else(|error| {
                    eprintln!("error: column {}: {error}", column.name());
                    std::process::exit(1)
                });
                fields.insert(column.name().to_owned(), value);
            }
            serde_json::Value::Object(fields)
        }).collect()
    }
}

fn pg_json_column(row: &sqlx::postgres::PgRow, i: usize) -> Result<serde_json::Value, sqlx::error::BoxDynError> {
    use sqlx::{Row, TypeInfo, ValueRef};
    use serde_json::Value;
    let raw = row.try_get_raw(i)?;
    if raw.is_null() { return Ok(Value::Null); }
    Ok(match raw.type_info().name() {
        "BOOL" => row.try_get::<bool, _>(i)?.into(),
        "INT2" => row.try_get::<i16, _>(i)?.into(),
        "INT4" => row.try_get::<i32, _>(i)?.into(),
        "INT8" => row.try_get::<i64, _>(i)?.to_string().into(),
        "FLOAT4" => row.try_get::<f32, _>(i)?.into(),
        "FLOAT8" => row.try_get::<f64, _>(i)?.into(),
        "TEXT" | "VARCHAR" | "BPCHAR" | "NAME" => raw.as_str()?.into(),
        ${textDates ? '"DATE" => pg_date_text(raw)?.into(),\n        ' : '"DATE" | '}"TIMESTAMP" | "TIMESTAMPTZ" => serde_json::to_value(row.try_get::<super::date::RustTsDate, _>(i)?)?,
        "BYTEA" => serde_json::json!({"type":"Buffer","data":raw.as_bytes()?}),
        "JSON" => serde_json::from_slice(raw.as_bytes()?)?,
        "JSONB" => serde_json::from_slice(raw.as_bytes()?.strip_prefix(&[1]).ok_or("unknown JSONB version")?)?,
        "NUMERIC" => pg_numeric(raw.as_bytes()?)?.into(),
        "INT4[]" => serde_json::to_value(row.try_get::<Vec<Option<i32>>, _>(i)?)?,
        "TEXT[]" | "VARCHAR[]" => serde_json::to_value(row.try_get::<Vec<Option<String>>, _>(i)?)?,
        "BOOL[]" => serde_json::to_value(row.try_get::<Vec<Option<bool>>, _>(i)?)?,
        other => return Err(format!("unsupported PostgreSQL type {other}, cast it to text in SQL").into()),
    })
}

`;

export const pgNumeric = String.raw`
// Binary NUMERIC stores groups of four decimal digits. Keep the declared scale,
// including trailing zeroes, without passing through a floating-point number.
fn pg_numeric(bytes: &[u8]) -> Result<String, &'static str> {
    if bytes.len() < 8 { return Err("invalid NUMERIC header".into()); }
    let word = |i: usize| u16::from_be_bytes([bytes[2*i], bytes[2*i+1]]);
    let count = word(0) as usize;
    let weight = word(1) as i16 as i32;
    let scale = word(3) as usize;
    if bytes.len() != 8 + 2*count { return Err("invalid NUMERIC length".into()); }
    let mut text = match word(2) {
        0 => String::new(),
        0x4000 => String::from("-"),
        0xc000 => return Ok("NaN".into()),
        0xd000 => return Ok("Infinity".into()),
        0xf000 => return Ok("-Infinity".into()),
        _ => return Err("invalid NUMERIC sign".into()),
    };
    let group = |power: i32| {
        let index = weight - power;
        if (0..count as i32).contains(&index) { word(4 + index as usize) } else { 0 }
    };
    text.push_str(&group(weight.max(0)).to_string());
    for power in (0..weight).rev() { text.push_str(&format!("{:04}", group(power))); }
    if scale > 0 {
        text.push('.');
        let end = text.len() + scale;
        for i in 1..=scale.div_ceil(4) { text.push_str(&format!("{:04}", group(-(i as i32)))); }
        text.truncate(end);
    }
    Ok(text)
}
`;

export function pgExtraRuntime(rust: string): string {
  const textDates = rust.includes(".json_rows_text_dates()");
  const typed = /postgres::Pg(?:Nullable)?Text/.test(rust);
  return (textDates || typed ? dateText : "") + (typed ? textColumns : "") +
    (textDates || rust.includes(".json_rows()") ? columns(textDates) + pgNumeric : "");
}

// PostgreSQL DATE is a calendar day. Never pass it through a local time zone.
const dateText = String.raw`
fn pg_date_text(raw: sqlx::postgres::PgValueRef<'_>) -> Result<String, sqlx::error::BoxDynError> {
    if matches!(raw.format(), sqlx::postgres::PgValueFormat::Text) {
        return Ok(raw.as_str()?.to_owned());
    }
    let days = i32::from_be_bytes(raw.as_bytes()?.try_into()?);
    if days == i32::MAX { return Ok("infinity".into()); }
    if days == i32::MIN { return Ok("-infinity".into()); }
    let (year, month, day) = super::date::civil_from_days(i64::from(days) + 10957);
    let (year, suffix) = if year <= 0 { (1 - year, " BC") } else { (year, "") };
    Ok(format!("{year:04}-{month:02}-{day:02}{suffix}"))
}
`;

const textColumns = String.raw`
pub(crate) struct PgText(String);
pub(crate) struct PgNullableText(Option<String>);

impl sqlx::Type<sqlx::Postgres> for PgText {
    fn type_info() -> sqlx::postgres::PgTypeInfo {
        <String as sqlx::Type<sqlx::Postgres>>::type_info()
    }
    fn compatible(ty: &sqlx::postgres::PgTypeInfo) -> bool {
        use sqlx::TypeInfo;
        ty.name() == "DATE" || <String as sqlx::Type<sqlx::Postgres>>::compatible(ty)
    }
}

impl<'r> sqlx::Decode<'r, sqlx::Postgres> for PgText {
    fn decode(raw: sqlx::postgres::PgValueRef<'r>) -> Result<Self, sqlx::error::BoxDynError> {
        use sqlx::{TypeInfo, ValueRef};
        if raw.type_info().name() == "DATE" { return pg_date_text(raw).map(Self); }
        Ok(Self(raw.as_str()?.to_owned()))
    }
}

impl sqlx::Type<sqlx::Postgres> for PgNullableText {
    fn type_info() -> sqlx::postgres::PgTypeInfo { <PgText as sqlx::Type<sqlx::Postgres>>::type_info() }
    fn compatible(ty: &sqlx::postgres::PgTypeInfo) -> bool { PgText::compatible(ty) }
}

impl<'r> sqlx::Decode<'r, sqlx::Postgres> for PgNullableText {
    fn decode(raw: sqlx::postgres::PgValueRef<'r>) -> Result<Self, sqlx::error::BoxDynError> {
        use sqlx::ValueRef;
        if raw.is_null() { return Ok(Self(None)); }
        Ok(Self(Some(PgText::decode(raw)?.0)))
    }
}

impl From<PgText> for String {
    fn from(value: PgText) -> Self { value.0 }
}

impl From<PgNullableText> for Option<String> {
    fn from(value: PgNullableText) -> Self { value.0 }
}
`;
