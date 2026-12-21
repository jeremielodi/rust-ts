// Compiler entry point: rust-ts source → Rust code.

import { generate } from "./codegen/stmt.js";
import { parse } from "./parser.js";
import { basename } from "node:path";
import { compileModules } from "./modules.js";

export function compile(source: string, file?: string): string {
  return compileProject(source, file).rust;
}

export function compileProject(source: string, file?: string, options: { entryTestsOnly?: boolean } = {}) {
  const program = parse(source, file);
  if (program.imports?.length) return compileModules(source, file ?? "input.ts", program, options.entryTestsOnly);
  const testCount = program.body.filter(s => s.kind === "FnDecl" && s.testName).length;
  return { rust: generate(program, { file: file && basename(file) }), files: file ? [file] : [], testCount };
}
