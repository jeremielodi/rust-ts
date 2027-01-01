// `(Paragraph | Table)[]`, or `type Block = Paragraph | Table;`: in a file that imports docx, a union of its
// classes and of its option types is one type, since every object of docx is the same Rust type
// (codegen/word.ts). In other files such a union stays refused.

import type * as O from "oxc-parser";

/** The Rust type of everything that docx makes; it cannot be written in TypeScript. */
export const WORD_TYPE = "docx:value";

/** What a file imports from docx, and the unions that it declares with them. */
export interface WordNames { imported: Set<string>; aliases: Set<string> }

/** `Paragraph | Table`. `Paragraph | undefined` is left to Option<T>, and a text with an object is refused. */
export function wordUnion(n: O.TSUnionType, names: WordNames): boolean {
  return n.types.every(t => t.type === "TSTypeReference" && t.typeName.type === "Identifier" && !t.typeArguments && (names.imported.has(t.typeName.name) || names.aliases.has(t.typeName.name)));
}

/** Read before the statements of the file. */
export function wordNames(body: O.Statement[]): WordNames {
  const names: WordNames = { imported: new Set(), aliases: new Set() };
  for (const s of body) if (s.type === "ImportDeclaration" && s.source.value === "docx") for (const b of s.specifiers) names.imported.add(b.local.name);
  if (names.imported.size) for (const s of body) {
    const decl = s.type === "ExportNamedDeclaration" ? s.declaration : s;
    if (decl?.type === "TSTypeAliasDeclaration" && !decl.typeParameters && decl.typeAnnotation.type === "TSUnionType" && wordUnion(decl.typeAnnotation, names)) names.aliases.add(decl.id.name);
  }
  return names;
}
