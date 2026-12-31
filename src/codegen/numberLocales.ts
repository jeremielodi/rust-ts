// P8-9q: numbers written as text, as Node.js does.
//
//   x.toFixed(2)                    →  crate::rust_ts_fixed(x, 2)          an int: format!("{}.00", n)
//   x.toLocaleString("fr-FR")       →  crate::rust_ts_number_text(x, crate::RustTsLocale::FrFr, "#,##0.###")
//   new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(x)
//                                   →  crate::rust_ts_number_text(x, crate::RustTsLocale::EnUs, "$#,##0.00")
//   const f = new Intl.NumberFormat(...)  →  let f = crate::RustTsNumberFormat::new(locale, pattern); f.format(x)
//
// The options are known when the program compiles: Intl.NumberFormat, which Node.js uses itself,
// gives the pattern of each language (locales.ts). In a pattern, `,` groups the digits by three,
// 0 is a digit always written, # one written when needed, and % multiplies by 100. A first
// letter chooses the sign: + always, ± except for zero, ~ never.
// For a currency known only at run time, ¤ is its symbol, ¤¤ its code, ¤¤¤¤¤ its narrow symbol,
// and .* its own number of decimals.
import type { CallExpr, Expr, NewExpr, ObjectExpr } from "../ast.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { catches, propagate } from "./errors.js";
import { ATOM, emitExpr, inferType, rustStringLiteral, wrap } from "./expr.js";
import { LOCALES, forLocale, literalText, localeVariant, lookedUp, readText } from "./locales.js";
import { F64, NUMBER_FORMAT, STRING, isBigInt, isFloat, isInt } from "./types.js";

const CHOICES: Record<string, string[]> = {
  style: ["decimal", "percent", "currency"], currencyDisplay: ["symbol", "narrowSymbol", "code"], signDisplay: ["auto", "always", "exceptZero", "never"],
};
const COUNTS = ["minimumIntegerDigits", "minimumFractionDigits", "maximumFractionDigits"];
const SIGNS: Record<string, string> = { always: "+", exceptZero: "±", never: "~" };
const MARKS: Record<string, string> = { symbol: "¤", code: "¤¤", narrowSymbol: "¤¤¤¤¤" };

type Options = Intl.NumberFormatOptions;

export const isNumberFormatNew = (e: Expr, ctx: Ctx): boolean => e.kind === "NewExpr" && e.className === "Intl.NumberFormat" && ctx.unbound("Intl");

/** The call that writes a number; `format`: the object of `.format(x)`. */
function numberCall(e: Expr, ctx: Ctx): { method: string; object: Expr } | undefined {
  if (e.kind !== "CallExpr" || e.callee.kind !== "MemberExpr") return undefined;
  const { object, property: method } = e.callee;
  if (/^(?:format|resolvedOptions)/.test(method)) return inferType(object, ctx) === NUMBER_FORMAT ? { method, object } : undefined;
  if (!["toFixed", "toLocaleString", "toPrecision", "toExponential"].includes(method)) return undefined;
  const t = inferType(object, ctx);
  return isInt(t) || isFloat(t) || isBigInt(t) ? { method, object } : undefined;
}

const optionsOf = (e: CallExpr | NewExpr): ObjectExpr | undefined => e.args[1]?.kind === "ObjectExpr" ? e.args[1] : undefined;
const moneyOf = (e: CallExpr | NewExpr): Expr | undefined => optionsOf(e)?.fields.find(f => f.name === "currency")?.value;

function litNumber(x: Expr | undefined): number | undefined {
  if (x?.kind === "UnaryExpr" && x.op === "-") { const n = litNumber(x.operand); return n === undefined ? undefined : -n; }
  return x?.kind === "Literal" && x.litKind === "number" ? Number(x.value) : undefined;
}

/** What the call reads when it runs, and whether it can throw a RangeError. */
export function numberFormatCall(e: Expr, ctx: Ctx): { reads: Expr[]; fails: boolean } | undefined {
  if (!isNumberFormatNew(e, ctx)) {
    const call = numberCall(e, ctx);
    if (!call || e.kind !== "CallExpr") return undefined;
    if (call.method !== "toLocaleString") return { reads: e.args, fails: call.method === "toFixed" && e.args.length > 0 && litNumber(e.args[0]) === undefined };
  }
  const reads = [(e as NewExpr).args[0], moneyOf(e as NewExpr)].filter((x): x is Expr => !!x);
  return { reads, fails: reads.some(x => literalText(x) === undefined) };
}

export const numberFormatSig = (e: CallExpr, ctx: Ctx): FnSig | undefined => numberCall(e, ctx) ? { params: [], ret: STRING } : undefined;

/** The pattern of a language for these options; `mark`: the currency is known only at run time. */
export function numberPattern(locale: string, options: Options, mark?: string): string {
  const format = new Intl.NumberFormat(locale, options), known = format.resolvedOptions();
  const parts = new Intl.NumberFormat(locale, { ...options, signDisplay: "never" }).formatToParts(1);
  const first = parts.findIndex(p => p.type === "integer"), last = Math.max(...parts.map((p, i) => p.type === "integer" || p.type === "fraction" ? i : -1));
  const text = (list: typeof parts) => list.map(p => p.type === "currency" && mark ? mark : p.value).join("");
  // The space of "CDF 1.00" depends on the currency: the runtime adds it.
  const before = mark ? text(parts.slice(0, first)).replace("\u00a0", "") : text(parts.slice(0, first));
  const min = known.minimumFractionDigits!, max = known.maximumFractionDigits!, zeros = "0".repeat(known.minimumIntegerDigits);
  const whole = known.useGrouping === false ? zeros : zeros.length > 1 ? "#," + zeros : "#,##0";
  const own = mark && options.minimumFractionDigits === undefined && options.maximumFractionDigits === undefined;
  const decimals = own ? ".*" : max ? "." + "0".repeat(min) + "#".repeat(max - min) : "";
  return (SIGNS[options.signDisplay ?? "auto"] ?? "") + before + whole + decimals + text(parts.slice(last + 1));
}

function readOptions(e: CallExpr | NewExpr, method: string): { options: Options; mark?: string } {
  const arg = e.args[1];
  if (!arg) return { options: {} };
  if (arg.kind !== "ObjectExpr") return fail(`the options of ${method} are written in the call`, arg.pos, "for example { maximumFractionDigits: 2 }");
  const options: Record<string, string | number | boolean> = {};
  for (const f of arg.fields) {
    if (f.name === "currency") continue;
    const value = f.value.kind === "Literal" ? f.value.value : undefined;
    if (CHOICES[f.name]) {
      if (typeof value !== "string" || !CHOICES[f.name]!.includes(value))
        fail(`${f.name} is one of ${CHOICES[f.name]!.map(v => JSON.stringify(v)).join(", ")} here`, f.value.pos, "the options are known when the program compiles");
      options[f.name] = value;
    } else if (COUNTS.includes(f.name)) {
      const n = litNumber(f.value);
      if (n === undefined) fail(`${f.name} is a number written in the call`, f.value.pos, "the options are known when the program compiles");
      options[f.name] = n;
    } else if (f.name === "useGrouping") {
      if (typeof value !== "boolean") fail("useGrouping is true or false here", f.value.pos);
      options.useGrouping = value;
    } else fail(`the option \`${f.name}\` of ${method} is not supported yet`, f.pos, `supported: ${[...Object.keys(CHOICES), "currency", ...COUNTS, "useGrouping"].join(", ")}`);
  }
  const money = moneyOf(e);
  if (options.style === "currency" && !money) fail("a currency style needs a currency", arg.pos, 'currency: "USD"');
  if (options.style !== "currency" && (money || options.currencyDisplay)) fail("a currency needs its style", arg.pos, 'style: "currency"');
  const code = literalText(money);
  const mark = money && code === undefined ? MARKS[String(options.currencyDisplay ?? "symbol")] : undefined;
  if (mark && (options.minimumFractionDigits === undefined) !== (options.maximumFractionDigits === undefined))
    fail("write both minimumFractionDigits and maximumFractionDigits", arg.pos, "the decimals of a currency known at run time are not known here");
  if (money) options.currency = code ?? "USD";
  try { new Intl.NumberFormat("en-US", options as Options); } catch (error) { fail((error as Error).message, arg.pos, "Node.js throws this error when the program runs"); }
  return { options: options as Options, ...(mark && { mark }) };
}

/** The number to write: a double, an int, or a reference to a bigint. */
function numberText(x: Expr, ctx: Ctx): string {
  const t = inferType(x, ctx);
  if (isBigInt(t)) return x.kind === "Identifier" && ctx.lookup(x.name)?.mode === "ref" ? emitExpr(x, ctx) : "&" + wrap(x, ctx, ATOM);
  if (!isInt(t) && !isFloat(t)) fail("a number is expected", x.pos);
  if (t.name === "f32") return `f64::from(${emitExpr(x, ctx)})`;
  return emitExpr(x, ctx, litNumber(x) !== undefined ? F64 : undefined);
}

/** The code made with the language, the pattern and the currency of the options. */
function withFormat(e: CallExpr | NewExpr, method: string, example: string, ctx: Ctx, written: (args: string, money: string | undefined) => string): string {
  if (ctx.plainDoubles) fail(`${method} needs the standard library`, e.pos);
  if (e.args.length > 2) fail(`${method} takes a language and options`, e.pos);
  const { options, mark } = readOptions(e, method), money = moneyOf(e);
  return forLocale(e, e.args[0], method, example, ctx, locale => numberPattern(locale, options, mark), (locale, pattern) =>
    written(`${locale}, ${pattern}`, mark && lookedUp("RustTsCurrency", readText(money!, "the currency", 'give a default value: code ?? "USD"', ctx), e, false, ctx)));
}

const formatted = (x: string) => (args: string, money: string | undefined): string =>
  money ? `crate::rust_ts_currency_text(${x}, ${args}, &${money})` : `crate::rust_ts_number_text(${x}, ${args})`;

export function emitNumberFormatNew(e: NewExpr, ctx: Ctx): string {
  return withFormat(e, "Intl.NumberFormat", 'new Intl.NumberFormat("fr-FR")', ctx, (args, money) =>
    money ? `crate::RustTsNumberFormat::with_currency(${args}, ${money})` : `crate::RustTsNumberFormat::new(${args})`);
}

export function emitNumberFormatCall(e: CallExpr, ctx: Ctx): string | undefined {
  const call = numberCall(e, ctx);
  if (!call) return undefined;
  const { method, object } = call;
  if (method === "toFixed") return emitFixed(e, object, ctx);
  if (method === "toLocaleString") return withFormat(e, method, 'n.toLocaleString("fr-FR")', ctx, formatted(numberText(object, ctx)));
  if (method.startsWith("to")) return fail(`${method} is not supported yet`, e.pos, "x.toFixed(2) gives a number of decimals");
  if (method !== "format") return fail(`${method} of Intl.NumberFormat is not supported yet`, e.pos, "use format(x)");
  const [x] = e.args;
  if (!x || e.args.length !== 1) return fail("format takes one number", e.pos);
  if (object.kind === "NewExpr" && isNumberFormatNew(object, ctx)) return withFormat(object, "Intl.NumberFormat", 'new Intl.NumberFormat("fr-FR")', ctx, formatted(numberText(x, ctx)));
  return `${wrap(object, ctx, ATOM)}.format(${numberText(x, ctx)})`;
}

function emitFixed(e: CallExpr, object: Expr, ctx: Ctx): string {
  if (ctx.plainDoubles) fail("toFixed needs the standard library", e.pos);
  const t = inferType(object, ctx), [digits] = e.args;
  if (isBigInt(t)) return fail("a bigint has no toFixed", e.pos, "use toString() or toLocaleString");
  if (e.args.length > 1) fail("toFixed takes a number of decimals", e.pos);
  const count = digits ? litNumber(digits) : 0;
  if (count !== undefined && !Number.isInteger(count)) fail("the number of decimals is an int", digits!.pos);
  if (count !== undefined && (count < 0 || count > 100)) fail("toFixed() digits argument must be between 0 and 100", digits!.pos);
  if (count !== undefined && isInt(t) && litNumber(object) === undefined)
    return count ? `format!("{}.${"0".repeat(count)}", ${emitExpr(object, ctx)})` : `${wrap(object, ctx, ATOM)}.to_string()`;
  const wide = (name: string) => /^[iu](64|128|size)$/.test(name);
  const x = isInt(t) && litNumber(object) === undefined ? (wide(t.name) ? `${wrap(object, ctx, ATOM)} as f64` : `f64::from(${emitExpr(object, ctx)})`) : numberText(object, ctx);
  if (count !== undefined) return `crate::rust_ts_fixed(${x}, ${count})`;
  const d = inferType(digits!, ctx);
  if (!isInt(d)) fail("the number of decimals is an int", digits!.pos, "const digits: int = 2");
  const places = d.name === "i64" ? emitExpr(digits!, ctx) : wide(d.name) ? `${wrap(digits!, ctx, ATOM)} as i64` : `i64::from(${emitExpr(digits!, ctx)})`;
  return catches(e, ctx) ? propagate(`crate::rust_ts_try_fixed(${x}, ${places})`, e, ctx) : `crate::rust_ts_fixed(${x}, ${places})`;
}

// ---------- rust_ts/numbers.rs ----------

const FIXED = (tried: boolean): string => `/// x.toFixed(digits): the nearest number with these decimals; the larger one between two.
#[allow(dead_code)]
pub fn rust_ts_fixed(x: f64, digits: i64) -> String {
    if !(0..=100).contains(&digits) {
        panic!("toFixed() digits argument must be between 0 and 100");
    }
    if !x.is_finite() {
        return String::from(if x.is_nan() { "NaN" } else if x > 0.0 { "Infinity" } else { "-Infinity" });
    }
    if x.abs() >= 1e21 {
        return nearest(x).replace('e', "e+");
    }
    let places = digits as usize;
    // -0 has no sign.
    let x = if x == 0.0 { 0.0 } else { x };
    // Rust rounds 2.5 to the even digit, 2, and JavaScript to 3. Only a number with few binary
    // decimals is exactly between two; then this text has all its digits.
    if (x * 2f64.powi(places as i32 + 1)).fract() == 0.0 {
        let exact = format!("{:.*}", places + 1, x);
        if exact.ends_with('5') {
            return larger(exact[..exact.len() - 1].trim_end_matches('.'));
        }
    }
    format!("{:.*}", places, x)
}

/// Adds one to the last digit of a number, away from zero: "-2.9" gives "-3.0".
fn larger(text: &str) -> String {
    let mut digits = text.as_bytes().to_vec();
    let first = usize::from(text.starts_with('-'));
    let mut at = digits.len();
    while at > first {
        at -= 1;
        match digits[at] {
            b'.' => {}
            b'9' => digits[at] = b'0',
            _ => {
                digits[at] += 1;
                return digits.into_iter().map(char::from).collect();
            }
        }
    }
    digits.insert(first, b'1');
    digits.into_iter().map(char::from).collect()
}
${tried ? `
pub fn rust_ts_try_fixed(x: f64, digits: i64) -> Result<String, super::error::RustTsError> {
    if (0..=100).contains(&digits) {
        Ok(rust_ts_fixed(x, digits))
    } else {
        Err(super::error::RustTsError::new("RangeError", "toFixed() digits argument must be between 0 and 100".to_string()))
    }
}
` : ""}`;

const NEAREST = `
/// The shortest digits, "-1.25e21"; between two forms of the same length, the nearest one.
fn nearest(x: f64) -> String {
    let text = format!("{:e}", x);
    let digits = text.split('e').next().map_or(0, |digits| digits.bytes().filter(u8::is_ascii_digit).count());
    let nearest = format!("{:.*e}", digits - 1, x);
    if nearest.parse() == Ok(x) { nearest } else { text }
}
`;

const SYMBOLS = (): string => LOCALES.map(locale => {
  const parts = new Intl.NumberFormat(locale).formatToParts(-1234.5);
  const value = (type: string) => patternChar(parts.find(p => p.type === type)!.value);
  return `        RustTsLocale::${localeVariant(locale)} => (${value("group")}, ${value("decimal")}, ${value("minusSign")}),`;
}).join("\n");
const patternChar = (text: string): string => rustStringLiteral(text).replace(/[^\x20-\x7e]/g, c => `\\u{${c.charCodeAt(0).toString(16)}}`);

const FORMAT = (bigint: boolean): string => `
/// A number that toLocaleString writes.
pub trait RustTsNumeric {
    /// The sign and the digits: "-1234.5", "inf", "NaN".
    fn decimal(self) -> String;
}

macro_rules! whole_numbers {
    ($($t:ty),*) => { $(impl RustTsNumeric for $t {
        fn decimal(self) -> String {
            self.to_string()
        }
    })* };
}
whole_numbers!(i8, i16, i32, i64, i128, isize, u8, u16, u32, u64, u128, usize${bigint ? ", &num_bigint::BigInt" : ""});

impl RustTsNumeric for f64 {
    fn decimal(self) -> String {
        let text = self.to_string();
        if !self.is_finite() || text.len() < 16 {
            return text;
        }
        // Rust may end a number of 16 or 17 digits with another digit than JavaScript.
        let digits = nearest(self);
        let mut digits = digits.split('e').next().unwrap_or("").chars().filter(char::is_ascii_digit);
        let mut started = false;
        text.chars().map(|c| {
            started = started || ('1'..='9').contains(&c);
            if started && c.is_ascii_digit() { digits.next().unwrap_or('0') } else { c }
        }).collect()
    }
}

/// The digits of a number with \`min\` to \`max\` decimals; a half goes away from zero.
fn rounded(text: &str, percent: bool, places: (usize, usize, usize)) -> (String, String) {
    let (ones, min, max) = places;
    let mut parts = text.split('.');
    let (mut whole, mut decimals) = (parts.next().unwrap_or("").to_string(), parts.next().unwrap_or("").to_string());
    if percent {
        while decimals.len() < 2 {
            decimals.push('0');
        }
        let rest = decimals.split_off(2);
        whole.push_str(&decimals);
        decimals = rest;
    }
    if decimals.len() > max {
        let up = decimals.as_bytes()[max] >= b'5';
        decimals.truncate(max);
        if up {
            let mut digits: Vec<u8> = whole.bytes().chain(decimals.bytes()).collect();
            let mut at = digits.len();
            while at > 0 && digits[at - 1] == b'9' {
                at -= 1;
                digits[at] = b'0';
            }
            if at > 0 { digits[at - 1] += 1 } else { digits.insert(0, b'1') }
            let split = digits.len() - max;
            decimals = digits[split..].iter().map(|&d| char::from(d)).collect();
            whole = digits[..split].iter().map(|&d| char::from(d)).collect();
        }
    }
    while decimals.len() > min && decimals.ends_with('0') {
        decimals.pop();
    }
    while decimals.len() < min {
        decimals.push('0');
    }
    let whole = whole.trim_start_matches('0');
    (format!("{}{}", "0".repeat(ones.saturating_sub(whole.len())), whole), decimals)
}

/// Writes a number with a pattern: "#,##0.00": digits by groups of three, with two decimals.
/// A first letter chooses the sign: + always, ± except for zero, ~ never.
fn written(text: &str, locale: RustTsLocale, pattern: &str, before: &str, after: &str, own: usize) -> String {
    let (group, point, minus) = match locale {
${SYMBOLS()}
    };
    let (sign, pattern) = match pattern.chars().next() {
        Some(c @ '+') | Some(c @ '±') | Some(c @ '~') => (c, &pattern[c.len_utf8()..]),
        _ => ('-', pattern),
    };
    let start = pattern.find(|c| c == '#' || c == '0').unwrap_or(0);
    let end = pattern.rfind(|c| c == '#' || c == '0' || c == '*').map_or(0, |at| at + 1);
    let (prefix, shape, suffix) = (&pattern[..start], &pattern[start..end], &pattern[end..]);
    let (negative, text) = if text.starts_with('-') { (true, &text[1..]) } else { (false, text) };
    let nan = text == "NaN";
    let mut out = String::new();
    let mut zero = nan;
    let body = if nan || text == "inf" {
        String::from(if nan { "NaN" } else { "\\u{221e}" })
    } else {
        let mut shapes = shape.split('.');
        let (ones, decimals) = (shapes.next().unwrap_or(""), shapes.next().unwrap_or(""));
        let count = |text: &str, letter: char| text.chars().filter(|&c| c == letter).count();
        let places = if decimals == "*" { (own, own) } else { (count(decimals, '0'), decimals.len()) };
        let (whole, decimals) = rounded(text, suffix.contains('%'), (count(ones, '0'), places.0, places.1));
        zero = whole.bytes().chain(decimals.bytes()).all(|b| b == b'0');
        let mut body = String::new();
        for (i, digit) in whole.chars().enumerate() {
            if i > 0 && (whole.len() - i) % 3 == 0 && ones.contains(',') {
                body.push_str(group);
            }
            body.push(digit);
        }
        if !decimals.is_empty() {
            body.push_str(point);
            body.push_str(&decimals);
        }
        body
    };
    match sign {
        '~' => {}
        '±' if zero => {}
        _ if negative => out.push_str(minus),
        '-' => {}
        _ => out.push('+'),
    }
    out.push_str(before);
    // "CDF 1.00", but "CDFNaN".
    out.push_str(if text == "inf" || nan { prefix.trim_end_matches('\\u{a0}') } else { prefix });
    // A symbol that ends with a letter or a point is followed by a space.
    if before.ends_with(|c: char| c.is_alphabetic() || c == '.' || c == '/') && body.starts_with(|c: char| c.is_ascii_digit()) {
        out.push('\\u{a0}');
    }
    out.push_str(&body);
    out.push_str(suffix);
    out.push_str(after);
    out
}
`;

const NUMBER_TEXT = `
/// value.toLocaleString(locale, options)
#[allow(dead_code)]
pub fn rust_ts_number_text<N: RustTsNumeric>(value: N, locale: RustTsLocale, pattern: &str) -> String {
    written(&value.decimal(), locale, pattern, "", "", 0)
}
`;

/** The symbols that differ from the code, and the decimals that are not two. */
function currencyTables(narrow: boolean, symbols: boolean): string {
  const codes = Intl.supportedValuesOf("currency");
  const table = (name: string, display: "symbol" | "narrowSymbol") => {
    const rows = codes.map(currency => ({ currency, texts: LOCALES.map(l =>
      new Intl.NumberFormat(l, { style: "currency", currency, currencyDisplay: display }).formatToParts(1).find(p => p.type === "currency")!.value) }))
      .filter(r => r.texts.some(t => t !== r.currency));
    return `
/// The symbols of the currencies whose symbol is not their code.
fn ${name}(code: &str) -> Option<[&'static str; ${LOCALES.length}]> {
    Some(match code {
${rows.map(r => `        ${JSON.stringify(r.currency)} => [${r.texts.map(patternChar).join(", ")}],`).join("\n")}
        _ => return None,
    })
}
`;
  };
  const decimals = new Map<number, string[]>();
  for (const currency of codes) {
    const n = new Intl.NumberFormat("en-US", { style: "currency", currency }).resolvedOptions().maximumFractionDigits!;
    if (n !== 2) decimals.set(n, [...decimals.get(n) ?? [], JSON.stringify(currency)]);
  }
  return `
/// The number of decimals of a currency.
fn currency_decimals(code: &str) -> usize {
    match code {
${[...decimals].map(([n, list]) => `        ${list.join(" | ")} => ${n},`).join("\n")}
        _ => 2,
    }
}
${symbols ? table("currency_symbols", "symbol") : ""}${narrow ? table("narrow_symbols", "narrowSymbol") : ""}`;
}

function currencyRuntime(rust: string): string {
  const narrow = rust.includes("¤¤¤¤¤"), symbols = /(^|[^¤])¤([^¤]|$)/m.test(rust);
  return `
/// The code of a currency known when the program runs: "USD".
#[derive(Clone)]
pub struct RustTsCurrency(String);

#[allow(dead_code)]
impl RustTsCurrency {
    pub fn of(code: &str) -> RustTsCurrency {
        RustTsCurrency::try_of(code).unwrap_or_else(|error| error.uncaught())
    }

    pub fn try_of(code: &str) -> Result<RustTsCurrency, super::error::RustTsError> {
        if code.len() == 3 && code.bytes().all(|b| b.is_ascii_alphabetic()) {
            Ok(RustTsCurrency(code.to_ascii_uppercase()))
        } else {
            Err(super::error::RustTsError::new("RangeError", format!("Invalid currency code : {}", code)))
        }
    }

    fn symbol(&self, ${symbols || narrow ? "locale" : "_locale"}: RustTsLocale, ${symbols || narrow ? "marks" : "_marks"}: usize) -> &str {
        ${symbols || narrow ? `let known = match marks {
${symbols ? "            1 => currency_symbols(&self.0),\n" : ""}${narrow ? "            5 => narrow_symbols(&self.0),\n" : ""}            _ => None,
        };
        known.map_or(self.0.as_str(), |symbols| symbols[locale as usize])` : "&self.0"}
    }
}
${currencyTables(narrow, symbols)}
/// The same with a currency known when the program runs: ¤ is its symbol, ¤¤ its code,
/// ¤¤¤¤¤ its narrow symbol, and .* its number of decimals.
pub fn rust_ts_currency_text<N: RustTsNumeric>(value: N, locale: RustTsLocale, pattern: &str, currency: &RustTsCurrency) -> String {
    let symbol = currency.symbol(locale, pattern.matches('¤').count());
    let shape = pattern.replace('¤', "");
    let ahead = pattern.find('¤') < pattern.find('0');
    let (before, after) = if ahead { (symbol, "") } else { ("", symbol) };
    written(&value.decimal(), locale, &shape, before, after, currency_decimals(&currency.0))
}
`;
}

const NUMBER_FORMAT_RUNTIME = (money: boolean): string => `
/// new Intl.NumberFormat(locale, options)
#[derive(Clone)]
pub struct RustTsNumberFormat {
    locale: RustTsLocale,
    pattern: &'static str,${money ? "\n    currency: Option<RustTsCurrency>," : ""}
}

#[allow(dead_code)]
impl RustTsNumberFormat {
    pub fn new(locale: RustTsLocale, pattern: &'static str) -> RustTsNumberFormat {
        RustTsNumberFormat { locale, pattern${money ? ", currency: None" : ""} }
    }
${money ? `
    pub fn with_currency(locale: RustTsLocale, pattern: &'static str, currency: RustTsCurrency) -> RustTsNumberFormat {
        RustTsNumberFormat { locale, pattern, currency: Some(currency) }
    }
` : ""}
    pub fn format<N: RustTsNumeric>(&self, value: N) -> String {
        ${money ? `match &self.currency {
            Some(currency) => rust_ts_currency_text(value, self.locale, self.pattern, currency),
            None => rust_ts_number_text(value, self.locale, self.pattern),
        }` : "rust_ts_number_text(value, self.locale, self.pattern)"}
    }
}
`;

/** rust_ts/numbers.rs */
export function numbersRuntime(rust: string, bigint: boolean): string | undefined {
  const fixed = /\brust_ts_(?:try_)?fixed\b/.test(rust), object = /\bRustTsNumberFormat\b/.test(rust);
  const text = object || /\brust_ts_(?:number|currency)_text\b/.test(rust), money = /\bRustTsCurrency\b/.test(rust);
  if (!fixed && !text) return undefined;
  return (text ? "use super::locale::RustTsLocale;\n\n" : "") + (fixed ? FIXED(/\brust_ts_try_fixed\b/.test(rust)) : "") + NEAREST
    + (text ? FORMAT(bigint) + NUMBER_TEXT + (money ? currencyRuntime(rust) : "") + (object ? NUMBER_FORMAT_RUNTIME(money) : "") : "");
}
