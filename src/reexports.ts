/**
 * Re-exports: `export { f } from "./a"`, `export { f as g } from "./a"`, `export * from "./a"`
 * and `export { f, g as h };` of the declarations or imports of a module.
 *
 * A module that re-exports a name declares nothing in Rust: a module that imports the
 * name from it imports it from the module that declares it (`use crate::a::f;`).
 */
import type * as O from "oxc-parser";
import type { ImportDecl, Program, Reexport, Stmt } from "./ast.js";
import { CompileError } from "./diagnostics.js";

function exportName(name: O.ModuleExportName): string {
  return name.type === "Literal" ? String(name.value) : name.name;
}

/** `export { f } from "./a"`, `export * from "./a"`: the names a module takes from another one. */
export function sourcedReexport(s: O.ExportNamedDeclaration | O.ExportAllDeclaration): Reexport {
  if (s.attributes?.length) throw new CompileError("import attributes are not supported", s.start);
  if (s.type === "ExportAllDeclaration") {
    if (s.exported)
      throw new CompileError("export * as is not supported yet", s.start,
        `import * as ${exportName(s.exported)} from "${s.source.value}"; in the modules that read it`);
    return { source: s.source!.value, pos: s.start, ...(s.exportKind === "type" && { typeOnly: true }) };
  }
  return { source: s.source!.value, pos: s.start, ...(s.exportKind === "type" && { typeOnly: true }),
    names: s.specifiers.map(sp => ({ name: exportName(sp.local), exported: exportName(sp.exported), pos: sp.start })) };
}

/**
 * `export { f, g as h };`: a declaration of the module is exported, an imported name is
 * re-exported. `used` holds the names the module reads: an import that only serves the
 * re-export is removed, so that the module does not import it in Rust.
 */
export function exportLocals(specifiers: O.ExportSpecifier[], program: Program, used: Set<string>): void {
  for (const sp of specifiers) {
    const local = exportName(sp.local);
    const exported = exportName(sp.exported);
    const imp = program.imports?.find(i => i.bindings.some(b => b.local === local));
    if (imp) {
      const binding = imp.bindings.find(b => b.local === local)!;
      (program.reexports ??= []).push({ source: imp.source, pos: sp.start, names: [{ name: binding.name, exported, pos: sp.start }] });
      // Left without bindings, the import still evaluates the module, as in Node.js.
      if (!used.has(local)) imp.bindings = imp.bindings.filter(b => b !== binding);
      continue;
    }
    const decl = program.body.find((s): s is Stmt & { exported: boolean; name: string } =>
      "exported" in s && "name" in s && s.name === local);
    const ns = program.namespaces?.find(n => n.name === local);
    if (!decl && !ns) throw new CompileError(`cannot export ${local}: this module does not declare it`, sp.start);
    if (exported !== local)
      throw new CompileError("exporting a declaration under another name is not supported yet", sp.start,
        `export ${local} under its own name: export { ${local} };`);
    if (decl) decl.exported = true;
    else ns!.exported = true;
  }
}

interface Module {
  path: string;
  program: Program;
  ctx: { asyncStores: Map<string, { exported?: boolean }> };
  reexported?: { reexport: Reexport; module: Module }[];
}

/** Whether a module exports a name: it declares it, or takes it from another module. */
function declares(module: Module, name: string): boolean {
  return module.program.body.some(s => "exported" in s && s.exported && "name" in s && s.name === name) ||
    !!module.program.namespaces?.some(ns => ns.exported && ns.name === name) ||
    !!module.ctx.asyncStores.get(name)?.exported;
}

/** The module that declares the name a module re-exports, and its name there. */
export function reexportOrigin<M extends Module>(module: M, name: string): { module: M; name: string } | undefined {
  if (declares(module, name)) return undefined;
  for (const { reexport, module: from } of module.reexported ?? []) {
    const entry = reexport.names?.find(n => n.exported === name);
    if (entry) return reexportOrigin(from as M, entry.name) ?? { module: from as M, name: entry.name };
  }
  // `export *` re-exports neither the default export nor the names the module declares.
  if (name === "default") return undefined;
  for (const { reexport, module: from } of module.reexported ?? []) {
    if (reexport.names) continue;
    const origin = reexportOrigin(from as M, name);
    if (origin) return origin;
    if (declares(from, name)) return { module: from as M, name };
  }
  return undefined;
}

/** The import of the name through the module that declares it. */
export function originImport(imp: ImportDecl, binding: ImportDecl["bindings"][number], name: string): ImportDecl {
  return { ...imp, comments: undefined, bindings: [{ ...binding, name }] };
}
