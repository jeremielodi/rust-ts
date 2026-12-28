import type { Literal } from "./ast.js";
import { CompileError } from "./diagnostics.js";

export function integer(lit: Literal): bigint {
  const raw = lit.raw.replaceAll("_", "");
  if (lit.litKind !== "number" || !/^-?(?:\d+|0x[\da-f]+|0o[0-7]+|0b[01]+)$/i.test(raw))
    throw new CompileError("range and integer alternatives require integer literals", lit.pos);
  return raw.startsWith("-") ? -BigInt(raw.slice(1)) : BigInt(raw);
}
