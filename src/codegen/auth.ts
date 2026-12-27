import type { CallExpr, Expr, ImportDecl, Program } from "../ast.js";
import type { Features } from "../cargo.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { catches, propagate } from "./errors.js";
import { checkFieldValue, emitExpr, inferType, jsonLiteral, requireJsonType, UNARY, wrap } from "./expr.js";
import { BOOL, STRING, UNKNOWN, isInt, isKnown, renderType, type Ty } from "./types.js";

const methods = new Map([
  ["crypto", ["randomUUID", "createHash"]], ["node:crypto", ["randomUUID", "createHash"]], ["uuid", ["v4"]],
  ["jsonwebtoken", ["sign", "verify"]], ["bcrypt", ["hash", "compare", "hashSync", "compareSync"]],
]);
export const authPackages = new Set(methods.keys());

export function lowerAuth(program: Program, imp: ImportDecl): void {
  lowerBuiltinCalls(program, imp, methods.get(imp.source)!, name =>
    name === "createHash" ? "crypto:createHash" : "auth:" + (name === "v4" || name === "randomUUID" ? "uuid" : name));
}

export function lowerBuiltinCalls(program: Program, imp: ImportDecl, allowed: string[], internal: (name: string) => string,
  constants: readonly string[] = []): void {
  const imports = new Map(imp.bindings.filter(b => !b.typeOnly).map(b => [b.local, b.name]));
  function check(name: string, pos: number) {
    if (!allowed.includes(name)) fail("unsupported " + imp.source + " function: " + name, pos, "supported: " + allowed.join(", "));
  }
  for (const b of imp.bindings) if (!b.typeOnly && b.name !== "default") check(b.name, b.pos);
  function visit(node: unknown, scope = imports): void {
    if (!node || typeof node !== "object") return;
    const block = node as { kind?: string; params?: { name: string }[]; body?: Program["body"] };
    const locals = block.kind === "Block" ? block.body?.filter(s => s.kind === "LetDecl") : block.params;
    if (Array.isArray(locals) && locals.some(p => scope.has(p.name))) {
      scope = new Map(scope);
      for (const p of locals) scope.delete(p.name);
    }
    const e = node as Expr;
    if (constants.length) {
      const key = e.kind === "Identifier" ? scope.get(e.name)
        : e.kind === "MemberExpr" && e.object.kind === "Identifier" && scope.get(e.object.name) === "default" ? e.property : undefined;
      if (key && constants.includes(key)) {
        Object.assign(e, { kind: "Identifier", name: internal(key), object: undefined, property: undefined });
        return;
      }
    }
    if (e.kind === "CallExpr") {
      const c = e.callee;
      const name = c.kind === "Identifier" ? scope.get(c.name)
        : c.kind === "MemberExpr" && c.object.kind === "Identifier" && scope.get(c.object.name) === "default" ? c.property : undefined;
      if (name) {
        check(name, c.pos);
        if (constants.includes(name)) fail(name + " is a constant", c.pos);
        e.callee = { kind: "Identifier", name: internal(name), pos: c.pos };
      }
    }
    if (e.kind === "Identifier" && scope.has(e.name)) fail("call " + e.name + " directly", e.pos);
    for (const value of Object.values(node)) visit(value, scope);
  }
  visit(program.body);
}

function operation(e: CallExpr, ctx: Ctx): string | undefined {
  const c = e.callee;
  if (c.kind === "MemberExpr" && c.property === "randomUUID" && c.object.kind === "Identifier" &&
      c.object.name === "crypto" && ctx.unbound("crypto")) return "uuid";
  return e.callee.kind === "Identifier" && e.callee.name.startsWith("auth:") ? e.callee.name.slice(5) : undefined;
}

export function authSig(e: CallExpr, ctx: Ctx): FnSig | undefined {
  const name = operation(e, ctx);
  if (!name) return;
  return { params: [], async: name === "hash" || name === "compare",
    ret: name.startsWith("compare") ? BOOL : name === "verify" ? UNKNOWN : STRING };
}

function lifetime(value: Expr): number {
  if (value.kind === "Literal") {
    let seconds = Number.NaN;
    if (typeof value.value === "number") seconds = value.value;
    if (typeof value.value === "string") {
      const m = /^(\d+)(s|m|h|d|w)$/.exec(value.value);
      if (m) seconds = Number(m[1]) * [1, 60, 3600, 86400, 604800]["smhdw".indexOf(m[2]!)]!;
    }
    if (Number.isSafeInteger(seconds) && seconds >= 0) return seconds;
  }
  return fail("expiresIn expects integer seconds or a duration such as '15m', '1h' or '7d'", value.pos);
}

export function emitAuth(e: CallExpr, ctx: Ctx, expected?: Ty): string | undefined {
  const name = operation(e, ctx);
  if (!name) return;
  const async = name === "hash" || name === "compare";
  if (async && (!e.awaited || !ctx.inAsync)) fail("await bcrypt." + name + " in an async function", e.pos);
  if (!async && e.awaited) fail(name + " is synchronous", e.pos);
  if (e.typeArgs?.length) fail("type arguments are not supported here", e.pos);
  if (name === "uuid") {
    if (e.args.length) fail("UUID v4 generation takes no arguments", e.pos);
    ctx.features.add("uuid");
    return "::uuid::Uuid::new_v4().to_string()";
  }
  const [first, second, options] = e.args;
  if (!first || !second || e.args.length > 3) fail("expected two arguments and optional JWT options", e.pos);
  const text = (v: Expr) => {
    checkFieldValue(v, STRING, name, ctx);
    return "&" + wrap(v, ctx, UNARY);
  };
  let code: string;
  if (name === "sign" || name === "verify") {
    ctx.features.add("jwt");
    ctx.features.add("json");
    let expiry = "None";
    if (options && options.kind !== "ObjectExpr") fail("expected literal JWT options", options.pos);
    for (const { name: key, value } of options?.fields ?? []) {
      if (name === "sign" && key === "expiresIn") expiry = "Some(" + lifetime(value) + ")";
      else if (name === "sign" && key === "algorithm" && value.kind === "Literal" && value.value === "HS256") continue;
      else if (name === "verify" && key === "algorithms" && value.kind === "ArrayExpr" && value.items.length === 1 &&
          value.items[0]!.value.kind === "Literal" && value.items[0]!.value.value === "HS256") continue;
      else fail("unsupported JWT option " + key + " (only HS256 is supported)", value.pos);
    }
    if (name === "sign") {
      if (first.kind !== "ObjectExpr" && !ctx.types.has(inferType(first, ctx).name)) fail("jwt.sign expects an object payload", first.pos);
      code = "crate::rust_ts_sign(serde_json::json!(" + jsonLiteral(first, ctx) + "), " + text(second) + ", " + expiry + ")";
    } else {
      if (!expected || !isKnown(expected) || !ctx.types.has(expected.name)) fail("jwt.verify needs a local interface", e.pos, "jwt.verify(token, secret) as Claims");
      requireJsonType(expected, ctx, e.pos, "jwt.verify");
      code = "crate::rust_ts_verify::<" + renderType(expected, ctx.uses) + ">(" + text(first) + ", " + text(second) + ")";
    }
  } else {
    if (options) fail("bcrypt callbacks are not supported", options.pos);
    ctx.features.add("bcrypt");
    const hash = name.startsWith("hash");
    if (hash && !isInt(inferType(second, ctx))) fail("bcrypt cost must be an integer", second.pos);
    if (hash && second.kind === "Literal" && (Number(second.value) < 4 || Number(second.value) > 31))
      fail("bcrypt cost must be between 4 and 31", second.pos);
    code = "crate::rust_ts_bcrypt_" + (hash ? "hash" : "compare") + (async ? "_async" : "") +
      "(" + text(first) + ", " + (hash ? "(" + emitExpr(second, ctx) + ") as i64" : text(second)) + ")" + (async ? ".await" : "");
  }
  return catches(e, ctx) ? propagate(code, e, ctx) : code + ".unwrap_or_else(|error| error.uncaught())";
}

export function authRuntime(features: Features): string | undefined {
  if (!features.has("jwt") && !features.has("bcrypt")) return;
  return "use super::error::RustTsError;\n" + (features.has("jwt") ? jwt : "") +
    (features.has("bcrypt") ? bcrypt + (features.has("rt") || features.has("http") ? bcryptAsync : "") : "");
}

const jwt = `
fn jwt_error(message: &str) -> RustTsError {
    let name = if message == "jwt expired" { "TokenExpiredError" } else { "JsonWebTokenError" };
    RustTsError::new(name, message.to_owned())
}

#[allow(dead_code)]
pub fn rust_ts_sign(mut claims: serde_json::Value, secret: &str, ttl: Option<u64>) -> Result<String, RustTsError> {
    use jsonwebtoken::{encode, Algorithm, EncodingKey, Header};
    if secret.is_empty() { return Err(jwt_error("secretOrPrivateKey must have a value")); }
    let data = claims.as_object_mut().ok_or_else(|| jwt_error("expected an object payload"))?;
    let iat = data.entry("iat").or_insert_with(|| jsonwebtoken::get_current_timestamp().into())
        .as_u64().ok_or_else(|| jwt_error("invalid iat"))?;
    if let Some(seconds) = ttl {
        if data.contains_key("exp") { return Err(jwt_error("expiresIn conflicts with exp")); }
        data.insert("exp".into(), iat.checked_add(seconds).ok_or_else(|| jwt_error("invalid expiresIn"))?.into());
    }
    encode(&Header::new(Algorithm::HS256), &claims, &EncodingKey::from_secret(secret.as_bytes()))
        .map_err(|_| jwt_error("could not sign token"))
}

#[allow(dead_code)]
pub fn rust_ts_verify<T: serde::de::DeserializeOwned>(token: &str, secret: &str) -> Result<T, RustTsError> {
    use jsonwebtoken::{decode, Algorithm, DecodingKey, Validation, errors::ErrorKind};
    if secret.is_empty() { return Err(jwt_error("secret or public key must be provided")); }
    let mut rules = Validation::new(Algorithm::HS256);
    rules.leeway = 0;
    rules.validate_nbf = true;
    // node-jsonwebtoken permits tokens without expiry, but validates exp when present.
    rules.required_spec_claims.remove("exp");
    let data = decode::<serde_json::Value>(token, &DecodingKey::from_secret(secret.as_bytes()), &rules)
        .map_err(|e| match e.kind() {
            ErrorKind::ExpiredSignature => jwt_error("jwt expired"),
            ErrorKind::InvalidSignature => jwt_error("invalid signature"),
            ErrorKind::ImmatureSignature => RustTsError::new("NotBeforeError", "jwt not active".into()),
            _ => jwt_error("invalid token"),
        })?;
    let now = jsonwebtoken::get_current_timestamp();
    if let Some(exp) = data.claims.get("exp") {
        if exp.as_u64().ok_or_else(|| jwt_error("invalid exp value"))? <= now { return Err(jwt_error("jwt expired")); }
    }
    if let Some(nbf) = data.claims.get("nbf") {
        if nbf.as_u64().ok_or_else(|| jwt_error("invalid nbf value"))? > now {
            return Err(RustTsError::new("NotBeforeError", "jwt not active".into()));
        }
    }
    serde_json::from_value(data.claims).map_err(|_| jwt_error("invalid claims"))
}
`;

const bcrypt = `
#[allow(dead_code)]
pub fn rust_ts_bcrypt_hash(password: &str, cost: i64) -> Result<String, RustTsError> {
    if !(4..=31).contains(&cost) { return Err(RustTsError::new("Error", "invalid bcrypt cost".into())); }
    bcrypt::hash(password, cost as u32).map_err(|_| RustTsError::new("Error", "bcrypt hash failed".into()))
}

#[allow(dead_code)]
pub fn rust_ts_bcrypt_compare(password: &str, hash: &str) -> Result<bool, RustTsError> {
    Ok(bcrypt::verify(password, hash).unwrap_or(false))
}

`;

const bcryptAsync = `
#[allow(dead_code)]
pub async fn rust_ts_bcrypt_hash_async(password: &str, cost: i64) -> Result<String, RustTsError> {
    let password = password.to_owned();
    tokio::task::spawn_blocking(move || rust_ts_bcrypt_hash(&password, cost)).await
        .map_err(|_| RustTsError::new("Error", "bcrypt worker failed".into()))?
}

#[allow(dead_code)]
pub async fn rust_ts_bcrypt_compare_async(password: &str, hash: &str) -> Result<bool, RustTsError> {
    let (password, hash) = (password.to_owned(), hash.to_owned());
    tokio::task::spawn_blocking(move || rust_ts_bcrypt_compare(&password, &hash)).await
        .map_err(|_| RustTsError::new("Error", "bcrypt worker failed".into()))?
}
`;
