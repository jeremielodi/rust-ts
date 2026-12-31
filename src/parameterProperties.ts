// constructor(private path: string, readonly size: int = 1): each parameter declares a field, and
// the body starts with `this.path = path`, as in the JavaScript that TypeScript writes.
import type * as O from "oxc-parser";
import { CompileError } from "./diagnostics.js";

export interface ParameterProperty {
  name: string;
  isPrivate: boolean;
  type: O.TSTypeAnnotation;
  optional: boolean;
  pos: number;
}

/** The constructor with plain parameters, and the fields that they declared. */
export function plainConstructor(fn: O.Function): { fn: O.Function; properties: ParameterProperty[]; assignments: O.Statement[] } {
  const properties: ParameterProperty[] = [];
  const params = fn.params.map((p): O.ParamPattern => {
    if (p.type !== "TSParameterProperty") return p;
    const { parameter } = p, plain = parameter.type === "AssignmentPattern" ? parameter.left : parameter;
    if (plain.type !== "Identifier" || p.decorators.length) throw new CompileError("a parameter property is a plain name", p.start, "constructor(private name: string)");
    const type = plain.typeAnnotation;
    if (!type) throw new CompileError(`the parameter property \`${plain.name}\` needs a type`, p.start, `constructor(private ${plain.name}: string)`);
    properties.push({ name: plain.name, isPrivate: p.accessibility === "private" || p.accessibility === "protected", type, optional: !!plain.optional, pos: p.start });
    return parameter;
  });
  const assignments = properties.map(({ name, pos }) => {
    const at = { start: pos, end: pos };
    const id = { type: "Identifier", name, ...at };
    const left = { type: "MemberExpression", object: { type: "ThisExpression", ...at }, property: id, computed: false, optional: false, ...at };
    return { type: "ExpressionStatement", expression: { type: "AssignmentExpression", operator: "=", left, right: { ...id }, ...at }, ...at } as unknown as O.Statement;
  });
  return { fn: properties.length ? { ...fn, params } : fn, properties, assignments };
}
