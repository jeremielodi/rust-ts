// The synchronous functions of node:fs, on std::fs.
//
//   readFileSync(path, "utf8")         → crate::rust_ts_fs_text(&path)
//   writeFileSync(path, text)          → crate::rust_ts_fs_write(&path, &text)
//   mkdirSync(path, { recursive: true }), readdirSync, statSync, existsSync, unlinkSync, rmSync,
//   appendFileSync, copyFileSync, renameSync
//
// Their errors have the message and the code of Node.js ("ENOENT: no such file or directory, open
// 'x'"): a try catches them; elsewhere the program prints the message and ends with status 1.
import type { CallExpr, Expr, ImportDecl, MemberExpr, Program } from "../ast.js";
import { lowerBuiltinCalls } from "./auth.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { catches, propagate } from "./errors.js";
import { UNARY, checkFieldValue, inferType, wrap } from "./expr.js";
import { BOOL, BYTES, F64, STRING, UNIT, isBytes, isString, renderType, ty, type Ty } from "./types.js";

export const STATS = ty("crate::RustTsStats");

/** The parameters of each function, and the options that it accepts. */
const FUNCTIONS: Record<string, { usage: string; paths: number; ret: Ty; data?: boolean; encoding?: boolean; options?: string[] }> = {
  existsSync: { usage: "existsSync(path)", paths: 1, ret: BOOL },
  readFileSync: { usage: 'readFileSync(path) or readFileSync(path, "utf8")', paths: 1, ret: BYTES, encoding: true },
  writeFileSync: { usage: "writeFileSync(path, text)", paths: 1, ret: UNIT, data: true, encoding: true },
  appendFileSync: { usage: "appendFileSync(path, text)", paths: 1, ret: UNIT, data: true, encoding: true },
  mkdirSync: { usage: "mkdirSync(path, { recursive: true })", paths: 1, ret: UNIT, options: ["recursive"] },
  readdirSync: { usage: "readdirSync(path)", paths: 1, ret: ty("Vec", STRING) },
  statSync: { usage: "statSync(path)", paths: 1, ret: STATS },
  unlinkSync: { usage: "unlinkSync(path)", paths: 1, ret: UNIT },
  rmSync: { usage: "rmSync(path, { recursive: true, force: true })", paths: 1, ret: UNIT, options: ["recursive", "force"] },
  copyFileSync: { usage: "copyFileSync(from, to)", paths: 2, ret: UNIT },
  renameSync: { usage: "renameSync(from, to)", paths: 2, ret: UNIT },
};

export function lowerFiles(program: Program, imp: ImportDecl): void {
  lowerBuiltinCalls(program, imp, Object.keys(FUNCTIONS), name => "fs:" + name);
}

const fileFunction = (e: CallExpr): string | undefined =>
  e.callee.kind === "Identifier" && e.callee.name.startsWith("fs:") ? e.callee.name.slice(3) : undefined;

/** `"utf8"` or `{ encoding: "utf8" }`. */
function isUtf8(e: Expr): boolean {
  if (e.kind === "ObjectExpr" && e.fields.length === 1 && e.fields[0]!.name === "encoding") e = e.fields[0]!.value;
  return e.kind === "Literal" && e.litKind === "string" && ["utf8", "utf-8"].includes(String(e.value).toLowerCase());
}

export function filesSig(e: CallExpr): FnSig | undefined {
  const name = fileFunction(e);
  if (!name) return undefined;
  return { params: [], ret: name === "readFileSync" && e.args[1] ? STRING : FUNCTIONS[name]!.ret };
}

/** Every function but existsSync throws the errors of the system. */
export const filesFail = (e: Expr): boolean => e.kind === "CallExpr" && ![undefined, "existsSync"].includes(fileFunction(e));

export function emitFiles(e: CallExpr, ctx: Ctx): string | undefined {
  const name = fileFunction(e);
  if (!name) return undefined;
  const f = FUNCTIONS[name]!, hint = "syntax: " + f.usage;
  if (e.awaited) fail(`${name} is synchronous: remove await`, e.pos);
  const required = f.paths + (f.data ? 1 : 0);
  const optional = e.args[required];
  if (e.args.length < required || e.args.length > required + (f.encoding || f.options ? 1 : 0)) fail(`wrong number of arguments for ${name}`, e.pos, hint);
  const paths = e.args.slice(0, f.paths).map(a => {
    checkFieldValue(a, STRING, `the path of ${name}`, ctx);
    return "&" + wrap(a, ctx, UNARY);
  });
  if (name === "existsSync") return `std::path::Path::new(${paths[0]}).exists()`;
  if (f.encoding && optional && !isUtf8(optional)) fail(`${name} supports only the "utf8" encoding`, optional.pos, hint);
  const args = [...paths];
  if (f.data) {
    const data = e.args[f.paths]!, t = inferType(data, ctx);
    if (!isString(t) && !isBytes(t)) fail(`${name} writes a string or a Buffer, not \`${renderType(t)}\``, data.pos, "write a text: JSON.stringify(value), or `${value}`");
    args.push("&" + wrap(data, ctx, UNARY));
  }
  for (const option of f.options ?? []) {
    let value = "false";
    if (optional) {
      if (optional.kind !== "ObjectExpr") return fail(`the options of ${name} are written in the call`, optional.pos, hint);
      const other = optional.fields.find(x => !f.options!.includes(x.name));
      if (other) fail(`the option \`${other.name}\` of ${name} is not supported`, other.value.pos, hint);
      const given = optional.fields.find(x => x.name === option)?.value;
      if (given && (given.kind !== "Literal" || given.litKind !== "boolean")) fail(`the option \`${option}\` is written true or false`, given.pos, hint);
      if (given?.kind === "Literal") value = String(given.value);
    }
    args.push(value);
  }
  const rust = name === "readFileSync" ? (optional ? "text" : "bytes") : name.replace(/(?:File)?Sync$/, "").toLowerCase();
  const code = `crate::rust_ts_fs_${rust}(${args.join(", ")})`;
  return catches(e, ctx) ? propagate(code, e, ctx) : `${code}.unwrap_or_else(|error| error.uncaught())`;
}

// ---------- statSync(path) ----------

const LONG = ty("i64");

export function statsMember(t: Ty, e: MemberExpr): Ty | undefined {
  if (t.name !== STATS.name) return undefined;
  return e.property === "size" ? LONG : e.property === "mtimeMs" ? F64
    : fail(`unknown property \`${e.property}\` of the result of statSync`, e.pos, "available: size, mtimeMs, isFile() and isDirectory()");
}

export const emitStatsMember = (t: Ty, e: MemberExpr, object: string): string | undefined =>
  statsMember(t, e) && `${object}.${e.property === "size" ? "size" : "mtime_ms"}`;

export function statsCallSig(t: Ty, c: MemberExpr): FnSig | undefined {
  if (t.name !== STATS.name) return undefined;
  if (c.property !== "isFile" && c.property !== "isDirectory") fail(`the result of statSync has no method \`${c.property}\``, c.pos, "available: size, mtimeMs, isFile() and isDirectory()");
  return { params: [], ret: BOOL };
}

export const emitStatsCall = (t: Ty, c: MemberExpr, recv: string): string | undefined =>
  statsCallSig(t, c) && `${recv}.${c.property === "isFile" ? "file" : "directory"}`;

// ---------- rust_ts/fs.rs ----------

const ERROR = (code: boolean): string => String.raw`
use super::error::RustTsError;
use std::io::{Error, ErrorKind};
use std::path::Path;

/// The error that Node.js gives: "ENOENT: no such file or directory, open 'notes.txt'".
fn fs_error(error: &Error, call: &str, path: &str, to: Option<&str>) -> RustTsError {
    let (code, text) = match (error.kind(), error.raw_os_error()) {
        (_, Some(32)) if cfg!(windows) => ("EBUSY", "resource busy or locked"),
        (_, Some(123)) if cfg!(windows) => ("ENOENT", "no such file or directory"),
        (ErrorKind::NotFound, _) => ("ENOENT", "no such file or directory"),
        (ErrorKind::AlreadyExists, _) => ("EEXIST", "file already exists"),
        (ErrorKind::PermissionDenied, number) if cfg!(windows) || number == Some(1) => ("EPERM", "operation not permitted"),
        (ErrorKind::PermissionDenied, _) => ("EACCES", "permission denied"),
        (ErrorKind::NotADirectory, _) => ("ENOTDIR", "not a directory"),
        (ErrorKind::IsADirectory, _) => ("EISDIR", "illegal operation on a directory"),
        (ErrorKind::DirectoryNotEmpty, _) => ("ENOTEMPTY", "directory not empty"),
        (ErrorKind::ResourceBusy, _) => ("EBUSY", "resource busy or locked"),
        (ErrorKind::StorageFull, _) => ("ENOSPC", "no space left on device"),
        (ErrorKind::ReadOnlyFilesystem, _) => ("EROFS", "read-only file system"),
        _ => ("UNKNOWN", "unknown error"),
    };
    // Node.js could open the directory: it does not name it.
    let place = match to {
        _ if call == "read" || call == "write" => String::new(),
        Some(to) => format!(" '{}' -> '{}'", shown(path), shown(to)),
        None => format!(" '{}'", shown(path)),
    };
    failure("Error", code, format!("{code}: {text}, {call}{place}"))
}

fn failure(name: &str, code: &str, message: String) -> RustTsError {
    let report = format!("error: {message}");
${code ? `    let mut error = RustTsError::exit(name, message, report);
    error.code = Some(code.to_string());
    error` : `    let _ = code;
    RustTsError::exit(name, message, report)`}
}

/// Node.js names a file by its absolute path on Windows.
fn shown(path: &str) -> String {
    if cfg!(windows) {
        std::path::absolute(path).map(|p| p.display().to_string()).unwrap_or_else(|_| path.to_string())
    } else {
        path.to_string()
    }
}

/// Windows refuses access to a directory opened as a file.
fn directory(error: Error, path: &str) -> Error {
    if Path::new(path).is_dir() { ErrorKind::IsADirectory.into() } else { error }
}
`;

const HELPERS: Record<string, string> = {
  bytes: `/// readFileSync(path)
pub fn rust_ts_fs_bytes(path: &str) -> Result<Vec<u8>, RustTsError> {
    std::fs::read(path).map_err(|error| {
        let error = directory(error, path);
        fs_error(&error, if error.kind() == ErrorKind::IsADirectory { "read" } else { "open" }, path, None)
    })
}`,
  text: `/// readFileSync(path, "utf8")
pub fn rust_ts_fs_text(path: &str) -> Result<String, RustTsError> {
    let bytes = rust_ts_fs_bytes(path)?;
    Ok(String::from_utf8(bytes).unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned()))
}`,
  write: `/// writeFileSync(path, data)
pub fn rust_ts_fs_write(path: &str, data: impl AsRef<[u8]>) -> Result<(), RustTsError> {
    std::fs::write(path, data).map_err(|error| fs_error(&directory(error, path), "open", path, None))
}`,
  append: `/// appendFileSync(path, data)
pub fn rust_ts_fs_append(path: &str, data: impl AsRef<[u8]>) -> Result<(), RustTsError> {
    use std::io::Write;
    let file = std::fs::OpenOptions::new().append(true).create(true).open(path);
    file.and_then(|mut file| file.write_all(data.as_ref())).map_err(|error| {
        let error = directory(error, path);
        fs_error(&error, if cfg!(windows) && error.kind() == ErrorKind::IsADirectory { "write" } else { "open" }, path, None)
    })
}`,
  mkdir: `/// mkdirSync(path, { recursive })
pub fn rust_ts_fs_mkdir(path: &str, recursive: bool) -> Result<(), RustTsError> {
    let made = if recursive && !path.is_empty() { std::fs::create_dir_all(path) } else { std::fs::create_dir(path) };
    made.map_err(|error| {
        // A file stands where a parent directory is needed.
        let blocked = recursive && error.kind() == ErrorKind::AlreadyExists && !Path::new(path).exists();
        fs_error(&if blocked { ErrorKind::NotADirectory.into() } else { error }, "mkdir", path, None)
    })
}`,
  readdir: `/// readdirSync(path): the names, in the order of Node.js.
pub fn rust_ts_fs_readdir(path: &str) -> Result<Vec<String>, RustTsError> {
    let entries = std::fs::read_dir(path).and_then(|entries| entries.collect::<Result<Vec<_>, _>>());
    let mut names: Vec<String> = entries.map_err(|error| fs_error(&error, "scandir", path, None))?
        .iter().map(|entry| entry.file_name().to_string_lossy().into_owned()).collect();
    // Node.js sorts them, except on Windows, which gives them in its own order.
    if !cfg!(windows) { names.sort(); }
    Ok(names)
}`,
  stat: `/// The result of statSync.
#[derive(Debug, Clone, Copy)]
#[allow(dead_code)]
pub struct RustTsStats {
    pub size: i64,
    pub mtime_ms: f64,
    pub file: bool,
    pub directory: bool,
}

/// statSync(path)
pub fn rust_ts_fs_stat(path: &str) -> Result<RustTsStats, RustTsError> {
    let stats = std::fs::metadata(path).map_err(|error| fs_error(&error, "stat", path, None))?;
    let modified = stats.modified().unwrap_or(std::time::UNIX_EPOCH);
    let mtime_ms = match modified.duration_since(std::time::UNIX_EPOCH) {
        Ok(after) => after.as_secs() as f64 * 1e3 + f64::from(after.subsec_nanos()) / 1e6,
        Err(before) => -before.duration().as_secs_f64() * 1e3,
    };
    Ok(RustTsStats { size: stats.len() as i64, mtime_ms, file: stats.is_file(), directory: stats.is_dir() })
}`,
  unlink: `/// unlinkSync(path)
pub fn rust_ts_fs_unlink(path: &str) -> Result<(), RustTsError> {
    std::fs::remove_file(path).map_err(|error| fs_error(&error, "unlink", path, None))
}`,
  rm: `/// rmSync(path, { recursive, force })
pub fn rust_ts_fs_rm(path: &str, recursive: bool, force: bool) -> Result<(), RustTsError> {
    let directory = match std::fs::symlink_metadata(path) {
        Ok(found) => found.is_dir(),
        Err(error) if force && error.kind() == ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(fs_error(&error, "lstat", path, None)),
    };
    if directory && !recursive {
        return Err(failure("SystemError", "ERR_FS_EISDIR", format!("Path is a directory: rm returned EISDIR (is a directory) {path}")));
    }
    let removed = if directory { std::fs::remove_dir_all(path) } else { std::fs::remove_file(path) };
    removed.map_err(|error| fs_error(&error, if directory { "rmdir" } else { "unlink" }, path, None))
}`,
  copy: `/// copyFileSync(from, to)
pub fn rust_ts_fs_copy(from: &str, to: &str) -> Result<(), RustTsError> {
    std::fs::copy(from, to).map(|_| ()).map_err(|error| fs_error(&error, "copyfile", from, Some(to)))
}`,
  rename: `/// renameSync(from, to)
pub fn rust_ts_fs_rename(from: &str, to: &str) -> Result<(), RustTsError> {
    std::fs::rename(from, to).map_err(|error| fs_error(&error, "rename", from, Some(to)))
}`,
};

/** `rust_ts/fs.rs`. `code`: the program reads the code of its errors. */
export function filesRuntime(rust: string, code: boolean): string | undefined {
  const used = Object.keys(HELPERS).filter(name => new RegExp(`\\brust_ts_fs_${name}\\b`).test(rust));
  if (!used.length) return undefined;
  if (used.includes("text") && !used.includes("bytes")) used.unshift("bytes");
  let core = ERROR(code);
  if (!used.some(name => ["bytes", "write", "append"].includes(name))) core = core.replace(/\n\/\/\/ Windows refuses access[\s\S]*$/, "\n");
  const parts = core + "\n" + used.map(name => HELPERS[name]).join("\n\n") + "\n";
  return /\bPath::new/.test(parts) ? parts : parts.replace("use std::path::Path;\n", "");
}
