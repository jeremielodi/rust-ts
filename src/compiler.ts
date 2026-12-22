// Compiler entry point: rust-ts source → Rust code.

import { generate, prepare } from "./codegen/stmt.js";
import { parse } from "./parser.js";
import { basename } from "node:path";
import { compileModules } from "./modules.js";
import { fetchRuntime } from "./codegen/fetch.js";
import { expressRuntime } from "./codegen/express.js";

export function compile(source: string, file?: string): string {
  return compileProject(source, file).rust;
}

export function compileProject(source: string, file?: string, options: { entryTestsOnly?: boolean } = {}) {
  const program = parse(source, file);
  if (program.imports?.length || program.namespaces?.length) {
    const project = compileModules(source, file ?? "input.ts", program, options.entryTestsOnly);
    if (project.features.has("fetch")) project.rust += fetchRuntime;
    if (project.features.has("http")) project.rust += expressRuntime;
    return project;
  }
  const testCount = program.body.filter(s => s.kind === "FnDecl" && s.testName).length;
  const ctx = prepare(program);
  let rust = generate(program, { file: file && basename(file) }, ctx);
  if (ctx.features.has("fetch")) rust += fetchRuntime;
  return { rust, files: file ? [file] : [], testCount, program, features: ctx.features };
}
