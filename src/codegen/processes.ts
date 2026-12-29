import type { CallExpr } from "../ast.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { checkFieldValue, emitOwned, inferType } from "./expr.js";
import { BOOL, I32, STRING, isInt, ty } from "./types.js";
import { delayCode } from "./promises.js";

export function emitSignalWait(e: CallExpr, ctx: Ctx): string {
  const [signal, delay] = e.args;
  if (!e.awaited || !ctx.inAsync || e.typeArgs || e.args.length !== 2 || !delay)
    fail("expected await waitForSignal(signal, timeoutMs) in an async function", e.pos);
  if (signal?.kind !== "Literal" || signal.litKind !== "string" ||
      !["SIGINT", "SIGTERM", "SIGBREAK"].includes(String(signal.value)))
    fail('expected "SIGINT", "SIGTERM" (Unix) or "SIGBREAK" (Windows)', e.pos);
  if (!isInt(inferType(delay, ctx))) fail("signal timeout must be an integer in milliseconds", delay.pos);
  ctx.features.add("rt");
  ctx.features.add("time");
  ctx.features.add("signal");
  const duration = delayCode(delay, ctx, 0);
  if (signal.value === "SIGINT")
    return `tokio::time::timeout(${duration}, tokio::signal::ctrl_c()).await.map(|r| r.expect("cannot listen for SIGINT")).is_ok()`;
  const unix = signal.value === "SIGTERM";
  const platform = unix ? "unix" : "windows";
  const stream = unix ? "tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())"
    : "tokio::signal::windows::ctrl_break()";
  return `{ #[cfg(not(${platform}))] compile_error!("${signal.value} requires ${platform}"); #[cfg(${platform})] {
      let duration = ${duration};
      let mut listener = ${stream}.expect("cannot listen for ${signal.value}");
      matches!(tokio::time::timeout(duration, listener.recv()).await, Ok(Some(())))
  } }`;
}

export const processSig: FnSig = {
  params: [
    { name: "program", ty: STRING, mode: "owned" },
    { name: "args", ty: ty("Vec", STRING), mode: "owned" },
    { name: "input", ty: STRING, mode: "owned" },
  ],
  ret: ty("RustTsProcessOutput"),
};

export function processField(name: string, pos: number) {
  if (name === "status") return I32;
  if (name === "ok") return BOOL;
  if (["stdout", "stderr", "error"].includes(name)) return STRING;
  fail("unknown process output field " + name, pos);
}

export function emitProcess(e: CallExpr, ctx: Ctx): string {
  if (e.awaited || e.typeArgs || e.args.length < 1 || e.args.length > 3)
    fail("expected runProcess(program, args?, input?)", e.pos);
  ctx.uses.add(processRuntime);
  ctx.uses.add(processOutput);
  const values = processSig.params.map((p, i) => {
    const arg = e.args[i];
    if (!arg) return i === 1 ? "Vec::new()" : "String::new()";
    checkFieldValue(arg, p.ty, p.name, ctx);
    return emitOwned(arg, ctx, p.ty);
  });
  return "rust_ts_run_process(" + values.join(", ") + ")";
}

export const processOutput = `
#[derive(Clone, Debug)]
#[allow(dead_code)]
pub struct RustTsProcessOutput {
    status: i32,
    ok: bool,
    stdout: String,
    stderr: String,
    error: String,
}`;

const processRuntime = `
fn rust_ts_run_process(program: String, args: Vec<String>, input: String) -> RustTsProcessOutput {
    use std::io::{self, Write};
    use std::process::{Command, Stdio};
    let result = (|| -> io::Result<_> {
        let mut child = Command::new(program).args(args)
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn()?;
        if input.is_empty() { return child.wait_with_output(); }
        let mut stdin = child.stdin.take().unwrap();
        // Drain both output pipes while writing. Drop stdin when the writer finishes.
        std::thread::scope(|scope| {
            let writer = scope.spawn(move || stdin.write_all(input.as_bytes()));
            let output = child.wait_with_output()?;
            if let Err(err) = writer.join().unwrap() {
                if err.kind() != io::ErrorKind::BrokenPipe { return Err(err); }
            }
            Ok(output)
        })
    })();
    match result {
        Ok(out) => RustTsProcessOutput {
            status: out.status.code().unwrap_or(-1), ok: out.status.success(),
            stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&out.stderr).into_owned(), error: String::new(),
        },
        Err(err) => RustTsProcessOutput {
            status: -1, ok: false, stdout: String::new(), stderr: String::new(), error: err.to_string(),
        },
    }
}`;
