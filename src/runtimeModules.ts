// Support code of the generated programs (ordered collections, fetch, Express, pg), kept
// out of the program itself: one module per feature in a rust_ts/ folder next to it.
// The program declares only the modules it uses, so programs of the same folder can
// share rust_ts/ even when they need different features.

import type { Features } from "./cargo.js";
import { runtimeCode } from "./codegen/runtime.js";
import { fetchRuntime } from "./codegen/fetch.js";
import { expressRuntime } from "./codegen/express.js";
import { caughtLayers, caughtRuntime, keepServingModule } from "./codegen/expressCaught.js";
import { layersRuntime } from "./codegen/expressMiddleware.js";
import { incomingRuntime } from "./codegen/expressRequest.js";
import { uriRuntime } from "./codegen/uri.js";
import { uriTextRuntime } from "./codegen/uriText.js";
import { paramsRuntime, urlRuntime } from "./codegen/urlRuntime.js";
import { mathRuntime } from "./codegen/math.js";
import { bigIntRuntime } from "./codegen/bigInts.js";
import { viewRuntime } from "./codegen/rangeErrors.js";
import { doubleRuntime } from "./codegen/doubleText.js";
import { radixRuntime } from "./codegen/radix.js";
import { textOrderRuntime } from "./codegen/textOrder.js";
import { localesRuntime } from "./codegen/locales.js";
import { numbersRuntime } from "./codegen/numberLocales.js";
import { optionalRuntime } from "./codegen/optionalOutput.js";
import { promiseRuntime } from "./codegen/promises.js";
import { timersRuntime } from "./codegen/timers.js";
import { dateRuntime } from "./codegen/dates.js";
import { regexRuntime } from "./codegen/regex.js";
import { searchRuntime } from "./codegen/textSearch.js";
import { handlebarsRuntime } from "./codegen/handlebars.js";
import { csvRuntime } from "./codegen/csv.js";
import { excelRuntime } from "./codegen/excel.js";
import { browserRuntime } from "./codegen/puppeteer.js";
import { wordRuntime } from "./codegen/word.js";
import { normalizeRuntime } from "./codegen/normalize.js";
import { textRuntime } from "./codegen/textMethods.js";
import { exitRuntime } from "./codegen/processExit.js";
import { envRuntime } from "./codegen/processEnv.js";
import { numberParseRuntime } from "./codegen/numberParse.js";
import { recordRuntime } from "./codegen/records.js";
import { base64Runtime } from "./codegen/base64.js";
import { filesRuntime } from "./codegen/files.js";
import { jsonTextRuntime } from "./codegen/jsonText.js";
import { sendRuntime } from "./codegen/expressSend.js";
import { downloadRuntime } from "./codegen/expressDownload.js";
import { copiedRequest, fileDoneRuntime, reportedErrors } from "./codegen/expressFileDone.js";
import { statusRuntime } from "./codegen/expressStatus.js";
import { cookieParserRuntime } from "./codegen/expressCookieParser.js";
import { carriedCookies, cookieRuntime, repeatedHeaders } from "./codegen/expressCookie.js";
import { redirectRuntime } from "./codegen/expressRedirect.js";
import { formRuntime } from "./codegen/expressForm.js";
import { helmetRuntime } from "./codegen/expressHelmet.js";
import { rateLimitRuntime } from "./codegen/expressRateLimit.js";
import { multerRuntime } from "./codegen/expressMulterRuntime.js";
import { carryRuntime } from "./codegen/expressCarry.js";
import { pgRuntime } from "./codegen/postgres.js";
import { authRuntime } from "./codegen/auth.js";
import { hashRuntime } from "./codegen/nodeBuiltins.js";
import { pgExtraRuntime } from "./codegen/pgJson.js";
import { sqlValuesRuntime } from "./codegen/sqlValues.js";
import { wsRuntime } from "./codegen/ws.js";
import { iterationRuntime } from "./codegen/iterables.js";
import { streamRuntime } from "./codegen/asyncStreams.js";
import { socketPgRuntime } from "./codegen/socketPostgres.js";
import { errorRuntime, usesErrors } from "./codegen/errors.js";
import { errorFieldsOf, withErrorFields, withoutErrorLines, withPgErrorFields } from "./codegen/errorFields.js";

export interface RuntimeFile {
  /** Module name: `express` for `rust_ts/express.rs`. */
  name: string;
  /** Path relative to the generated program: `rust_ts/express.rs`. */
  path: string;
  code: string;
}

/** The reader of Excel files uses the texts of the numbers, and the dates that the program reads. */
const readsExcel = (features: Features, rust: string): string => !features.has("excelRead") ? rust : rust + " rust_ts_double_text" + (/\bas_date\(/.test(rust) ? " RustTsDate" : "");

const MODULES: { name: string; about: string; code: (features: Features, ordered: ReadonlySet<string>, rust: string) => string | undefined }[] = [
  { name: "collections", about: "Map and Set that iterate in insertion order, like JavaScript", code: (_, ordered) => runtimeCode(ordered) },
  // fetch and pg have Result forms for try blocks; ws reports its errors with them.
  { name: "auth", about: "JWT and bcrypt", code: features => authRuntime(features) },
  { name: "hash", about: "node:crypto createHash", code: f => f.has("sha2") ? hashRuntime : undefined },
  { name: "socket_pg", about: "Socket.IO broadcasts over PostgreSQL", code: f => f.has("socketPg") ? socketPgRuntime : undefined },
  { name: "error", about: "errors caught by try/catch", code: (features, _, rust) => usesErrors(rust) || /\bRustTsPromise\b|\brust_ts_csv_parse\b|\bRustTsWorkbook\b|\bRustTsWord\b|\bRustTsTemplate\b|\brust_ts_(?:register_helper|escape_expression)\b|\bRustTsSafeString\b|\brust_ts_try_(?:fixed|radix)\b|\bRustTsRegExp::parse\b|\bRustTs(?:Locale|Zone|Currency)::(?:try_)?of\b/.test(rust) || features.has("fetch") || features.has("browser") || features.has("postgres") || features.has("ws") || features.has("jwt") || features.has("bcrypt")
    || features.has("sha2") ? withErrorFields(errorRuntime(features.has("json"), features.has("fs")), errorFieldsOf(rust)) : undefined },
  { name: "fetch", about: "fetch responses", code: features => features.has("fetch") ? fetchRuntime : undefined },
  { name: "express", about: "Express on Axum (responses, routes, express.json, cors, morgan)", code: (features, _, rust) => features.has("http") ? repeatedHeaders(caughtLayers(expressRuntime, rust), rust) + caughtRuntime + layersRuntime(rust) + copiedRequest(incomingRuntime(rust), rust) + reportedErrors(sendRuntime(rust), rust) + downloadRuntime(rust) + fileDoneRuntime(rust) + redirectRuntime(rust) + cookieRuntime(rust) + cookieParserRuntime(rust) + statusRuntime(rust) + formRuntime(rust) + helmetRuntime(rust) + rateLimitRuntime(rust) + multerRuntime(rust) + carriedCookies(carryRuntime(rust), rust) : undefined },
  { name: "uri", about: "encodeURIComponent", code: (_, __, rust) => uriRuntime(rust) },
  { name: "uri_text", about: "decodeURIComponent, decodeURI and encodeURI", code: (_, __, rust) => uriTextRuntime(rust) },
  { name: "params", about: "URLSearchParams", code: (_, __, rust) => paramsRuntime(rust) },
  { name: "url", about: "URL, on the url crate", code: (features, _, rust) => urlRuntime(rust, features.has("json") || features.has("http") || features.has("serde")) },
  { name: "math", about: "Math.round, Math.sign and Math.random as in JavaScript", code: (_, __, rust) => mathRuntime(rust) },
  { name: "bigints", about: "BigInt conversions as in JavaScript", code: (_, __, rust) => bigIntRuntime(rust) },
  { name: "views", about: "the bounds of a DataView, tested where a try catches the error", code: (_, __, rust) => viewRuntime(rust) },
  { name: "double", about: "doubles printed as JavaScript prints them", code: (features, _, rust) => doubleRuntime(readsExcel(features, rust)) },
  { name: "locale", about: "the languages of dates and numbers", code: (_, __, rust) => localesRuntime(rust) },
  { name: "numbers", about: "toFixed, toLocaleString and Intl.NumberFormat", code: (features, _, rust) => numbersRuntime(rust, features.has("bigint")) },
  { name: "radix", about: "toString(radix) of a number", code: (_, __, rust) => radixRuntime(rust) },
  { name: "order", about: "localeCompare: the order of the dictionary", code: (_, __, rust) => textOrderRuntime(rust) },
  { name: "optional", about: "optional values printed as JavaScript prints them", code: (_, __, rust) => optionalRuntime(rust) },
  { name: "promise", about: "Promise.all, the promises run together on one task", code: (_, __, rust) => promiseRuntime(rust) },
  { name: "timers", about: "setTimeout and setInterval on Tokio tasks", code: (_, __, rust) => timersRuntime(rust) },
  { name: "date", about: "Date: the calendar, the ISO format and the local time zone", code: (features, _, rust) =>
    dateRuntime(readsExcel(features, rust), features.has("json") || features.has("http") || features.has("serde"), features.has("postgres")) },
  { name: "regex", about: "regular expressions on the regex crate, as JavaScript matches them", code: (_, __, rust) => regexRuntime(rust) },
  { name: "text", about: "replace, padStart and padEnd as in JavaScript", code: (_, __, rust) => textRuntime(rust) },
  { name: "template", about: "Handlebars templates, as handlebars.js renders them", code: (_, __, rust) => handlebarsRuntime(rust) },
  { name: "csv", about: "CSV texts, as papaparse reads and writes them", code: (_, __, rust) => csvRuntime(rust) },
  { name: "excel", about: "Excel workbooks, as exceljs makes them, on the zip crate", code: (features, _, rust) => excelRuntime(rust, features) },
  { name: "browser", about: "PDF files and pictures by Chrome or Edge, as puppeteer makes them", code: browserRuntime },
  { name: "word", about: "Word files, as docx makes them, on the zip crate", code: (_, __, rust) => wordRuntime(rust) },
  { name: "normalize", about: "the Unicode forms of a text, on the unicode-normalization crate", code: (_, __, rust) => normalizeRuntime(rust) },
  { name: "search", about: "text positions in UTF-16 units: charCodeAt, substring, indexOf(text, start)...", code: (_, __, rust) => searchRuntime(rust) },
  { name: "base64", about: "the base64 texts of a Buffer", code: (_, __, rust) => base64Runtime(rust) },
  { name: "fs", about: "the files of node:fs, with the errors of Node.js", code: (features, _, rust) => filesRuntime(features.has("browser") ? rust + " rust_ts_fs_write" : rust, errorFieldsOf(rust).get("code") === "Option<String>") },
  { name: "json", about: "JSON.stringify", code: (_, __, rust) => jsonTextRuntime(rust) },
  { name: "record", about: "Record<string, T>, with the key order of JavaScript", code: (features, _, rust) => recordRuntime(rust, features.has("json") || features.has("http") || features.has("serde")) },
  { name: "number", about: "Number(), parseFloat and Number.parseInt as in JavaScript", code: (_, __, rust) => numberParseRuntime(rust) },
  { name: "exit", about: "process.exitCode", code: (_, __, rust) => exitRuntime(rust) },
  { name: "env", about: "process.env and the .env files of dotenv", code: (_, __, rust) => envRuntime(rust) },
  { name: "postgres", about: "pg on SQLx (pools, queries, rows)", code: (features, _, rust) =>
    features.has("postgres") ? withPgErrorFields(pgRuntime, errorFieldsOf(rust)) + pgExtraRuntime(rust) + sqlValuesRuntime(rust) : undefined },
  { name: "ws", about: "ws WebSocket servers on Axum (handshake, clients, events)", code: features => features.has("ws") ? wsRuntime : undefined },
  { name: "iteration", about: "loops that close their iterator when they stop early", code: (_, __, rust) => iterationRuntime(rust) },
  { name: "stream", about: "async generators: lazy streams of values, as in JavaScript", code: (_, __, rust) => streamRuntime(rust) },
];

/** The runtime modules a program needs, in a stable order. */
export function runtimeFiles(features: Features, ordered: ReadonlySet<string>, rust = ""): RuntimeFile[] {
  const files: RuntimeFile[] = [];
  for (const m of MODULES) {
    const code = m.code(features, ordered, rust)?.trim();
    if (!code) continue;
    files.push({ name: m.name, path: `rust_ts/${m.name}.rs`, code: `// rust-ts runtime: ${m.about}.\n// Generated by rust-ts. Do not edit by hand.\n\n${keepServingModule(m.name, code, features)}\n` });
  }
  return files;
}

/** Items the program can import from a module. */
function exportedNames(code: string): string[] {
  return [...code.matchAll(/^pub (?:async )?(?:fn|struct|enum|trait) (\w+)/gm)].map(m => m[1]!);
}

/**
 * Declares the modules after the program's header and `use` lines, and imports
 * the names the program uses (also through `crate::Name` in nested modules).
 */
export function linkRuntime(rust: string, files: RuntimeFile[], scanned = rust): string {
  if (!files.length) return rust;
  const lines = ["mod rust_ts {", ...files.map(f => `    pub mod ${f.name};`), "}"];
  const text = withoutErrorLines(scanned);
  for (const f of files) {
    const used = exportedNames(f.code).filter(name => new RegExp(`\\b${name}\\b`).test(text)).sort();
    if (used.length) lines.push(`use rust_ts::${f.name}::${used.length === 1 ? used[0] : `{${used.join(", ")}}`};`);
  }
  const program = rust.split("\n");
  // Header comment, then an optional block of `use` lines.
  let at = 1;
  if (program[1] === "" && program[2]?.startsWith("use ")) {
    at = 2;
    while (program[at]?.startsWith("use ")) at++;
  }
  program.splice(at, 0, "", ...lines);
  return program.join("\n");
}

/** One self-contained file, for rustc on a single source: the modules become inline. */
export function inlineRuntime(rust: string, files: RuntimeFile[]): string {
  let result = rust;
  for (const f of files) result = result.replace(`    pub mod ${f.name};\n`, () => `    pub mod ${f.name} {\n${f.code}\n    }\n`);
  return result;
}
