import type { DeriveOptions, Stmt } from "./ast.js";
import { helperAttributes } from "./crateDerives.js";
import { CompileError } from "./diagnostics.js";

export function readDerives(doc: string, stmt: Stmt): void {
  const options: DeriveOptions = { names: [] };
  const fail = (message: string): never => { throw new CompileError(message, stmt.pos); };
  for (const m of doc.matchAll(/\s@(derive|error|serde|command)\b([^@\n]*?)(?=\s*@|\s*\*\/|\n|$)/g)) {
    if (stmt.kind !== "ClassDecl" && stmt.kind !== "InterfaceDecl" && stmt.kind !== "EnumDecl" && stmt.kind !== "UnionDecl")
      return fail("derive attributes require a struct or enum");
    if (stmt.kind === "InterfaceDecl" && stmt.methods.length) fail("cannot derive on a trait");
    const tag = m[1], arg = m[2]!.trim();
    if (tag === "derive") {
      const list = /^\(\s*([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s*\)$/.exec(arg);
      if (!list) return fail("expected @derive(Debug, Clone, ...)");
      for (const name of list[1]!.split(/\s*,\s*/)) {
        if (options.names.includes(name)) fail("duplicate derive " + name);
        options.names.push(name);
      }
    } else if (tag === "error") {
      const value = /^\(\s*("(?:[^"\\]|\\.)*")\s*\)$/.exec(arg);
      if (!value || options.error !== undefined) return fail('expected one @error("message")');
      try { options.error = JSON.parse(value[1]!); } catch { fail("invalid @error message"); }
    } else if (tag === "serde") {
      const rename = /^\(\s*rename_all\s*=\s*"(camelCase|snake_case|PascalCase|kebab-case|SCREAMING_SNAKE_CASE)"\s*\)$/.exec(arg);
      if (!rename || options.rename) return fail('expected one @serde(rename_all = "camelCase")');
      options.rename = rename[1]!;
    } else {
      const command = /^\(\s*name\s*=\s*"([a-zA-Z0-9_-]+)"\s*\)$/.exec(arg);
      if (!command || options.command) return fail('expected one @command(name = "app")');
      options.command = command[1]!;
    }
    stmt.derive = options;
  }
  if (options.names.length) options.attributes = helperAttributes(doc, stmt.pos);
}
