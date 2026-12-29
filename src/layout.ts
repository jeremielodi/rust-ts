import type { Layout, Stmt } from "./ast.js";
import { CompileError } from "./diagnostics.js";

/** Parse layout attributes from the declaration's own JSDoc. Never pass arbitrary text to repr. */
export function readLayout(doc: string, s: Stmt): void {
  const layout: Layout = {};
  const fail = (message: string): never => { throw new CompileError(message, s.pos); };
  for (const match of doc.matchAll(/(?:^|\s)@(repr|align|packed)\b([^@\n]*?)(?=\s*@|\s*\*\/|\n|$)/g)) {
    if (s.kind !== "InterfaceDecl" && s.kind !== "ClassDecl" && s.kind !== "EnumDecl" && s.kind !== "UnionDecl")
      return fail("layout attributes require a struct or enum");
    if (s.kind === "InterfaceDecl" && s.methods.length) fail("a trait has no concrete layout");
    const key = match[1] as keyof Layout;
    const arg = match[2]!.trim();
    if (layout[key] !== undefined) fail("duplicate @" + key);
    if (key === "repr") {
      const repr = /^\(\s*(["'])(C|[ui](?:8|16|32))\1\s*\)$/.exec(arg)?.[2];
      if (!repr) return fail('expected @repr("C") or an 8, 16 or 32-bit integer representation');
      if (repr !== "C" && s.kind !== "EnumDecl" && s.kind !== "UnionDecl") fail("integer @repr requires an enum or union");
      layout.repr = repr;
    } else if (key === "align") {
      const n = Number(/^\(\s*(\d+)\s*\)$/.exec(arg)?.[1]);
      if (!Number.isInteger(n) || n < 1 || n > 2 ** 29 || (n & (n - 1))) fail("@align requires a power of two from 1 to 536870912");
      layout.align = n;
    } else {
      if (arg) fail("@packed takes no arguments");
      if (s.kind === "EnumDecl" || s.kind === "UnionDecl") fail("@packed requires a struct");
      layout.packed = true;
    }
    if (layout.packed && layout.align) fail("@packed and @align cannot be combined");
    s.layout = layout;
  }
}

export function layoutAttribute(layout: Layout): string {
  const parts = [layout.repr, layout.packed && "packed", layout.align && "align(" + layout.align + ")"];
  return "#[repr(" + parts.filter(Boolean).join(", ") + ")]";
}
