// Compiler entry point: rust-ts source → Rust code.

import { generate, prepare } from "./codegen/stmt.js";
import { parse } from "./parser.js";
import { basename } from "node:path";
import { compileModules } from "./modules.js";
import { inlineRuntime, linkRuntime, runtimeFiles } from "./runtimeModules.js";
import { requireApplication } from "./codegen/expressMiddleware.js";

/** The program as one Rust file: the runtime modules it needs are inline. */
export function compile(source: string, file?: string): string {
  const project = compileProject(source, file);
  return inlineRuntime(project.rust, project.runtime);
}

/** The program (`rust`) and the runtime modules it declares, to write in rust_ts/ next to it. */
export function compileProject(source: string, file?: string,
  options: { entryTestsOnly?: boolean; modulePath?: (source: string) => string } = {}) {
  const program = parse(source, file, true);
  if (program.imports?.length || program.namespaces?.length) {
    const project = compileModules(source, file ?? "input.ts", program, options.entryTestsOnly, options.modulePath);
    // The modules in their own files (folders.ts) use the runtime as the entry does.
    const all = [project.rust, ...project.moduleFiles.map(m => m.code)].join("\n");
    const runtime = runtimeFiles(project.features, project.ordered, all);
    // The entry imports the runtime names it uses, and those the modules reach through it
    // (`crate::rust_ts_json_parse`); the modules import the others themselves.
    const reached = [...all.matchAll(/crate::(\w+)/g)].map(m => m[1]).join(" ");
    return { ...project, rust: linkRuntime(project.rust, runtime, project.root + "\n" + reached), runtime };
  }
  const testCount = program.body.filter(s => s.kind === "FnDecl" && s.testName).length;
  requireApplication(program);
  const ctx = prepare(program);
  const rust = generate(program, { file: file && basename(file) }, ctx);
  const runtime = runtimeFiles(ctx.features, ctx.iterated, rust);
  return { rust: linkRuntime(rust, runtime), runtime, files: file ? [file] : [], testCount, program, features: ctx.features, moduleFiles: [] };
}
