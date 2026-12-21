// Resolve relative imports once and keep a distinct symbol table per source file.
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { ImportDecl, Program } from "./ast.js";
import { applyComments } from "./codegen/comments.js";
import { Ctx, fail, rustName } from "./codegen/context.js";
import { generate, prepare } from "./codegen/stmt.js";
import { CompileError } from "./diagnostics.js";
import { parse } from "./parser.js";

interface Unit {
  path: string;
  source: string;
  program: Program;
  name: string;
  ctx: Ctx;
  deps: Unit[];
}

function atSource<T>(unit: Unit, action: () => T): T {
  try {
    return action();
  } catch (error) {
    if (error instanceof CompileError) error.location ??= { file: unit.path, source: unit.source };
    throw error;
  }
}

function resolveLocal(file: string, imp: ImportDecl): string {
  const spec = imp.source;
  if (!/^\.\.?\//.test(spec) || /[\0\r\n]/.test(spec))
    fail("only relative module paths are supported: " + spec, imp.pos, 'use "./math" or "../math"');
  const base = resolve(dirname(file), spec);
  const candidates = base.endsWith(".ts") ? [base] : base.endsWith(".js") ? [base.slice(0, -3) + ".ts"]
    : [base + ".ts", join(base, "index.ts")];
  for (const candidate of candidates) {
    if (statSync(candidate, { throwIfNoEntry: false })?.isFile()) return realpathSync(candidate);
  }
  return fail("cannot find module " + spec, imp.pos, "looked for " + candidates.join(" and "));
}

function bindImports(ctx: Ctx, dep: Unit, imp: ImportDecl): void {
  const lines: string[] = [];
  applyComments(lines, imp.comments);
  for (const b of imp.bindings) {
    const decl = dep.program.body.find(s => "exported" in s && s.exported && s.name === b.name);
    if (!decl) fail(`${imp.source} does not export ${b.name}`, b.pos, "add export to its declaration");
    if (ctx.fns.has(b.local) || ctx.types.has(b.local)) fail("duplicate import " + b.local, b.pos);
    let name = b.name;
    let local = b.local;
    if (decl.kind === "FnDecl") {
      if (b.typeOnly) fail("a function cannot be imported as a type", b.pos);
      ctx.fns.set(local, dep.ctx.fns.get(name)!);
      name = rustName(name);
      local = rustName(local);
    } else {
      if (local !== name) fail("type aliases in imports are not supported", b.pos, "import " + name + " under its original name");
      ctx.types.set(local, dep.ctx.types.get(name)!);
      ctx.importedTypes.add(local);
      if (b.typeOnly) ctx.typeOnly.add(local);
    }
    lines.push(`use crate::${dep.name}::${name}${name === local ? "" : " as " + local};`);
  }
  ctx.uses.add(lines.join("\n"));
}

export function compileModules(source: string, file: string, program: Program, entryTestsOnly = false) {
  let testCount = 0;
  const units = new Map<string, Unit>();
  const active = new Set<string>();
  const names = new Set<string>();
  const ordered = new Set<string>();

  function moduleName(path: string): string {
    const stem = basename(path, ".ts").replace(/[^A-Za-z0-9_]/g, "_");
    const base = rustName(/^[A-Za-z]/.test(stem) ? stem : "module_" + stem);
    let name = base;
    for (let i = 2; names.has(name); i++) name = base + "_" + i;
    names.add(name);
    return name;
  }

  function visit(path: string, text: string, entry?: Program): Unit {
    const unit: Unit = { path, source: text, program: entry ?? { kind: "Program", body: [] },
      name: entry ? "" : moduleName(path), ctx: new Ctx(), deps: [] };
    active.add(path);
    atSource(unit, () => {
      if (!entry) {
        unit.program = parse(text, path);
        // Directory discovery runs each source as an entry point exactly once.
        if (entryTestsOnly) unit.program.body = unit.program.body.filter(s => s.kind !== "FnDecl" || !s.testName);
        for (const stmt of unit.program.body) {
          if (!("exported" in stmt))
            fail("an imported module can only contain declarations", stmt.pos, "move executable code into an exported function");
          if (stmt.kind === "FnDecl" && stmt.name === "main")
            fail("only the entry file can declare main", stmt.pos);
        }
      }
      for (const imp of unit.program.imports ?? []) {
        const target = resolveLocal(path, imp);
        if (active.has(target)) fail("cyclic import: " + [...active, target].map(p => basename(p)).join(" -> "), imp.pos);
        const dep = units.get(target) ?? visit(target, readFileSync(target, "utf8"));
        bindImports(unit.ctx, dep, imp);
        unit.deps.push(dep);
      }
      testCount += unit.program.body.filter(s => s.kind === "FnDecl" && s.testName).length;
      prepare(unit.program, unit.ctx);
      for (const kind of unit.ctx.iterated) ordered.add(kind);
    });
    active.delete(path);
    units.set(path, unit);
    return unit;
  }

  const root = visit(existsSync(file) ? realpathSync(file) : resolve(file), source, program);
  const modules: string[] = [];
  let rust = "";
  // Dependencies precede their users. All modules must agree on collection
  // representations, including collections iterated only in the entry file.
  for (const unit of units.values()) {
    const library = unit !== root;
    const code = atSource(unit, () => {
      for (const dep of unit.deps) {
        for (const [sig, bounds] of dep.ctx.inferredBounds) unit.ctx.inferredBounds.set(sig, bounds);
      }
      const label = basename(unit.path).replace(/[\r\n]/g, "_");
      return generate(unit.program, { file: label, library, ordered }, unit.ctx);
    });
    if (library) {
      const imports = [...ordered].map(k => k === "HashMap" ? "OrderedMap" : "OrderedSet")
        .filter(name => code.includes(name)).map(name => "use crate::" + name + ";\n").join("");
      const body = (imports + code.trimEnd()).split("\n").map(l => l ? "    " + l : "").join("\n");
      modules.push(`mod ${unit.name} {\n${body}\n}`);
    } else rust = code;
  }
  return { rust: rust + "\n" + modules.join("\n\n") + "\n", files: [...units.keys()], testCount };
}
