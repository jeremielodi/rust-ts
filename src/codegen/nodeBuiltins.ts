import type { CallExpr, ImportDecl, Program } from "../ast.js";
import { lowerBuiltinCalls } from "./auth.js";
import { catches, propagate } from "./errors.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { ATOM, inferType, rustStringLiteral, UNARY, wrap } from "./expr.js";
import { BYTES, I32, STRING, isBytes, isString, ty } from "./types.js";

// Evaluate OS calls in the compiled program, including when cross-compiling.
const os = new Map([
  ["platform", '(match std::env::consts::OS { "windows" => "win32", "macos" => "darwin", other => other }).to_owned()'],
  ["arch", '(match std::env::consts::ARCH { "x86_64" => "x64", "x86" => "ia32", "aarch64" => "arm64", "powerpc64" => "ppc64", "powerpc" => "ppc", other => other }).to_owned()'],
  ["type", '(match std::env::consts::OS { "windows" => "Windows_NT", "macos" => "Darwin", "linux" | "android" => "Linux", "freebsd" => "FreeBSD", "openbsd" => "OpenBSD", "netbsd" => "NetBSD", "solaris" | "illumos" => "SunOS", other => other }).to_owned()'],
  ["endianness", '(if cfg!(target_endian = "little") { "LE" } else { "BE" }).to_owned()'],
  ["homedir", 'std::env::home_dir().expect("home directory").to_string_lossy().into_owned()'],
  ["tmpdir", `{
    let path = std::env::temp_dir();
    let mut text = path.to_string_lossy().into_owned();
    if path.parent().is_some() && text.ends_with(std::path::MAIN_SEPARATOR) { text.pop(); }
    text
}`],
  ["availableParallelism", 'std::thread::available_parallelism().map_or(1, |n| n.get() as i32)'],
]);
export const osEol = '(if cfg!(windows) { "\\r\\n" } else { "\\n" }).to_owned()';

export function lowerOs(program: Program, imp: ImportDecl) {
  lowerBuiltinCalls(program, imp, [...os.keys(), "EOL"], name => "os:" + name, ["EOL"]);
}

export const HASH = ty("crate::RustTsHash");
const algorithms = new Map(["224", "256", "384", "512"].map(bits => ["sha" + bits, "Sha" + bits]));

export function builtinSig(e: CallExpr): FnSig | undefined {
  if (e.callee.kind !== "Identifier") return;
  const name = e.callee.name;
  if (name === "crypto:createHash") return { params: [], ret: HASH };
  if (name.startsWith("os:")) return { params: [], ret: name === "os:availableParallelism" ? I32 : STRING };
}

export function emitBuiltin(e: CallExpr, ctx: Ctx): string | undefined {
  if (e.callee.kind !== "Identifier") return;
  const name = e.callee.name;
  if (name.startsWith("os:")) {
    if (e.awaited || e.typeArgs || e.args.length) fail(name + " expects no arguments and is synchronous", e.pos);
    return os.get(name.slice(3));
  }
  if (name !== "crypto:createHash") return;
  const arg = e.args[0];
  const key = arg?.kind === "Literal" && arg.litKind === "string" ? String(arg.value).toLowerCase().replace(/^sha-/, "sha") : "";
  const hash = algorithms.get(key);
  if (!hash || e.args.length !== 1 || e.awaited || e.typeArgs)
    fail("createHash expects a literal algorithm: sha224, sha256, sha384 or sha512", e.pos);
  ctx.features.add("sha2");
  return "crate::RustTsHash::new(Box::new(::sha2::" + hash + "::default()))";
}

export function emitHash(e: CallExpr, method: string, recv: string, ctx: Ctx): string {
  if (e.awaited || e.typeArgs) fail("hash methods are synchronous and take no type arguments", e.pos);
  const result = (code: string) => catches(e, ctx) ? propagate(code, e, ctx) : code + ".unwrap_or_else(|error| error.uncaught())";
  const [arg, enc] = e.args;
  if (method === "update") {
    if (!arg || e.args.length > 2 || (enc && (enc.kind !== "Literal" || !["utf8", "utf-8"].includes(String(enc.value)))))
      fail("hash.update expects a UTF-8 string or Buffer", e.pos);
    const t = inferType(arg, ctx);
    if (!isString(t) && !isBytes(t)) fail("hash.update expects a UTF-8 string or Buffer", arg.pos);
    const bytes = isBytes(t) ? "&" + wrap(arg, ctx, UNARY) :
      (arg.kind === "Literal" ? rustStringLiteral(String(arg.value)) : wrap(arg, ctx, ATOM)) + ".as_bytes()";
    return result(recv + ".update(" + bytes + ")");
  }
  if (method !== "digest") fail("supported hash methods: update and digest", e.pos);
  const bytes = result(recv + ".digest()");
  if (arg && (e.args.length !== 1 || arg.kind !== "Literal" || !["hex", "base64", "base64url"].includes(String(arg.value))))
    fail("hash.digest expects hex, base64, base64url or no argument", e.pos);
  // Finalization changes the state even when the encoded result is discarded.
  if (ctx.discarded === e) return "let _ = " + bytes;
  if (!arg) return bytes;
  if (arg.value === "hex") {
    ctx.features.add("hex");
    return "::hex::encode(" + bytes + ")";
  }
  ctx.features.add("base64");
  const engine = arg.value === "base64" ? "STANDARD" : "URL_SAFE_NO_PAD";
  return "::base64::Engine::encode(&::base64::engine::general_purpose::" + engine + ", " + bytes + ")";
}

export function hashSig(e: CallExpr, method: string): FnSig {
  return { params: [], ret: method === "update" ? HASH : e.args.length ? STRING : BYTES };
}

// update returns the very same hash, including when assigned to a second local.
// The Option is consumed by digest, so aliases cannot finalize it a second time.
export const hashRuntime = `
use super::error::RustTsError;

fn finalized() -> RustTsError {
    RustTsError::new("Error", "Digest already called".to_owned())
}

#[derive(Clone)]
pub struct RustTsHash(std::sync::Arc<std::sync::Mutex<Option<Box<dyn ::sha2::digest::DynDigest + Send>>>>);

#[allow(dead_code)]
impl RustTsHash {
    pub fn new(state: Box<dyn ::sha2::digest::DynDigest + Send>) -> Self {
        Self(std::sync::Arc::new(std::sync::Mutex::new(Some(state))))
    }

    pub fn update(&self, data: &[u8]) -> Result<Self, RustTsError> {
        self.0.lock().unwrap().as_mut().ok_or_else(finalized)?.update(data);
        Ok(self.clone())
    }

    pub fn digest(&self) -> Result<Vec<u8>, RustTsError> {
        let state = self.0.lock().unwrap().take().ok_or_else(finalized)?;
        Ok(state.finalize().into_vec())
    }
}
`;
