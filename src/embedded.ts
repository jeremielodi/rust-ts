import type { FnDecl, Program } from "./ast.js";
import { rustName } from "./codegen/context.js";
import { CompileError } from "./diagnostics.js";

interface Embedded {
  entry: FnDecl;
  panic?: FnDecl;
  interrupts: FnDecl[];
}

export function embeddedProgram(program: Program): Embedded | undefined {
  const directives = program.body.flatMap(stmt => (stmt.comments ?? [])
    .filter(c => c.text.startsWith("/**"))
    .flatMap(c => [...c.text.matchAll(/\s@(noStd|entry|panicHandler|interrupt)\b/g)]
      .map(m => ({ stmt, tag: m[1], pos: c.pos }))));
  if (!directives.length) return;
  const markers = directives.filter(d => d.tag === "noStd");
  if (markers.length !== 1 || markers[0]!.stmt !== program.body[0])
    throw new CompileError("place one @noStd on the first declaration", directives[0]!.pos);
  program.noStd = true;
  if (program.imports?.length || program.namespaces?.length || program.reexports?.length)
    throw new CompileError("@noStd requires one standalone module", 0);
  for (const s of program.body) {
    if (!s.kind.endsWith("Decl") || s.kind === "LetDecl" ||
        (s.kind === "FnDecl" && (s.async || s.generator || s.testName || s.name === "main" || s.cAbi)))
      throw new CompileError("@noStd requires synchronous declarations and an @entry function", s.pos);
  }
  let entry: FnDecl | undefined, panic: FnDecl | undefined;
  const interrupts: FnDecl[] = [];
  const seen = new Set<FnDecl>();
  for (const { stmt, tag, pos } of directives) {
    if (tag === "noStd") continue;
    if (stmt.kind !== "FnDecl" || stmt.params.length || stmt.returnType || stmt.typeParams || seen.has(stmt))
      throw new CompileError("@" + tag + " requires a separate zero-argument void function", pos);
    seen.add(stmt);
    if (tag === "entry" && !entry) entry = stmt;
    else if (tag === "panicHandler" && !panic) panic = stmt;
    else if (tag === "interrupt") {
      if (!/^[A-Za-z_]\w*$/.test(stmt.name) || stmt.name === "_start")
        throw new CompileError("invalid interrupt symbol", pos);
      interrupts.push(stmt);
    } else throw new CompileError("duplicate @" + tag, pos);
  }
  if (!entry) throw new CompileError("@noStd requires an @entry function", 0);
  return { entry, panic, interrupts };
}

export function emitEmbedded(rust: string, app: Embedded, features: ReadonlySet<string>): string {
  const code = rust.replace(/"(?:[^"\\]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "");
  if (features.size || /\b(?:println|eprintln|print|eprint|dbg)!|\bstd::(?:fs|io|net|env|time|process|thread|sync|path|collections|arch)::/.test(code))
    throw new CompileError("@noStd cannot use host services or Cargo dependencies", 0);
  const alloc = /\b(?:String|Vec|Box)\b|\b(?:vec|format)!/.test(code)
    ? "extern crate alloc;\n#[allow(unused_imports)]\nuse alloc::{boxed::Box, format, string::{String, ToString}, vec, vec::Vec, borrow::ToOwned};\n" : "";
  const hooks = app.interrupts.map((fn, i) =>
    `#[unsafe(export_name = "${fn.name}")]\npub extern "C" fn rust_ts_irq_${i}() { ${rustName(fn.name)}(); }`).join("\n");
  return `#![no_std]
#![no_main]
extern crate core as std;
${alloc}
${rust}
#[unsafe(no_mangle)]
pub extern "C" fn _start() -> ! {
    ${rustName(app.entry.name)}();
    loop { core::hint::spin_loop(); }
}

#[panic_handler]
fn rust_ts_panic(_: &core::panic::PanicInfo<'_>) -> ! {
    ${app.panic ? rustName(app.panic.name) + "();" : ""}
    loop { core::hint::spin_loop(); }
}
${hooks}
`;
}
