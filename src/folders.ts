// A whole Node.js folder → a Rust folder with the same tree: `rust-ts build node-app/ -o rust-app/`.
//
//   node-app/server.ts          →  rust-app/server.rs        (a program: no other file imports it)
//   node-app/http/users.ts      →  rust-app/http/users.rs    (#[path = "http/users.rs"] mod users;)
//                                  rust-app/rust_ts/express.rs
//
// The programs of the folder are the files that no other file imports. Each one is compiled
// with its modules in their own files, at the place of their source in the tree; modules
// from packages go in rust-app/packages/. `build` writes the executables next to the programs.

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Program } from "./ast.js";
import type { Features } from "./cargo.js";
import { compileProject } from "./compiler.js";
import { CompileError } from "./diagnostics.js";
import { parse } from "./parser.js";
import { foreignFile, overwriteMessage } from "./outputFiles.js";
import { readTwin, twinSignatures } from "./rustTwins.js";
import type { RuntimeFile } from "./runtimeModules.js";
import { separateRuntimes } from "./runtimeVariants.js";

export interface FolderTools {
  build(rs: string, exe: string, rust: string, native: boolean, dev: boolean, features: Features, files: RuntimeFile[]): void;
  invoke(command: string, args: string[]): number;
}

export interface FolderOptions {
  command: "emit" | "build" | "run";
  input: string;
  output?: string;
  native: boolean;
  dev: boolean;
  programArgs: string[];
}

/** A program of the folder, compiled. */
interface Compiled {
  entry: string;
  rs: string;
  rust: string;
  features: Features;
  /** Runtime and module files, relative to the program. */
  files: RuntimeFile[];
  /** The module files, by their path in the Rust folder. */
  modules: Map<string, RuntimeFile>;
  /** Its stored async functions move between threads. */
  sendsFutures: boolean;
  /** One of its stored functions stays on its thread. */
  keepsLocal: boolean;
}

/** `path` is in `folder` (not the folder itself). */
const inside = (path: string, folder: string) => {
  const rel = relative(folder, path);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
};
const posix = (path: string) => path.split(sep).join("/");
const shown = (path: string) => posix(relative(process.cwd(), path) || ".");

/** The .ts files of the folder, without node_modules, hidden folders, declarations and the Rust folder. */
function sources(dir: string, skip: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name.startsWith(".") || path === skip) continue;
      found.push(...sources(path, skip));
    } else if (entry.isFile() && entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts")) found.push(path);
  }
  return found.sort();
}

/** The file that a relative import names, as modules.ts resolves it. */
function resolveRelative(from: string, spec: string): string | undefined {
  if (!/^\.\.?\//.test(spec)) return undefined;
  const base = resolve(dirname(from), spec);
  const candidates = base.endsWith(".ts") ? [base] : base.endsWith(".js") ? [base.slice(0, -3) + ".ts"]
    : [base + ".ts", join(base, "index.ts")];
  return candidates.find(c => statSync(c, { throwIfNoEntry: false })?.isFile());
}

/** A file that runs something: statements at the top level or a main function, not only declarations or tests. */
function runs(program: Program): boolean {
  const declarations = new Set(["FnDecl", "LetDecl", "InterfaceDecl", "ClassDecl", "EnumDecl", "UnionDecl", "KindDecl"]);
  return program.body.some(s => !declarations.has(s.kind) || (s.kind === "FnDecl" && s.name === "main" && !s.testName));
}

function parsed(path: string): { source: string; program: Program } {
  const source = readFileSync(path, "utf8");
  try {
    // A module with a Rust twin: its signatures only (rustTwins.ts).
    return { source, program: parse(readTwin(path) ? twinSignatures(source, path) : source, path, true) };
  } catch (error) {
    if (error instanceof CompileError) error.location ??= { file: path, source };
    throw error;
  }
}

/** The programs of the folder: the files that run something and that no other file imports. */
export function folderPrograms(input: string, skip = ""): string[] {
  const files = sources(resolve(input), skip && resolve(skip));
  const imported = new Set<string>();
  const programs = new Map<string, Program>();
  for (const file of files) {
    const { program } = parsed(file);
    programs.set(file, program);
    for (const imp of program.imports ?? []) {
      const target = resolveRelative(file, imp.source);
      if (target) imported.add(resolve(target));
    }
  }
  return files.filter(f => !imported.has(f) && runs(programs.get(f)!));
}

/** Where the Rust of a source goes: the same place in the Rust folder, or packages/ for a module outside the folder. */
function rustPath(source: string, input: string, out: string): string {
  if (inside(source, input)) return join(out, relative(input, source).replace(/\.ts$/, ".rs"));
  const parts = source.split(/[\\/]/);
  const at = parts.lastIndexOf("node_modules");
  const tail = at >= 0 ? parts.slice(at + 1) : [basename(source)];
  return join(out, "packages", ...tail).replace(/\.ts$/, ".rs");
}

function compileProgram(entry: string, input: string, out: string, sharedModules = false, sendsFutures = false, keepsLocal = false): Compiled {
  const { source } = parsed(entry);
  const rs = rustPath(entry, input, out);
  const at = (path: string) => posix(relative(dirname(rs), path));
  try {
    const project = compileProject(source, entry, { modulePath: src => at(rustPath(src, input, out)), sharedModules, sendsFutures, keepsLocal });
    const modules = new Map<string, RuntimeFile>();
    const files = [...project.runtime];
    for (const m of project.moduleFiles) {
      const file = { name: m.name, path: at(rustPath(m.source, input, out)), code: m.code };
      modules.set(rustPath(m.source, input, out), file);
      files.push(file);
    }
    return { entry, rs, rust: project.rust, features: project.features, files, modules, sendsFutures: "sendsFutures" in project && project.sendsFutures,
      keepsLocal: "keepsLocal" in project && project.keepsLocal };
  } catch (error) {
    if (error instanceof CompileError) error.location ??= { file: entry, source };
    throw error;
  }
}

const SERDE = /^\s*#\[derive\((serde::\w+(?:, serde::\w+)*)\)\]$/;

/** The two versions of a module with the serde derives of both, or undefined if they differ otherwise. */
export function mergeDerives(a: string, b: string): string | undefined {
  if (a === b) return a;
  const x = a.split("\n"), y = b.split("\n");
  const merged: string[] = [];
  let i = 0, j = 0;
  while (i < x.length || j < y.length) {
    const l = x[i], r = y[j];
    if (l === r) {
      merged.push(l!);
      i++, j++;
      continue;
    }
    const left = l !== undefined ? SERDE.exec(l) : null, right = r !== undefined ? SERDE.exec(r) : null;
    if (left && right) {
      const traits = [...new Set([...left[1]!.split(", "), ...right[1]!.split(", ")])].sort();
      merged.push(l!.replace(left[1]!, traits.join(", ")));
      i++, j++;
    } else if (left) merged.push(x[i++]!);
    else if (right) merged.push(y[j++]!);
    else return undefined;
  }
  return merged.join("\n");
}

/** A module of several programs is not the same Rust for each. */
function differ(compiled: Compiled[]): boolean {
  const seen = new Map<string, string>();
  return compiled.some(program => [...program.modules].some(([path, { code }]) => {
    const other = seen.get(path);
    seen.set(path, other ?? code);
    return other !== undefined && mergeDerives(other, code) === undefined;
  }));
}

/** Compiles the folder into the Rust folder, then builds or runs its programs. */
export function compileFolder(options: FolderOptions, tools: FolderTools): void {
  const input = resolve(options.input);
  const out = resolve(options.output ?? input.replace(/[\\/]+$/, "") + "-rust");
  if (out === input) throw new Error("the Rust folder must differ from the Node.js folder");
  if (inside(input, out))
    throw new Error("the Rust folder must not contain the Node.js folder: " + shown(out));
  if (existsSync(out) && !statSync(out).isDirectory()) throw new Error("the Rust output must be a folder: " + shown(out));

  const programs = folderPrograms(input, out);
  if (!programs.length)
    throw new Error("no program in " + shown(input) + ": a program is a file that no other file imports, with code at the top level or a main function");
  if (options.command === "run" && programs.length > 1)
    throw new Error(`the folder has ${programs.length} programs (${programs.map(p => posix(relative(input, p))).join(", ")}): run one of them with rust-ts run <file.ts>`);

  // Several programs may share a module: it must compile to the same Rust for each, but
  // for the serde derives that one of them needs (a struct sent as JSON by the server).
  let compiled = programs.map(entry => compileProgram(entry, input, out));
  // `enum AnyStore` lists the classes of one program, and `impl Shape` depends on its calls
  // (closedTraits.ts, exportedImpl.ts): the shared modules are then written without them.
  if (differ(compiled)) {
    const sends = compiled.some(program => program.sendsFutures), local = compiled.some(program => program.keepsLocal);
    compiled = programs.map(entry => compileProgram(entry, input, out, true, sends, local));
  }
  const shared = new Map<string, { code: string; by: string }>();
  for (const program of compiled) {
    for (const [path, file] of program.modules) {
      const previous = shared.get(path);
      const code = previous ? mergeDerives(previous.code, file.code) : file.code;
      if (code === undefined)
        throw new Error(`${shown(path)} differs for ${posix(relative(input, previous!.by))} and ${posix(relative(input, program.entry))}: build these programs one by one with rust-ts build <file.ts>`);
      shared.set(path, { code, by: previous?.by ?? program.entry });
    }
  }
  for (const program of compiled) {
    for (const [path, file] of program.modules) {
      const code = shared.get(path)!.code;
      if (code === file.code) continue;
      file.code = code;
      // The derives of another program need serde.
      program.features = new Set([...program.features, "serde"]);
    }
  }

  separateRuntimes(compiled);

  const foreign = foreignFile(compiled.flatMap(p => [p.rs, ...p.files.map(f => join(dirname(p.rs), ...f.path.split("/")))]));
  if (foreign) throw new Error(overwriteMessage(shown(foreign)));

  const outputs: string[] = [];
  for (const program of compiled) {
    mkdirSync(dirname(program.rs), { recursive: true });
    writeFileSync(program.rs, program.rust);
    outputs.push(program.rs);
    for (const f of program.files) {
      const path = join(dirname(program.rs), ...f.path.split("/"));
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, f.code);
      if (!outputs.includes(path)) outputs.push(path);
    }
  }
  const tree = outputs.map(p => posix(relative(out, p))).sort().join(", ");
  if (options.command === "emit") {
    console.log(`rust-ts: ${shown(input)} → ${shown(out)} (${tree})`);
    return;
  }
  const executables: string[] = [];
  for (const program of compiled) {
    const exe = program.rs.slice(0, -3) + (process.platform === "win32" ? ".exe" : "");
    tools.build(program.rs, exe, program.rust, options.native, options.dev, program.features, program.files);
    executables.push(exe);
  }
  if (options.command === "run") {
    process.exitCode = tools.invoke(executables[0]!, options.programArgs);
    return;
  }
  console.log(`rust-ts: ${shown(input)} → ${shown(out)} (${tree}; ${executables.map(e => posix(relative(out, e))).join(", ")})`);
}
