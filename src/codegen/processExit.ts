// The end of the program:
//
//   process.exit(2);        →  std::process::exit(2);
//   process.exitCode = 1;   →  crate::rust_ts_set_exit_code(1);   the program goes on, and ends with 1
//
// process.exit leaves like a throw that nothing catches: it is a ThrowStmt with `exit`, so that
// every analysis knows that the statements after it do not run. An exit code set for later needs
// a main around the one of the program, which ends with it.
import type { AssignExpr, Expr, ThrowStmt } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { emitExpr, inferType } from "./expr.js";
import { isInt, isKnown } from "./types.js";

function code(e: Expr, ctx: Ctx): string {
  const t = inferType(e, ctx);
  if (isKnown(t) && (!isInt(t) || t.name !== "i32")) fail("an exit code is an int", e.pos);
  return emitExpr(e, ctx);
}

export function emitExit(s: ThrowStmt, ctx: Ctx): string {
  if (!ctx.unbound("process")) fail("`process` is a variable here: process.exit is not the one of Node.js", s.pos);
  return `std::process::exit(${s.exit === "code" ? code(s.message, ctx) : "crate::rust_ts_exit_code()"});`;
}

export const isExitCode = (e: Expr, ctx: Ctx): boolean =>
  e.kind === "MemberExpr" && e.property === "exitCode" && e.object.kind === "Identifier" && e.object.name === "process" && ctx.unbound("process");

/** `process.exitCode = 1` */
export function emitExitCode(e: AssignExpr, ctx: Ctx): string | undefined {
  if (!isExitCode(e.target, ctx)) return undefined;
  if (e.op !== "=") fail("process.exitCode is set with =", e.pos, "process.exitCode = 1;");
  return `crate::rust_ts_set_exit_code(${code(e.value, ctx)})`;
}

const SETS = /\bcrate::rust_ts_set_exit_code\b/;

/** The main of a program that sets its exit code: it ends with the code. `all`: with its modules. */
export const endWithCode = (rust: string, all = rust): string => SETS.test(all)
  ? rust.replace(/^fn main\(\) \{$/m, "fn main() {\n    rust_ts_program();\n    std::process::exit(crate::rust_ts_exit_code());\n}\n\nfn rust_ts_program() {") : rust;

export const exitRuntime = (rust: string): string | undefined => /\brust_ts_(?:set_)?exit_code\b/.test(rust) ? `use std::sync::atomic::{AtomicI32, Ordering};

static CODE: AtomicI32 = AtomicI32::new(0);

/// process.exitCode = code
#[allow(dead_code)]
pub fn rust_ts_set_exit_code(code: i32) {
    CODE.store(code, Ordering::Relaxed);
}

/// The code that the program ends with.
pub fn rust_ts_exit_code() -> i32 {
    CODE.load(Ordering::Relaxed)
}` : undefined;
