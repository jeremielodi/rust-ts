// process.env: the variables of the environment, read one at a time as `string | undefined`.
//   process.env.PORT || "3000"      → match crate::rust_ts_env("PORT") { Some(value) if !value.is_empty() => value, _ => String::from("3000") }
//   process.env[name]               → crate::rust_ts_env(name)
//   process.env.NODE_ENV = "test"   → crate::rust_ts_set_env("NODE_ENV", String::from("test"))
// The runtime (`rust_ts/env.rs`) keeps the variables that the program or dotenv set over the
// environment of the process, which it does not modify: the program reads them all the same,
// in every thread. On Windows the names ignore case, as in Node.js.

import type { AssignExpr, Expr } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { emitOwned, inferType } from "./expr.js";
import { regexText } from "./regex.js";
import { isKnown, isString, renderType, STRING, ty, type Ty } from "./types.js";
import { dotenvRuntime } from "./dotenv.js";

const OPTIONAL_STRING = ty("Option", STRING);

/** `process.env` itself. */
function isEnv(e: Expr, ctx: Ctx): boolean {
  return e.kind === "MemberExpr" && e.property === "env" && e.object.kind === "Identifier" && e.object.name === "process" && ctx.unbound("process");
}

/** The name of `process.env.NAME` or `process.env[name]`. */
function variable(e: Expr, ctx: Ctx): { name: string } | { index: Expr } | undefined {
  if (e.kind === "MemberExpr" && isEnv(e.object, ctx)) return { name: e.property };
  if (e.kind === "IndexExpr" && isEnv(e.object, ctx)) {
    if (e.index.kind === "Literal" && e.index.litKind === "string") return { name: String(e.index.value) };
    const t = inferType(e.index, ctx);
    if (isKnown(t) && !isString(t)) fail(`the name of an environment variable is a string, not \`${renderType(t)}\``, e.index.pos);
    return { index: e.index };
  }
  return undefined;
}

function nameCode(v: { name: string } | { index: Expr }, ctx: Ctx): string {
  return "name" in v ? JSON.stringify(v.name) : regexText(v.index, ctx);
}

/** `process.env.NAME` or `process.env[name]`, read from the syntax alone (express.ts). */
export function readsEnv(e: Expr): boolean {
  const env = (x: Expr) => x.kind === "MemberExpr" && x.property === "env" && x.object.kind === "Identifier" && x.object.name === "process";
  return (e.kind === "MemberExpr" || e.kind === "IndexExpr") && env(e.object);
}

/** The type of a read of process.env. `process.env` alone has a type of its own, refused where it is emitted. */
export function envType(e: Expr, ctx: Ctx): Ty | undefined {
  if (isEnv(e, ctx)) return ty("process.env");
  return variable(e, ctx) ? OPTIONAL_STRING : undefined;
}

export function emitEnvRead(e: Expr, ctx: Ctx): string | undefined {
  if (isEnv(e, ctx)) fail("process.env is read one variable at a time", e.pos, "process.env.PORT or process.env[name]");
  const v = variable(e, ctx);
  return v ? `crate::rust_ts_env(${nameCode(v, ctx)})` : undefined;
}

/** `process.env.NAME = text`. */
export function emitEnvWrite(e: AssignExpr, ctx: Ctx): string | undefined {
  const v = variable(e.target, ctx);
  if (!v) return undefined;
  if (e.op !== "=") fail(`\`${e.op}\` on an environment variable is not supported`, e.pos, "process.env.NAME = text");
  const t = inferType(e.value, ctx);
  // Node.js would store the text of any value: undefined becomes "undefined".
  if (isKnown(t) && !isString(t))
    fail(`an environment variable holds a string, not \`${renderType(t)}\``, e.value.pos, t.name === "Option" ? "give a default: process.env.NAME = value ?? \"\"" : "use a template: `${value}`");
  return `crate::rust_ts_set_env(${nameCode(v, ctx)}, ${emitOwned(e.value, ctx, STRING)})`;
}

const ENV_RUNTIME = String.raw`
use std::collections::HashMap;
use std::sync::{LazyLock, RwLock};

// The variables that the program or dotenv set, over the environment of the process.
static RUST_TS_ENV: LazyLock<RwLock<HashMap<String, String>>> = LazyLock::new(|| RwLock::new(HashMap::new()));

/// Windows compares the names of variables without case, as Node.js does there.
fn env_key(name: &str) -> String {
    if cfg!(windows) { name.to_uppercase() } else { name.to_string() }
}

/// ${"`process.env[name]`"}: the value set by the program, otherwise the one of the process.
#[allow(dead_code)]
pub fn rust_ts_env(name: &str) -> Option<String> {
    {
        let set = RUST_TS_ENV.read().unwrap();
        if !set.is_empty() {
            if let Some(value) = set.get(&env_key(name)) { return Some(value.clone()); }
        }
    }
    if name.is_empty() || name.contains(['=', '\0']) { return None; }
    std::env::var_os(name).map(|value| value.to_string_lossy().into_owned())
}

/// ${"`process.env[name] = value`"}.
#[allow(dead_code)]
pub fn rust_ts_set_env(name: &str, value: String) {
    RUST_TS_ENV.write().unwrap().insert(env_key(name), value);
}
`;

/** `rust_ts/env.rs`, when the program reads the environment or loads a .env file. */
export function envRuntime(rust: string): string | undefined {
  if (!/\brust_ts_(env|set_env|dotenv)\b/.test(rust)) return undefined;
  return ENV_RUNTIME + (/\brust_ts_dotenv\b/.test(rust) ? dotenvRuntime : "");
}
