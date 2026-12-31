// P8-9t: a.localeCompare(b), the order of the dictionary, as Node.js gives it.
//
//   a.localeCompare(b)                      →  crate::rust_ts_locale_compare(&a, &b)
//   a.localeCompare(b, "sv", { numeric: true })
//     →  crate::rust_ts_compare_with(&a, &b, crate::RustTsOrder { locale: crate::RustTsLocale::SvSe, levels: 3, numeric: true })
//
// Node.js without a language uses the one of the machine: French, English and most languages
// share one order, which is the one written here. Swedish and the French of Canada have theirs.
import type { CallExpr, Expr } from "../ast.js";
import { charTable, swedishTable, type Composed, type Weights } from "./collationTable.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { inferType } from "./expr.js";
import { forLocale, literalText, readText } from "./locales.js";
import { I32, isString } from "./types.js";

/** The levels compared: the letters, the accents, the case. */
const LEVELS: Record<string, number> = { base: 1, accent: 2, variant: 3 };
const METHOD = "localeCompare", EXAMPLE = 'a.localeCompare(b, "fr-FR")';

function orderCall(e: Expr, ctx: Ctx): { call: CallExpr; text: Expr } | undefined {
  return e.kind === "CallExpr" && e.callee.kind === "MemberExpr" && e.callee.property === METHOD && isString(inferType(e.callee.object, ctx))
    ? { call: e, text: e.callee.object } : undefined;
}

const languageOf = (e: CallExpr): Expr | undefined => e.args[1]?.kind === "Identifier" && e.args[1].name === "undefined" ? undefined : e.args[1];

/** What the call reads when it runs, and whether it can throw a RangeError. */
export function textOrderCall(e: Expr, ctx: Ctx): { reads: Expr[]; fails: boolean } | undefined {
  const order = orderCall(e, ctx);
  if (!order) return undefined;
  const language = languageOf(order.call);
  return { reads: [order.call.args[0], language].filter((x): x is Expr => !!x), fails: !!language && literalText(language) === undefined };
}

export const textOrderSig = (e: CallExpr, ctx: Ctx): FnSig | undefined => orderCall(e, ctx) ? { params: [], ret: I32 } : undefined;

function readOptions(arg: Expr | undefined): { levels: number; numeric: boolean } {
  const options = { levels: LEVELS.variant!, numeric: false };
  if (!arg) return options;
  if (arg.kind !== "ObjectExpr") return fail(`the options of ${METHOD} are written in the call`, arg.pos, 'for example { sensitivity: "base" }');
  for (const f of arg.fields) {
    const value = f.value.kind === "Literal" ? f.value.value : undefined;
    if (f.name === "sensitivity") {
      const levels = typeof value === "string" && Object.hasOwn(LEVELS, value) ? LEVELS[value] : undefined;
      options.levels = levels ?? fail(`sensitivity is one of ${Object.keys(LEVELS).map(v => JSON.stringify(v)).join(", ")} here`, f.value.pos, "the options are known when the program compiles");
    } else if (f.name === "numeric") {
      options.numeric = typeof value === "boolean" ? value : fail("numeric is true or false here", f.value.pos, "the options are known when the program compiles");
    } else fail(`the option \`${f.name}\` of ${METHOD} is not supported yet`, f.pos, "supported: sensitivity, numeric");
  }
  return options;
}

export function emitTextOrder(e: CallExpr, ctx: Ctx): string | undefined {
  const order = orderCall(e, ctx);
  if (!order) return undefined;
  const [other, , options, extra] = e.args;
  if (!other || extra) return fail(`${METHOD} takes a text, a language and options`, e.pos, EXAMPLE);
  if (ctx.plainDoubles) fail(`${METHOD} needs the standard library`, e.pos);
  const { levels, numeric } = readOptions(options), language = languageOf(e);
  const texts = [order.text, other].map(x => readText(x, "a compared text", 'give a default value: text ?? ""', ctx))
    // A trimmed text is read where it is.
    .map(x => x.replace(/^&(.*\.trim(?:_start|_end)?\(\))\.to_string\(\)$/, "$1")).join(", ");
  const written = (locale: string) => levels === LEVELS.variant && !numeric && /::(?:Fr|En)(?!Ca$)\w+$|::EnCa$/.test(locale)
    ? `crate::rust_ts_locale_compare(${texts})`
    : `crate::rust_ts_compare_with(${texts}, crate::RustTsOrder { locale: ${locale}, levels: ${levels}, numeric: ${numeric} })`;
  return language ? forLocale(e, language, METHOD, EXAMPLE, ctx, () => "", written) : written("crate::RustTsLocale::EnUs");
}

const code = (c: string) => `'\\u{${c.codePointAt(0)!.toString(16)}}'`;
const pack = ([letter, accent, shape]: number[]) => `0x${((letter! << 16 | accent! << 8 | shape!) >>> 0).toString(16)}`;

/** Lines of about 120 characters. */
function lines(items: string[]): string {
  const rows: string[] = [];
  for (const item of items) if (rows.length && rows.at(-1)!.length + item.length < 118) rows[rows.length - 1] += ` ${item},`; else rows.push(`    ${item},`);
  return rows.join("\n");
}

const sorted = (weights: Weights) => [...weights].sort(([a], [b]) => a.codePointAt(0)! - b.codePointAt(0)!);
const list = (weights: Weights) => sorted(weights).map(([c, w]) => `(${code(c)}, &[${w.map(pack).join(", ")}])`);
const joined = (composed: Composed[]) => composed.map(c => `(${c.map(code).join(", ")})`);

/** rust_ts/order.rs */
export function textOrderRuntime(rust: string): string | undefined {
  if (!/\brust_ts_locale_compare\b|\brust_ts_compare_with\b/.test(rust)) return undefined;
  const { weights, composed, signs, zero } = charTable();
  const chosen = /\brust_ts_compare_with\b/.test(rust), numeric = /\bnumeric: true\b/.test(rust);
  const open = /\bRustTsLocale::(?:try_)?of\b/.test(rust);
  const swedish = chosen && (open || /\bRustTsLocale::SvSe\b/.test(rust)), canada = chosen && (open || /\bRustTsLocale::FrCa\b/.test(rust));
  const own = swedish ? swedishTable() : undefined;
  const ascii = Array.from({ length: 128 }, (_, i) => { const w = weights.get(String.fromCharCode(i))!; return w.length ? pack(w[0]!) : "0"; });
  const table = (name: string, items: string[], type: string) => `static ${name}: [${type}; ${items.length}] = [\n${lines(items)}\n];\n`;
  const others = new Map([...weights].filter(([c]) => c.codePointAt(0)! >= 128));
  const options = [...(swedish ? ["swedish"] : []), ...(numeric ? ["numeric"] : [])];
  return `use std::cmp::Ordering;

// The weights of a character: 16 bits for the letter, 8 for the accent, 8 for the case.
${table("ASCII", ascii, "u32")}
${table("CHARS", list(others), "(char, &[u32])")}
/// Letters followed by an accent that have a place of their own.
${table("JOINED", joined(composed), "(char, char, char)")}${own ? `
/// What Swedish changes.
${table("SWEDISH", list(own.weights), "(char, &[u32])")}
${table("SWEDISH_JOINED", joined(own.composed), "(char, char, char)")}` : ""}
/// The letter, then the accent, then the case.
type Weight = (u64, u8, u8);

fn unpacked(weight: u32) -> Weight {
    (u64::from(weight >> 16) << 32, (weight >> 8) as u8, weight as u8)
}

/// A character without weights here keeps the order of its code: signs before the digits, letters at the end.
fn unknown(c: char) -> Option<Weight> {
    let code = c as u32;
    match code {
        0xfe00..=0xfe0f | 0xfeff | 0xe0000..=0xe01ef => None,
        0x2100..=0x2bff | 0x3000..=0x303f | 0x1f000..=0x1fbff => Some(((${signs} << 32) | u64::from(code), 1, 2)),
        _ => Some(((0x10000 << 32) | u64::from(code), 1, 2)),
    }
}

/// The weights of a text, one after the other.
#[derive(Clone)]
struct Weights<'a> {
    rest: std::str::Chars<'a>,
    pending: &'static [u32],
${numeric ? "    digits: &'a [u8],\n" : ""}${options.map(o => `    ${o}: bool,\n`).join("")}}

impl<'a> Iterator for Weights<'a> {
    type Item = Weight;

    fn next(&mut self) -> Option<Weight> {
        loop {
            if let Some((&first, others)) = self.pending.split_first() {
                self.pending = others;
                return Some(unpacked(first));
            }
${numeric ? `            if let Some((&digit, others)) = self.digits.split_first() {
                self.digits = others;
                return Some(((${zero} << 32) | u64::from(digit), 1, 2));
            }
            if self.numeric {
                let text = self.rest.as_str();
                let count = text.bytes().take_while(u8::is_ascii_digit).count();
                if count > 0 {
                    // A longer number is larger: its length comes before its digits.
                    self.rest = text[count..].chars();
                    self.digits = text[..count].trim_start_matches('0').as_bytes();
                    return Some(((${zero} << 32) | self.digits.len() as u64, 1, 2));
                }
            }
` : ""}            let mut c = self.rest.next()?;
            while let Some(next) = self.rest.clone().next() {
                if next.is_ascii() { break; }
                let joined = JOINED.iter()${swedish ? ".chain(SWEDISH_JOINED.iter().filter(|_| self.swedish))" : ""}.find(|&&(letter, accent, _)| letter == c && accent == next);
                match joined {
                    Some(&(_, _, both)) => c = both,
                    None => break,
                }
                self.rest.next();
            }
${swedish ? `            if self.swedish {
                if let Ok(at) = SWEDISH.binary_search_by_key(&c, |&(c, _)| c) {
                    self.pending = SWEDISH[at].1;
                    continue;
                }
            }
` : ""}            if c.is_ascii() {
                match ASCII[c as usize] {
                    0 => continue,
                    weight => return Some(unpacked(weight)),
                }
            }
            match CHARS.binary_search_by_key(&c, |&(c, _)| c) {
                Ok(at) => self.pending = CHARS[at].1,
                Err(_) => {
                    if let Some(weight) = unknown(c) { return Some(weight); }
                }
            }
        }
    }
}

/// Two texts of ASCII characters: one pass is enough.
fn compare_ascii(a: &str, b: &str) -> Option<Ordering> {
    let mut shapes = Ordering::Equal;
    for (x, y) in a.bytes().zip(b.bytes()) {
        let (x, y) = (ASCII[usize::from(x)], ASCII[usize::from(y)]);
        // A control character does not count.
        if x == 0 || y == 0 { return None; }
        if x >> 16 != y >> 16 { return Some(x.cmp(&y)); }
        shapes = shapes.then(x.cmp(&y));
    }
    let longer = if a.len() > b.len() { &a[b.len()..] } else { &b[a.len()..] };
    if longer.bytes().any(|c| ASCII[usize::from(c)] == 0) { return None; }
    Some(a.len().cmp(&b.len()).then(shapes))
}

fn compare(a: &Weights, b: &Weights, levels: u8${canada ? ", from_the_end: bool" : ""}) -> Ordering {
    let mut order = a.clone().map(|w| w.0).filter(|&w| w != 0).cmp(b.clone().map(|w| w.0).filter(|&w| w != 0));
    if order == Ordering::Equal && levels > 1 {
${canada ? `        order = if from_the_end {
            let (a, b): (Vec<u8>, Vec<u8>) = (a.clone().map(|w| w.1).collect(), b.clone().map(|w| w.1).collect());
            a.iter().rev().cmp(b.iter().rev())
        } else {
            a.clone().map(|w| w.1).cmp(b.clone().map(|w| w.1))
        };` : "        order = a.clone().map(|w| w.1).cmp(b.clone().map(|w| w.1));"}
    }
    if order == Ordering::Equal && levels > 2 {
        order = a.clone().map(|w| w.2).cmp(b.clone().map(|w| w.2));
    }
    order
}

/// a.localeCompare(b): -1, 0 or 1
#[allow(dead_code)]
pub fn rust_ts_locale_compare(a: &str, b: &str) -> i32 {
    if a.is_ascii() && b.is_ascii() {
        if let Some(order) = compare_ascii(a, b) { return order as i32; }
    }
    let weights = |text| Weights { rest: str::chars(text), pending: &[]${numeric ? ", digits: &[]" : ""}${options.map(o => `, ${o}: false`).join("")} };
    compare(&weights(a), &weights(b), 3${canada ? ", false" : ""}) as i32
}
${chosen ? `
/// The language and the options of localeCompare. Levels: 1 the letters, 2 the accents too, 3 the case too.
#[allow(dead_code)]
#[derive(Clone, Copy)]
pub struct RustTsOrder {
    pub locale: super::locale::RustTsLocale,
    pub levels: u8,
    pub numeric: bool,
}

/// a.localeCompare(b, locale, options)
pub fn rust_ts_compare_with(a: &str, b: &str, order: RustTsOrder) -> i32 {
${swedish ? "    let swedish = matches!(order.locale, super::locale::RustTsLocale::SvSe);\n" : ""}    let weights = |text| Weights { rest: str::chars(text), pending: &[]${numeric ? ", digits: &[], numeric: order.numeric" : ""}${swedish ? ", swedish" : ""} };
    compare(&weights(a), &weights(b), order.levels${canada ? ", matches!(order.locale, super::locale::RustTsLocale::FrCa)" : ""}) as i32
}
` : ""}`;
}
