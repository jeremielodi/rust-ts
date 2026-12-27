// `(string | int | boolean | Date | undefined)[]`: the parameters of a computed SQL query, of
// several types, as a real backend fills them with `params.push(...)`. In a file that imports pg,
// a union of primitive types is one SQL value (of a parameter, a variable, an array element), sent
// as pg sends it (codegen/sqlValues.ts); in other files it stays refused. Also through an alias
// declared in the file: `type SqlValue = string | int | undefined;`.

import type * as O from "oxc-parser";

/** The type name of one SQL parameter value; it cannot be written in TypeScript. */
export const SQL_VALUE = "pg:Value";

const NAMES = new Set(["number", "int", "long", "short", "byte", "float", "double", "boolean", "bool", "string", "Date"]);
const KEYWORDS = new Set(["TSStringKeyword", "TSNumberKeyword", "TSBooleanKeyword"]);

/** `string | int | Date | undefined`: two value types at least, `undefined` allowed (NULL). */
export function sqlValueUnion(n: O.TSUnionType): boolean {
  let values = 0;
  for (const t of n.types) {
    if (t.type === "TSUndefinedKeyword") continue;
    const named = t.type === "TSTypeReference" && t.typeName.type === "Identifier" && !t.typeArguments && NAMES.has(t.typeName.name);
    if (!KEYWORDS.has(t.type) && !named) return false;
    values++;
  }
  return values >= 2;
}

/** `type SqlValue = string | int;` (or exported): the aliases of the file, read before its statements. */
export function sqlValueAliases(body: O.Statement[]): Set<string> {
  const names = new Set<string>();
  for (const s of body) {
    const decl = s.type === "ExportNamedDeclaration" ? s.declaration : s;
    if (decl?.type === "TSTypeAliasDeclaration" && !decl.typeParameters && decl.typeAnnotation.type === "TSUnionType" && sqlValueUnion(decl.typeAnnotation))
      names.add(decl.id.name);
  }
  return names;
}
