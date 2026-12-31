// JSON.stringify(value, null, 2): the second argument, always null or undefined, is left out while
// parsing. The call keeps the value and the indentation (src/codegen/jsonText.ts).
import type * as O from "oxc-parser";
import { CompileError } from "./diagnostics.js";

export function stringifyArguments(n: O.CallExpression): O.CallExpression["arguments"] {
  const c = n.callee, [value, replacer, space] = n.arguments;
  if (c.type !== "MemberExpression" || c.computed || c.object.type !== "Identifier" || c.object.name !== "JSON" ||
      c.property.type !== "Identifier" || c.property.name !== "stringify" || !value || !replacer) return n.arguments;
  if (!((replacer.type === "Literal" && replacer.value === null && !("regex" in replacer && replacer.regex)) || (replacer.type === "Identifier" && replacer.name === "undefined")))
    throw new CompileError("the replacer of JSON.stringify is not supported", replacer.start, "build the value to write first, then: JSON.stringify(value, null, 2)");
  return space ? [value, space, ...n.arguments.slice(3)] : [value];
}
