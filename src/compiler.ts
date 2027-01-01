// Compiler entry point: rust-ts source → Rust code.

import { generate, prepare } from "./codegen/stmt.js";
import { parse } from "./parser.js";
import { CompileError } from "./diagnostics.js";
import { allocator, counter } from "./allocations.js";
import { embeddedProgram, emitEmbedded } from "./embedded.js";
import { basename } from "node:path";
import { shareInterfaces } from "./codegen/sharedInterfaces.js";
import { compileModules } from "./modules.js";
import { inlineRuntime, linkRuntime, runtimeFiles } from "./runtimeModules.js";
import { withoutErrorLines } from "./codegen/errorFields.js";
import { keepServing } from "./codegen/expressCaught.js";
import { endWithCode } from "./codegen/processExit.js";
import { withRustNames } from "./rustNames.js";
import { requireApplication } from "./codegen/expressMiddleware.js";

/** The program as one Rust file: the runtime modules it needs are inline. */
export function compile(source: string, file?: string): string {
  const project = compileProject(source, file);
  return inlineRuntime(project.rust, project.runtime);
}

interface ProjectOptions { entryTestsOnly?: boolean; modulePath?: (source: string) => string; cLibrary?: boolean; sharedModules?: boolean; sendsFutures?: boolean; keepsLocal?: boolean }

/** The program (`rust`) and the runtime modules it declares, to write in rust_ts/ next to it. */
export function compileProject(source: string, file?: string, options: ProjectOptions = {}) {
  return withRustNames(() => compileOnce(source, file, options), p => [p.rust, ...p.moduleFiles.map(m => m.code)].join("\n"));
}

function compileOnce(source: string, file: string | undefined, options: ProjectOptions) {
  const program = parse(source, file, true);
  const embedded = embeddedProgram(program);
  const heap = allocator(program);
  if (heap && (program.imports?.length || program.namespaces?.length))
    throw new CompileError("@globalAllocator requires a standalone module", 0);
  if (embedded && options.cLibrary) throw new CompileError("@noStd cannot be combined with a C library build", 0);
  if (options.cLibrary) {
    if (program.imports?.length || program.namespaces?.length)
      throw new CompileError("C libraries currently require a single module", 0);
    const invalid = program.body.find(s => !s.kind.endsWith("Decl") || s.kind === "LetDecl" ||
      (s.kind === "FnDecl" && (s.name === "main" || s.testName)));
    if (invalid) throw new CompileError("C libraries require declarations without top-level execution", invalid.pos);
    if (!program.body.some(s => s.kind === "FnDecl" && s.cAbi === "export"))
      throw new CompileError('C libraries require an @extern("C") export function', 0);
  }
  if (program.imports?.length || program.namespaces?.length) {
    const project = compileModules(source, file ?? "input.ts", program, options.entryTestsOnly, options.modulePath, options.sharedModules, options.sendsFutures, options.keepsLocal);
    // The modules in their own files (folders.ts) use the runtime as the entry does.
    project.rust = endWithCode(project.rust, [project.rust, ...project.moduleFiles.map(m => m.code)].join("\n"));
    project.rust = keepServing(project.rust, project.features);
    for (const m of project.moduleFiles) m.code = keepServing(m.code, project.features);
    const all = [project.rust, ...project.moduleFiles.map(m => m.code)].join("\n");
    const runtime = runtimeFiles(project.features, project.ordered, all);
    // The entry imports the runtime names it uses, and those the modules reach through it
    // (`crate::rust_ts_json_parse`); the modules import the others themselves.
    const reached = [...withoutErrorLines(all).matchAll(/crate::(\w+)/g)].map(m => m[1]).join(" ");
    return { ...project, rust: linkRuntime(project.rust, runtime, project.root + "\n" + reached), runtime };
  }
  const testCount = program.body.filter(s => s.kind === "FnDecl" && s.testName).length;
  requireApplication(program);
  const ctx = prepare(program);
  shareInterfaces([{ program, ctx }]);
  ctx.countingAllocator = heap === counter;
  ctx.plainDoubles = !!embedded;
  let rust = generate(program, { file: file && basename(file), library: options.cLibrary || !!embedded }, ctx);
  if (heap) rust += "\n" + heap + "\n";
  if (embedded) rust = emitEmbedded(rust, embedded, ctx.features);
  rust = keepServing(endWithCode(rust), ctx.features);
  const runtime = runtimeFiles(ctx.features, ctx.iterated, rust);
  return { rust: linkRuntime(rust, runtime), runtime, files: file ? [file] : [], testCount, program, features: ctx.features, moduleFiles: [] };
}
