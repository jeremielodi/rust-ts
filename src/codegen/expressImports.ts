// Express middleware and the request type across the files of an application, for
// expressMiddleware.ts and modules.ts: the Request augmentation declared in any
// imported module, middleware imported from a module (`import { authenticate } from
// "./middleware/auth"`), and the handlers of a module that call middleware of another.

import { dirname, relative } from "node:path";
import type { Block, Expr, FnDecl, InterfaceDecl, Program, Stmt, TypeNode } from "../ast.js";
import { CompileError } from "../diagnostics.js";
import { fail, forEachExpr } from "./context.js";
import type { ExpressScope, ModuleReader } from "./expressModules.js";
import type { TypeInfo } from "./context.js";
import type { Ty } from "./types.js";

const isLocal = (source: string) => /^\.\.?\//.test(source);

/** Where the augmentation is declared: the entry file or a module that it imports. */
export interface RequestSource {
  decl: InterfaceDecl;
  program: Program;
  path: string;
  entry: boolean;
}

/**
 * The Request augmentation of the program: in the entry file or in any module reached
 * by its imports (`import "./types/express";`). Declared once.
 */
export function findAugmentation(program: Program, path: string, reader: ModuleReader | undefined): RequestSource | undefined {
  const found: RequestSource[] = [];
  const seen = new Set<string>([path]);
  const visit = (p: Program, file: string, entry: boolean, source?: string) => {
    for (const s of p.body) if (s.kind === "InterfaceDecl" && s.expressRequest) found.push({ decl: s, program: p, path: file, entry });
    if (found.length > 1) {
      const error = new CompileError("declare the Request augmentation once", found[1]!.decl.pos);
      if (!found[1]!.entry) error.location = { file: found[1]!.path, source: source! };
      throw error;
    }
    if (!reader) return;
    for (const imp of p.imports ?? []) {
      if (!isLocal(imp.source)) continue;
      const target = reader.resolve(file, imp);
      if (seen.has(target)) continue;
      seen.add(target);
      const module = reader.read(target);
      visit(module.program, target, false, module.source);
    }
  };
  visit(program, path, true);
  const request = found[0];
  if (request && !request.entry) {
    // Other modules use it: it is exported, with the local types of its fields.
    request.decl.exported = true;
    exportFieldTypes(request.decl.fields.map(f => f.type), request.program, new Set());
  }
  return request;
}

function exportFieldTypes(types: (TypeNode | undefined)[], program: Program, seen: Set<string>): void {
  for (const t of types) {
    if (!t) continue;
    const names = new Set<string>();
    collectTypeNames(t, names);
    for (const name of names) {
      if (seen.has(name)) continue;
      seen.add(name);
      const decl = program.body.find(s => (s.kind === "InterfaceDecl" || s.kind === "ClassDecl" || s.kind === "EnumDecl" ||
        s.kind === "UnionDecl") && s.name === name);
      if (!decl || !("exported" in decl)) continue;
      decl.exported = true;
      if (decl.kind === "InterfaceDecl" || decl.kind === "ClassDecl") exportFieldTypes(decl.fields.map(f => f.type), program, seen);
    }
  }
}

function collectTypeNames(node: unknown, out: Set<string>): void {
  if (Array.isArray(node)) node.forEach(n => collectTypeNames(n, out));
  else if (node && typeof node === "object") {
    const t = node as { kind?: string; name?: unknown };
    if (t.kind === "TypeRef" && typeof t.name === "string") out.add(t.name);
    for (const value of Object.values(node)) if (value && typeof value === "object") collectTypeNames(value, out);
  }
}

/**
 * The name under which `holder` calls the middleware `fn` of `def`: its own name in the
 * same file, the local name of an import of it, or a new import (the function is exported).
 */
export function callable(fn: FnDecl, def: ExpressScope, holder: ExpressScope): string {
  if (def === holder) return fn.name;
  if (def.entry) fail(`\`${fn.name}\` is declared in the entry file: an imported module cannot call it`, fn.pos,
    "declare the middleware in a module that both files import");
  const imports = holder.program.imports ??= [];
  for (const imp of imports) {
    if (!isLocal(imp.source) || holder.importPath?.(imp) !== def.path) continue;
    const b = imp.bindings.find(binding => binding.name === fn.name && !binding.typeOnly);
    if (b) return b.local;
  }
  fn.exported = true;
  const taken = new Set<string>(imports.flatMap(imp => imp.bindings.map(b => b.local)));
  for (const s of holder.program.body) if ("name" in s && typeof s.name === "string") taken.add(s.name);
  let local = fn.name;
  for (let n = 2; taken.has(local); n++) local = fn.name + n;
  imports.push({ kind: "ImportDecl", source: specifier(holder.path, def.path), pos: 0,
    bindings: [{ name: fn.name, local, pos: 0, typeOnly: false }] });
  return local;
}

/** `./middleware/auth` from the directory of `from`. */
function specifier(from: string, to: string): string {
  const path = relative(dirname(from), to).replace(/\\/g, "/").replace(/\.ts$/, "");
  return path.startsWith(".") ? path : "./" + path;
}

/** Imports of middleware that nothing uses any more (the routes that named them are gone). */
export function dropMiddlewareImports(scope: ExpressScope, remaining: (Block | Stmt[])[]): void {
  if (!scope.middlewareImports?.size) return;
  const used = new Set<string>();
  for (const body of remaining) forEachExpr(body, (e: Expr) => { if (e.kind === "Identifier") used.add(e.name); });
  for (const imp of scope.program.imports ?? [])
    imp.bindings = imp.bindings.filter(b => b.typeOnly || !scope.middlewareImports!.has(b.local) || used.has(b.local));
}

/** What modules.ts knows of the unit that declares a type. */
export interface TypeHome {
  /** The Rust module: empty for the entry file. */
  name: string;
  types: Map<string, TypeInfo>;
}

/**
 * The request type and the types of its fields, for a module that uses ExpressRequest
 * without importing it (the augmentation is global in TypeScript). Their `use` lines are
 * written only if the generated code names them.
 */
export function bindRequestTypes(request: string, home: TypeHome, homeOf: (name: string) => TypeHome | undefined,
  types: Map<string, TypeInfo>, importedTypes: Set<string>, lazyUses: Map<string, string>): void {
  const pending = [request];
  const seen = new Set<string>();
  while (pending.length) {
    const name = pending.pop()!;
    if (seen.has(name)) continue;
    seen.add(name);
    const owner = name === request ? home : homeOf(name);
    const info = owner?.types.get(name);
    if (!owner || !info) continue;
    for (const f of info.fields.values()) collectTyNames(f.ty, pending);
    if (types.has(name)) continue;
    types.set(name, info);
    importedTypes.add(name);
    lazyUses.set(name, `use crate::${owner.name ? owner.name + "::" : ""}${name};`);
  }
}

function collectTyNames(t: Ty, out: string[]): void {
  out.push(t.name);
  t.args.forEach(a => collectTyNames(a, out));
}
