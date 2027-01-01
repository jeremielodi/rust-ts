// The files that a browser saves: res.type, res.attachment and res.download of Express 4.
//
//   res.type("xlsx").send(file)              → res.set("Content-Type", "application/vnd...sheet").send_bytes(&file)
//   res.attachment("sales.xlsx").send(file)  → res.set("Content-Type", ...).set("Content-Disposition", "attachment; filename=\"sales.xlsx\"")
//   res.attachment(name)                     → res.attachment(Some(&name))
//   res.download("exports/a.pdf", "b.pdf")   → res.send_download(&incoming, "exports/a.pdf", Some("b.pdf")).await
//
// A value written in the program is computed by the compiler, the others by the runtime at the end of this
// file: the names of mime 1.6 and of content-disposition 0.5. A download is a file sent as res.sendFile sends
// it (expressSend.ts), with its name.

import { extname } from "node:path";
import type { CallExpr, Expr } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { emitExpr, inferType, rustStringLiteral, wrap, ATOM } from "./expr.js";
import { emitFileDone, takeCallback } from "./expressFileDone.js";
import { fileOptions, requestOf, text } from "./expressStatic.js";
import { mimeTable, sendRuntime } from "./expressSend.js";
import { MIME_TYPES } from "./mimeTypes.js";
import { isString } from "./types.js";

const DOWNLOAD = 'res.download("exports/sales.pdf", "sales.pdf")';
const literal = (e: Expr | undefined): string | undefined => e?.kind === "Literal" && e.litKind === "string" ? String(e.value) : undefined;

let types: Map<string, string> | undefined;
/** mime.lookup("xlsx"), mime.lookup(".xlsx") */
function mimeType(name: string): string {
  types ??= new Map(MIME_TYPES.trim().split("\n").map(line => line.split(" ") as [string, string]));
  return types.get(name.replace(/^.*[./\\]/, "").toLowerCase()) ?? "application/octet-stream";
}

/** The header of a name without a directory, as content-disposition writes it. */
function disposition(name: string): string {
  const fallback = name.replace(/[^\x20-\x7e\xa0-\xff]/g, "?"), quoted = /^[\x20-\x7e\x80-\xff]+$/.test(name);
  let header = "attachment";
  if (quoted || fallback !== name) header += `; filename="${fallback.replace(/[\\"]/g, "\\$&")}"`;
  if (!quoted || fallback !== name || /%[0-9A-Fa-f]{2}/.test(name))
    header += "; filename*=UTF-8''" + encodeURIComponent(name).replace(/['()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  return header;
}

const set = (name: string, value: string): string => `.set("${name}", ${rustStringLiteral(value)})`;

/** A name that can be undefined: `Some(name)`, `None`, or the Option of the variable. */
export function optionalText(e: Expr | undefined, what: string, ctx: Ctx): string {
  if (!e || e.kind === "Identifier" && e.name === "None") return "None";
  const t = inferType(e, ctx);
  if (t.name === "Option" && isString(t.args[0]!)) return `${wrap(e, ctx, ATOM)}.as_deref()`;
  if (!isString(t)) fail(`${what} is a string`, e.pos);
  return `Some(${text(e, ctx)})`;
}

/** `res.type(...)`, `res.attachment(...)`, `res.download(...)`; undefined for the other calls. */
export function emitDownload(e: CallExpr, method: string, object: Expr, ctx: Ctx): string | undefined {
  if (!["type", "contentType", "attachment", "download"].includes(method)) return undefined;
  if (e.typeArgs || e.awaited) fail(`res.${method} is not awaited`, e.pos);
  const res = emitExpr(object, ctx), [first] = e.args, known = literal(first);
  if (method === "download") return download(e, res, ctx);
  if (method === "attachment") {
    if (e.args.length > 1) fail("res.attachment takes the name of the file", e.pos, 'res.attachment("sales.pdf")');
    // A name with a directory depends on the system that runs the server.
    if (known && !/[/\\:]/.test(known)) return res + set("Content-Type", mimeType(extname(known))) + set("Content-Disposition", disposition(known));
    return `${res}.attachment(${optionalText(first, "the name of the file", ctx)})`;
  }
  if (!first || e.args.length > 1) fail(`res.${method} takes a type`, e.pos, 'res.type("pdf"), or res.type("application/pdf")');
  if (known !== undefined) return res + set("Content-Type", known.includes("/") ? known : mimeType(known));
  if (!isString(inferType(first, ctx))) fail("a type of content is a string", first.pos, 'res.type("pdf")');
  return `${res}.content_type(${text(first, ctx)})`;
}

/** `res.download(path)`, `(path, name)`, `(path, options)` or `(path, name, options)` */
function download(e: CallExpr, res: string, ctx: Ctx): string {
  ctx.features.add("staticFiles");
  const incoming = requestOf(e);
  if (!incoming) fail("res.download is only supported in route handlers", e.pos, "send the file from the handler of the route");
  const given = [...e.args], callback = takeCallback(given, "res.download"), [path, ...rest] = given;
  const last = rest.at(-1);
  const options = last && (last.kind === "ObjectExpr" || rest.length === 2) ? rest.pop() : undefined;
  if (!path || rest.length > 1) fail("res.download takes a path, a name and options", e.pos, DOWNLOAD);
  if (!isString(inferType(path, ctx))) fail("res.download expects the path of a file", path.pos, DOWNLOAD);
  const args = `&${incoming}, ${text(path, ctx)}, ${optionalText(rest[0], "the name of the file", ctx)}`;
  const then = (root: string, headers: string, config: string): string | undefined => callback &&
    `${res}.download_then(${args}, ${root}, ${headers}, ${config}, ${emitFileDone(callback, e, ctx)}).await`;
  if (!options) return then("None", "&[]", "FileOptions::default()") ?? `${res}.send_download(${args}).await`;
  if (options.kind !== "ObjectExpr") return fail("expected literal file options", options.pos);
  const own = options.fields.find(f => f.name === "headers")?.value;
  if (own && own.kind !== "ObjectExpr") return fail("the headers of res.download are written in the call", own.pos, '{ headers: { "X-Report": "sales" } }');
  const headers = (own?.kind === "ObjectExpr" ? own.fields : []).map(f => {
    if (!isString(inferType(f.value, ctx))) fail("a header value is a string", f.value.pos);
    return `(${rustStringLiteral(f.name)}, ${text(f.value, ctx)})`;
  });
  const { root, config } = fileOptions({ ...options, fields: options.fields.filter(f => f.name !== "headers") }, false, ctx);
  const list = `&[${headers.join(", ")}]`, all = config || "FileOptions::default()";
  return then(root, list, all) ?? `${res}.send_download_options(${args}, ${root}, ${list}, ${all}).await`;
}

// ---------- the runtime ----------

export function downloadRuntime(rust: string): string {
  const files = /\.(?:send_download(?:_options)?|download_then)\(/.test(rust), types = /\.(?:attachment|content_type)\(/.test(rust);
  if (!files && !types) return "";
  return NAMES + (files ? FILES : "") + (types ? TYPES : "") + (types && !sendRuntime(rust) ? mimeTable() : "");
}

const NAMES = String.raw`

/// The Content-Disposition of a file to save, as content-disposition writes it: a name that is not
/// ISO-8859-1 is given twice, in a simple form and in UTF-8.
fn express_disposition(name: &str) -> String {
    let name = std::path::Path::new(name).file_name().map_or(String::new(), |name| name.to_string_lossy().into_owned());
    let simple: String = name
        .chars()
        .flat_map(|c| match c {
            ' '..='~' | '\u{a0}'..='\u{ff}' => std::iter::repeat(c).take(1),
            // One sign for each UTF-16 unit, as in JavaScript.
            _ => std::iter::repeat('?').take(c.len_utf16()),
        })
        .collect();
    let quoted = !name.is_empty() && name.chars().all(|c| matches!(c, ' '..='~' | '\u{80}'..='\u{ff}'));
    let escape = name.as_bytes().windows(3).any(|w| w[0] == b'%' && w[1].is_ascii_hexdigit() && w[2].is_ascii_hexdigit());
    let mut header = String::from("attachment");
    if quoted || simple != name {
        header.push_str("; filename=\"");
        for c in simple.chars() {
            if c == '"' || c == '\\' {
                header.push('\\');
            }
            header.push(c);
        }
        header.push('"');
    }
    if !quoted || simple != name || escape {
        header.push_str("; filename*=UTF-8''");
        for byte in name.bytes() {
            if byte.is_ascii_alphanumeric() || b"-_.!~".contains(&byte) {
                header.push(char::from(byte));
            } else {
                header.push_str(&format!("%{byte:02X}"));
            }
        }
    }
    header
}`;

const TYPES = String.raw`

#[allow(dead_code)]
impl ExpressResponse {
    /// res.type(name): a type such as "text/csv", or the type of an extension.
    pub fn content_type(&mut self, name: &str) -> &mut Self {
        if name.contains('/') {
            return self.set("Content-Type", name);
        }
        let extension = name.rsplit(['.', '\\']).next().unwrap_or("").to_lowercase();
        let found = EXPRESS_MIME_TYPES.binary_search_by(|(known, _)| known.cmp(&extension.as_str()));
        self.set("Content-Type", found.map_or("application/octet-stream", |i| EXPRESS_MIME_TYPES[i].1))
    }

    /// res.attachment(name): the browser saves the reply, under this name.
    pub fn attachment(&mut self, name: Option<&str>) -> &mut Self {
        let Some(name) = name else { return self.set("Content-Disposition", "attachment") };
        if !name.is_empty() {
            let extension = std::path::Path::new(name).extension().map_or(String::new(), |e| e.to_string_lossy().into_owned());
            self.content_type(&extension);
        }
        self.set("Content-Disposition", &express_disposition(name))
    }
}`;

const FILES = String.raw`

#[allow(dead_code)]
impl ExpressResponse {
    /// res.download(path, name): the file, that the browser saves under this name.
    pub async fn send_download(&mut self, incoming: &ExpressIncoming, path: &str, name: Option<&str>) {
        self.send_download_options(incoming, path, name, None, &[], FileOptions::default()).await;
    }

    pub async fn send_download_options(&mut self, incoming: &ExpressIncoming, path: &str, name: Option<&str>, root: Option<&str>, headers: &[(&str, &str)], options: FileOptions) {
        // The path is relative to the current directory, unless there is a root.
        let target = if root.is_some() { path.to_owned() } else { express_resolve(path).to_string_lossy().into_owned() };
        let before = self.headers.clone();
        if self.body.is_none() {
            self.set_header("Content-Disposition", &express_disposition(name.filter(|name| !name.is_empty()).unwrap_or(path)));
            for (name, value) in headers {
                if !name.eq_ignore_ascii_case("content-disposition") {
                    self.set_header(name, value);
                }
            }
            let directory = root.map(express_resolve);
            let head = incoming.method == axum::http::Method::HEAD;
            if express_send(self, &incoming.headers, head, &target, target.ends_with('/'), directory.as_deref(), options).await.is_ok() {
                return;
            }
        }
        // No file is sent: the error is that of res.sendFile, without the headers of the file.
        self.headers = before;
        self.send_file_options(incoming, &target, root, options).await;
    }
}`;
