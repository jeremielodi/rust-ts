// The callbacks of res.sendFile and res.download:
//
//   res.download("exports/a.pdf", "a.pdf", err => {
//     if (err) { res.sendStatus(404); return; }
//     console.log("sent", name);
//   });
//
//     → res.download_then(&incoming, "exports/a.pdf", Some("a.pdf"), None, &[], FileOptions::default(), {
//           let name = name.clone();
//           move |err: Option<crate::RustTsError>, res: &mut ExpressResponse| Box::pin(async move { ... })
//       }).await;
//
// As in Express, the callback gets the error at once when there is no file to send: it replies, or passes
// the error on with next(err). Otherwise it runs when the last byte is given to the connection, on a task of
// its own, with an error when the client left before. The reply is sent then: its `res` is a closed one.
// The variables that it reads are copied, as in the callbacks of the timers (timers.ts).

import type { ArrowExpr, Block, CallExpr, Expr, MemberExpr, Stmt } from "../ast.js";
import { fail, forEachExpr, rustName, type Ctx } from "./context.js";
import { redirectRequest } from "./expressRedirect.js";
import { onRes, requestOf } from "./expressStatic.js";
import { EXPRESS_RES } from "./express.js";
import { errorFieldsOf } from "./errorFields.js";
import { captures } from "./timers.js";
import { ERROR, UNIT, isCopy, isString, resolveType, ty } from "./types.js";
import { moduleConstants } from "./moduleConstants.js";

/** The callback that ends the arguments of a call, taken out of them. */
export function takeCallback(args: Expr[], what: string): ArrowExpr | undefined {
  const last = args.at(-1);
  if (args.length < 2 || last?.kind !== "ArrowExpr") return undefined;
  args.pop();
  if (last.params.length > 1) fail(`the callback of ${what} takes the error`, last.params[1]!.pos, `${what}(path, err => { ... })`);
  return last;
}

/** The callbacks of a handler, each with a block for body. */
export function fileCallbacks(body: Block | Stmt[], res: string): ArrowExpr[] {
  const found: ArrowExpr[] = [];
  forEachExpr(body, e => {
    if (e.kind !== "CallExpr" || e.callee.kind !== "MemberExpr" || !["sendFile", "download"].includes(e.callee.property) || !onRes(e.callee, res)) return;
    const last = e.args.at(-1);
    if (last?.kind !== "ArrowExpr" || found.includes(last)) return;
    if (last.body.kind !== "Block") last.body = { kind: "Block", body: [{ kind: "ExprStmt", expr: last.body, pos: last.body.pos }], pos: last.body.pos };
    found.push(last);
  });
  return found;
}

/** `count += 1` in the callback. */
function modifies(arrow: ArrowExpr, name: string): boolean {
  let found = false;
  forEachExpr([arrow.body as Block], e => { if (e.kind === "AssignExpr" && e.target.kind === "Identifier" && e.target.name === name) found = true; });
  return found;
}

/** The closure of a callback: it takes the error and the response. */
export function emitFileDone(arrow: ArrowExpr, call: CallExpr, ctx: Ctx): string {
  ctx.features.add("fileDone");
  let root: Expr = (call.callee as MemberExpr).object;
  while (root.kind === "CallExpr") root = (root.callee as MemberExpr).object;
  const res = (root as Expr & { kind: "Identifier" }).name;
  const [param] = arrow.params;
  const given = param?.type && resolveType(param.type, ctx.types);
  if (given && given.name !== ERROR.name && !(given.name === "Option" && given.args[0]!.name === ERROR.name)) fail("the callback takes an Error", param!.type!.pos, "(err: Error) => { ... }");
  const read = captures(arrow, ctx, res);
  // res.redirect and res.sendFile read the request without naming it.
  const names = new Set(read.map(([name]) => name));
  forEachExpr([{ kind: "ExprStmt", expr: arrow, pos: arrow.pos }], e => {
    const name = e.kind === "CallExpr" ? requestOf(e) ?? redirectRequest(e) : undefined;
    const v = name && !names.has(name) ? ctx.lookup(name) : undefined;
    if (v) names.add(name!), read.push([name!, v]);
  });
  const lets: string[] = [];
  ctx.pushScope();
  const outer = ctx.inAsync, loops = ctx.loops.splice(0);
  try {
    for (const [name, v] of read) {
      const shared = v.decl && v.mode === undefined ? undefined : ctx.express?.shared.get(name);
      if (shared && (!shared.readOnly || modifies(arrow, name))) fail(`the callback of a file cannot use \`${name}\`, which the handlers modify`, arrow.pos, "read it into a const before the call");
      if (v.decl && ctx.mutated.has(v.decl)) fail(`\`${name}\` is modified, and the callback would only see a copy of it`, arrow.pos, "read it into a const before the call");
      // A constant of the module is read through a 'static reference, copied as it is.
      const constant = !v.decl && (!!moduleConstants(ctx).get(name) && !moduleConstants(ctx).get(name)!.shared || !!ctx.express?.shared.has(name) && v.mode === "ref");
      if (!isCopy(v.ty) && !constant) lets.push(`let ${v.rustName} = ${isString(v.ty) && (v.mode === "ref" || v.mode === "mut") ? `${v.rustName}.to_string()` : `${v.rustName}.clone()`};`);
      ctx.declare(name, { rustName: v.rustName, ty: v.ty, mutable: false, ...(constant && v.mode && { mode: v.mode }), ...(v.decl && { decl: v.decl }) });
    }
    const used = (name: string): boolean => {
      let found = false;
      forEachExpr([arrow.body as Block], e => { if (e.kind === "Identifier" && e.name === name) found = true; });
      return found;
    };
    if (param) ctx.declare(param.name, { rustName: rustName(param.name), ty: ty("Option", ERROR), mutable: false });
    ctx.declare(res, { rustName: rustName(res), ty: EXPRESS_RES, mutable: true, mode: "mut" });
    ctx.inAsync = true;
    const body = ctx.emitArmBlock!(arrow.body as Block, UNIT, false, { label: false });
    const indent = (lines: string[]): string => lines.join("\n").split("\n").map(l => l && "    " + l).join("\n");
    const error = param && used(param.name) ? rustName(param.name) : "_";
    const closure = `move |${error}: Option<crate::RustTsError>, ${used(res) ? rustName(res) : "_"}: &mut ExpressResponse| Box::pin(async move {\n${indent(body)}\n})`;
    return lets.length ? `{\n${indent([...lets, closure])}\n}` : closure;
  } finally {
    ctx.inAsync = outer;
    ctx.loops.push(...loops);
    ctx.popScope();
  }
}

// ---------- the runtime ----------

const used = (rust: string): boolean => /\.(?:send_file|download)_then\(/.test(rust);

/** The sending of a file, which can give back the errors that it finds after the file (412, 416). */
export function reportedErrors(runtime: string, rust: string): string {
  if (!runtime || !used(rust)) return runtime;
  const change = (code: string, from: string, to: string): string => {
    if (!code.includes(from)) throw new Error("the runtime of the files changed: " + from);
    return code.replaceAll(from, () => to);
  };
  let code = change(runtime, "async fn express_send(\n", "async fn express_send_report(\n");
  code = change(code, "    options: FileOptions,\n) -> Result<(), ExpressMissing> {", "    options: FileOptions,\n    report: bool,\n) -> Result<(), ExpressMissing> {");
  for (const path of ["&index", "&path"]) code = change(code, `express_send_found(res, headers, head, ${path}, &meta, options)`, `express_send_found(res, headers, head, ${path}, &meta, options, report)`);
  for (const status of [412, 416]) code = code.replace(new RegExp(`^( *)express_log\\(${status}\\);`, "m"), (line, space: string) => `${space}if report {\n${status === 416 ? `${space}    res.set_header("content-range", &format!("bytes */{size}"));\n` : ""}${space}    return Err(express_http_error(${status}));\n${space}}\n${line}`);
  return change(code, `        Err(_) => res.fail(500, "", &[]),
    }`, `        Err(error) if report => return Err(ExpressMissing::Status(500, format!("Error: {error}"))),
        Err(_) => res.fail(500, "", &[]),
    }`) + String.raw`

#[allow(dead_code)]
async fn express_send(
    res: &mut ExpressResponse,
    headers: &axum::http::HeaderMap,
    head: bool,
    target: &str,
    trailing: bool,
    root: Option<&std::path::Path>,
    options: FileOptions,
) -> Result<(), ExpressMissing> {
    express_send_report(res, headers, head, target, trailing, root, options, false).await
}`;
}

/** The callbacks copy the request. */
export const copiedRequest = (runtime: string, rust: string): string =>
  used(rust) ? runtime.replace("#[allow(dead_code)]\npub struct ExpressIncoming {", "#[allow(dead_code)]\n#[derive(Clone)]\npub struct ExpressIncoming {") : runtime;

export function fileDoneRuntime(rust: string): string {
  if (!used(rust)) return "";
  // interface HttpError extends Error { status?: int; code?: string }: what send gives to its errors.
  const fields = errorFieldsOf(rust);
  const filled = (["status", "status_code"] as const).filter(name => fields.get(name) === "Option<i32>").map(name => `    error.${name} = status.map(i32::from);\n`).join("")
    + (fields.get("code") === "Option<String>" ? `    error.code = error.message.split([':', ',']).next().filter(|code| code.starts_with('E') && code.bytes().all(|b| b.is_ascii_uppercase())).map(str::to_owned);\n` : "");
  return (RUNTIME.replace("MUT error", () => filled ? "mut error" : "error").replace("    // FIELDS\n", () => filled).replace("            // ABORTED\n", () => fields.get("code") === "Option<String>" ? "            error.code = Some(String::from(\"ECONNABORTED\"));\n" : "")) + (/\.pass_file_error\(/.test(rust) ? PASS : "");
}

/** next(err) in a callback, without an error handler: the page of finalhandler. */
const PASS = String.raw`

impl ExpressResponse {
    /// next(err) without an error handler: the error on stderr, and its page.
    pub fn pass_file_error(&mut self, error: crate::RustTsError) {
        eprintln!("{error}");
        if self.body.is_none() {
            // The reply to a range that is not in the file says its size.
            let range = self.header("content-range").map(str::to_owned);
            let headers: Vec<(&str, &str)> = range.iter().map(|range| ("content-range", range.as_str())).collect();
            self.fail(express_file_status(&error).unwrap_or(500), "", &headers);
        }
    }
}

/// The status of an error of send: that of its name, 404 for a path that leads to no file.
fn express_file_status(error: &crate::RustTsError) -> Option<u16> {
    if ["ENOENT", "ENOTDIR", "ENAMETOOLONG"].iter().any(|code| error.message.starts_with(code)) {
        return Some(404);
    }
    [400_u16, 403, 404, 412, 416].into_iter().find(|status| matches!(express_http_error(*status), ExpressMissing::Status(_, text) if text == error.to_string()))
}`;

const RUNTIME = String.raw`

/// What a callback of res.sendFile runs: it may reply with the response that it borrows.
type ExpressDone<'a> = std::pin::Pin<Box<dyn std::future::Future<Output = ()> + Send + 'a>>;

#[allow(dead_code)]
#[allow(clippy::too_many_arguments)]
impl ExpressResponse {
    /// res.sendFile(path, options, done)
    pub async fn send_file_then<F>(&mut self, incoming: &ExpressIncoming, path: &str, root: Option<&str>, options: FileOptions, done: F)
    where
        F: for<'a> FnOnce(Option<crate::RustTsError>, &'a mut ExpressResponse) -> ExpressDone<'a> + Send + 'static,
    {
        let bytes = path.as_bytes();
        let absolute = bytes.first() == Some(&b'/')
            || (bytes.get(1) == Some(&b':') && matches!(bytes.get(2), Some(b'\\' | b'/')))
            || path.starts_with("\\\\");
        if root.is_none() && !absolute {
            // Express throws: the callback does not run.
            return self.send_file_options(incoming, path, root, options).await;
        }
        self.file_then(incoming, path, root, &[], options, done).await;
    }

    /// res.download(path, name, options, done)
    pub async fn download_then<F>(&mut self, incoming: &ExpressIncoming, path: &str, name: Option<&str>, root: Option<&str>, headers: &[(&str, &str)], options: FileOptions, done: F)
    where
        F: for<'a> FnOnce(Option<crate::RustTsError>, &'a mut ExpressResponse) -> ExpressDone<'a> + Send + 'static,
    {
        let target = if root.is_some() { path.to_owned() } else { express_resolve(path).to_string_lossy().into_owned() };
        let disposition = express_disposition(name.filter(|name| !name.is_empty()).unwrap_or(path));
        let mut all = vec![("Content-Disposition", disposition.as_str())];
        all.extend(headers.iter().filter(|(name, _)| !name.eq_ignore_ascii_case("content-disposition")));
        self.file_then(incoming, &target, root, &all, options, done).await;
    }

    async fn file_then<F>(&mut self, incoming: &ExpressIncoming, target: &str, root: Option<&str>, headers: &[(&str, &str)], options: FileOptions, done: F)
    where
        F: for<'a> FnOnce(Option<crate::RustTsError>, &'a mut ExpressResponse) -> ExpressDone<'a> + Send + 'static,
    {
        if self.body.is_some() {
            let error = express_file_error(Some(500), "Error: Can't set headers after they are sent.");
            return done(Some(error), self).await;
        }
        let before = self.headers.clone();
        for (name, value) in headers {
            self.set_header(name, value);
        }
        let root = root.map(express_resolve);
        let head = incoming.method == axum::http::Method::HEAD;
        let error = match express_send_report(self, &incoming.headers, head, target, target.ends_with('/'), root.as_deref(), options, true).await {
            Ok(()) => {
                let length = self.header("content-length").and_then(|length| length.parse().ok()).unwrap_or(0);
                let left = if head || self.status == 304 { 0 } else { length };
                let body = self.body.take().unwrap_or_default().into_data_stream();
                self.body = Some(axum::body::Body::from_stream(ExpressSending { body, left, done: Some(Box::new(done)) }));
                return;
            }
            Err(ExpressMissing::Directory) => express_file_error(None, "Error: EISDIR, read"),
            Err(ExpressMissing::Status(status, error)) => express_file_error(Some(status), &error),
        };
        // The headers of the file are there when it was found (412, 416).
        if self.header("last-modified").is_none() {
            self.headers = before;
        }
        done(Some(error), self).await;
    }
}

/// "NotFoundError: Not Found", as an error.
fn express_file_error(#[allow(unused_variables)] status: Option<u16>, text: &str) -> crate::RustTsError {
    let (name, message) = text.split_once(": ").unwrap_or(("Error", text));
    #[allow(clippy::let_and_return)]
    let MUT error = crate::RustTsError::new(name, message.to_owned());
    // FIELDS
    error
}

/// The body of a file, whose end runs the callback.
struct ExpressSending {
    body: axum::body::BodyDataStream,
    /// The bytes that are not given to the connection yet.
    left: u64,
    done: Option<Box<dyn for<'a> FnOnce(Option<crate::RustTsError>, &'a mut ExpressResponse) -> ExpressDone<'a> + Send>>,
}

impl futures_core::Stream for ExpressSending {
    type Item = Result<axum::body::Bytes, axum::Error>;

    fn poll_next(mut self: std::pin::Pin<&mut Self>, cx: &mut std::task::Context<'_>) -> std::task::Poll<Option<Self::Item>> {
        let next = std::pin::Pin::new(&mut self.body).poll_next(cx);
        if let std::task::Poll::Ready(Some(Ok(bytes))) = &next {
            self.left = self.left.saturating_sub(bytes.len() as u64);
        }
        next
    }
}

/// The connection drops the body when it has all of it, or when the client left.
impl Drop for ExpressSending {
    fn drop(&mut self) {
        let (Some(done), Ok(runtime)) = (self.done.take(), tokio::runtime::Handle::try_current()) else { return };
        let error = (self.left > 0).then(|| {
            #[allow(unused_mut)]
            let mut error = express_file_error(None, "Error: Request aborted");
            // ABORTED
            error
        });
        // The file is closed first: the callback may remove it.
        self.body = axum::body::Body::empty().into_data_stream();
        runtime.spawn(async move {
            // The reply is sent: nothing can be added to it.
            let mut res = ExpressResponse { body: Some(axum::body::Body::empty()), ..ExpressResponse::new() };
            done(error, &mut res).await;
        });
    }
}`;
