// P7-6: guards and nested patterns in match(...), lowered to flat arms.
//
//   match(r, {
//     Ok: {
//       Some: [when(n => n > 10, n => "big"), n => "small"],
//       None: () => "empty",
//     },
//     Err: (e) => "error",
//   })
//
// gives the arms Ok(Some(n)) if n > 10, Ok(Some(n)), Ok(None) and Err(e), in this order.

import type * as O from "oxc-parser";
import type { Block, Comment, Expr, Literal, MatchArm, Pattern } from "./ast.js";
import { CompileError } from "./diagnostics.js";
import { checkNames, guardedLike, likeShape, nameShape } from "./likeArms.js";

/** What the parser lends to this module. */
export interface ArmLowering {
  constant(name: string, pos: number): Literal;
  expr(e: O.Expression): Expr;
  block(b: O.BlockStatement): Block;
  literal(l: Extract<O.Expression, { type: "Literal" }>): Literal;
  /** The parameter names of an arrow function. */
  params(f: O.ArrowFunctionExpression): string[];
  comments(until: number): Comment[] | undefined;
}

function fail(node: O.Span, message: string, hint?: string): never {
  throw new CompileError(message, node.start, hint);
}

const HINT = "Some: [when(n => n > 0, n => ...), n => ...], or Ok: { Some: (x) => ..., None: () => ... }";

/** Integer bounds are kept as source text, including the sign and all 128 bits. */
function listLiteral(value: O.Expression, lower: ArmLowering): Literal {
  if (value.type === "Identifier") return lower.constant(value.name, value.start);
  if (value.type === "Literal") return lower.literal(value);
  if (value.type === "UnaryExpression" && value.operator === "-" && value.argument.type === "Literal") {
    const lit = lower.literal(value.argument);
    if (lit.litKind === "number") return { ...lit, value: -Number(lit.value), raw: "-" + lit.raw, pos: value.start };
  }
  return fail(value, "a match pattern requires literal values or a preceding const");
}

function isGuard(arg: O.CallExpression["arguments"][number] | undefined): boolean {
  return arg?.type === "CallExpression" && arg.callee.type === "Identifier" && arg.callee.name === "when";
}

/** Ordered match arms. The helper calls disappear entirely in native code. */
export function listArms(list: O.ArrayExpression, lower: ArmLowering): MatchArm[] {
  if (!list.elements.length) fail(list, "empty match list");
  const hasLike = list.elements.some(e => e?.type === "CallExpression" && e.callee.type === "Identifier" && e.callee.name === "like");
  const shapes = hasLike || list.elements.some(e => e?.type === "CallExpression" && isGuard(e.arguments.at(-1)));
  return list.elements.map((entry, index) => {
    if (entry?.type !== "CallExpression" || entry.callee.type !== "Identifier" || entry.optional || entry.typeArguments)
      return fail(entry ?? list, "expected range, oneOf, like or otherwise in a match list");
    const test = entry.callee.name;
    const comments = lower.comments(entry.start);
    const args = entry.arguments;
    const given = args.at(-1);
    const guarded = given && given.type !== "SpreadElement" ? guardedLike(given, lower.expr) : undefined;
    const arrow = guarded?.arm ?? given;
    if (arrow?.type !== "ArrowFunctionExpression" || arrow.async)
      return fail(entry, "a match list arm ends with a synchronous arrow function");
    // like(pattern, arm), and the otherwise beside it: likeArms.ts.
    if (shapes) {
      if (hasLike && (test === "range" || test === "oneOf"))
        return fail(entry, "range and oneOf cannot be mixed with like", "use like(range(1, 9), x => ...)");
      const [pattern] = args;
      if (test === "like" && (args.length !== 2 || !pattern || pattern.type === "SpreadElement")) fail(entry, "expected like(pattern, arm)");
      if (test === "otherwise" && (args.length !== 1 || !guarded && index !== list.elements.length - 1)) fail(entry, "otherwise(arm) must be last");
      if (arrow.params.length > 1) fail(arrow, "a match arm takes at most one parameter");
      const [param] = arrow.params;
      if (param && (param.type === "RestElement" || param.type === "TSParameterProperty")) return fail(param, "a match arm takes one plain parameter");
      // A scalar arm with a guard is equivalent to like(range(...), when(...)).
      if (test !== "like" && test !== "otherwise" && test !== "range" && test !== "oneOf")
        return fail(entry, "expected range, oneOf, like or otherwise in a match list");
      const tested = test === "otherwise" ? { test: "any" as const, pos: entry.start }
        : likeShape(test === "like" ? pattern as O.Expression : { ...entry, arguments: args.slice(0, -1) }, l => listLiteral(l, lower));
      const [first] = guarded?.test.params ?? [];
      if (first && (first.type === "RestElement" || first.type === "TSParameterProperty")) return fail(first, "the test of when takes one plain parameter");
      const read = first ? nameShape(tested, first) : tested;
      const shape = param ? nameShape(read, param) : read;
      checkNames(shape);
      const body = arrow.body.type === "BlockStatement" ? lower.block(arrow.body) : lower.expr(arrow.body as O.Expression);
      return { pattern: { kind: "ShapePattern", shape }, ...(guarded && { guard: guarded.guard }), body, comments, pos: entry.start };
    }
    const params = lower.params(arrow);
    if (params.length > 1) fail(arrow, "a match arm takes at most one parameter");
    const binding = params[0] === "_" ? undefined : params[0];
    const values: Literal[] = [];
    if (test === "range") {
      if (args.length !== 3) fail(entry, "expected range(first, last, arm)");
      for (const arg of args.slice(0, 2)) {
        if (arg.type === "SpreadElement") fail(arg, "range requires literal bounds");
        values.push(listLiteral(arg, lower));
      }
    } else if (test === "oneOf") {
      const options = args[0];
      if (args.length !== 2 || options?.type !== "ArrayExpression" || !options.elements.length)
        return fail(entry, "expected oneOf with a non-empty literal array and an arm");
      for (const option of options.elements) {
        if (!option || option.type === "SpreadElement") return fail(options, "oneOf requires literal alternatives");
        values.push(listLiteral(option, lower));
      }
    } else if (test === "otherwise") {
      if (args.length !== 1 || index !== list.elements.length - 1) fail(entry, "otherwise(arm) must be last");
    } else return fail(entry, "expected range, oneOf, like or otherwise in a match list");
    const body = arrow.body.type === "BlockStatement" ? lower.block(arrow.body) : lower.expr(arrow.body as O.Expression);
    return { pattern: { kind: "ListPattern", test, values, binding }, body, comments, pos: entry.start };
  });
}

/** Whether a property of the arms object needs this module: its value is a list of arms or nested arms. */
export function isStructuredArm(prop: O.ObjectExpression["properties"][number]): boolean {
  return prop.type === "Property" && !prop.computed && !prop.method &&
    (prop.value.type === "ArrayExpression" || prop.value.type === "ObjectExpression");
}

/** The name of an arm, to find duplicates: `Some`, `_`, `1`, `"a"`. */
export function armName(key: O.PropertyKey, lower: ArmLowering): string {
  if (key.type === "Identifier") return key.name;
  if (key.type === "Literal") return JSON.stringify(lower.literal(key as Extract<O.Expression, { type: "Literal" }>).value);
  return fail(key, "unsupported match arm");
}

interface Leaf {
  pattern: Pattern;
  guard?: Expr;
  body: Expr | Block;
  pos: number;
}

/** The pattern of a key, around the binding of its value or a nested pattern. */
function keyPattern(key: O.PropertyKey, lower: ArmLowering, binding: string | undefined, inner?: Pattern): Pattern {
  if (key.type === "Identifier") {
    switch (key.name) {
      case "Some": case "None": case "Ok": case "Err":
        return { kind: "VariantPattern", variant: key.name, binding, ...(inner && { inner }) };
      case "_": return { kind: "WildcardPattern", binding };
      case "true": case "false":
        return { kind: "LiteralPattern", literal: { kind: "Literal", litKind: "boolean", value: key.name === "true", raw: key.name, pos: key.start } };
    }
    return fail(key, "unknown match arm `" + key.name + "`", "possible arms: Some, None, Ok, Err, a literal or _");
  }
  if (key.type === "Literal") return { kind: "LiteralPattern", literal: lower.literal(key as Extract<O.Expression, { type: "Literal" }>) };
  return fail(key, "unsupported match arm");
}

/** Whether the key gives a value to its arm (Some, Ok, Err, _). */
function holdsValue(key: O.PropertyKey): boolean {
  return key.type === "Identifier" && ["Some", "Ok", "Err", "_"].includes(key.name);
}

/** An arrow function arm: its binding and its body. */
function arrowArm(key: O.PropertyKey, arrow: O.ArrowFunctionExpression, lower: ArmLowering): { binding?: string; body: Expr | Block } {
  if (arrow.async) fail(arrow, "async callbacks are not supported yet");
  const params = lower.params(arrow);
  if (params.length > 1) fail(arrow, "a match arm takes at most one parameter");
  if (params.length && !holdsValue(key))
    fail(arrow, key.type === "Identifier" && key.name === "None" ? "None holds no value" : "a literal arm receives no value",
      key.type === "Identifier" && key.name === "None" ? "write None: () => ..." : undefined);
  const name = params[0];
  const body = arrow.body.type === "BlockStatement" ? lower.block(arrow.body) : lower.expr(arrow.body as O.Expression);
  return { binding: name === "_" ? undefined : name, body };
}

/** `when(test, body)`: the guard and the arm. The test and the arm share the name of the value. */
function guardedArm(key: O.PropertyKey, call: O.CallExpression, lower: ArmLowering): { binding?: string; guard: Expr; body: Expr | Block } {
  const [test, arm] = call.arguments;
  if (call.arguments.length !== 2 || test?.type !== "ArrowFunctionExpression" || arm?.type !== "ArrowFunctionExpression")
    fail(call, "`when` takes a test and an arm, both arrow functions", "when(n => n > 0, n => ...)");
  const tested = lower.params(test);
  if (tested.length > 1) fail(test, "the test of `when` takes at most one parameter");
  if (tested.length && !holdsValue(key)) fail(test, "this arm gives no value to test", "when(() => condition, () => ...)");
  if (test.body.type === "BlockStatement") fail(test, "the test of `when` is an expression", "when(n => n > 0, n => ...)");
  const { binding, body } = arrowArm(key, arm, lower);
  const name = tested[0] === "_" ? undefined : tested[0];
  if (name && binding && name !== binding)
    fail(test, `the test and the arm of \`when\` name the value differently: ${name} and ${binding}`, `use the same name: when(${binding} => ..., ${binding} => ...)`);
  return { binding: binding ?? name, guard: lower.expr(test.body as O.Expression), body };
}

/** The flat arms of one key, in the order Rust tries them. */
function leaves(key: O.PropertyKey, value: O.Expression, lower: ArmLowering): Leaf[] {
  if (value.type === "ArrowFunctionExpression") {
    const { binding, body } = arrowArm(key, value, lower);
    return [{ pattern: keyPattern(key, lower, binding), body, pos: key.start }];
  }
  if (value.type === "ArrayExpression") {
    if (!value.elements.length) fail(value, "an empty list of arms", HINT);
    return value.elements.map((element, i) => {
      if (element?.type === "CallExpression" && element.callee.type === "Identifier" && element.callee.name === "when") {
        const { binding, guard, body } = guardedArm(key, element, lower);
        return { pattern: keyPattern(key, lower, binding), guard, body, pos: element.start };
      }
      if (element?.type === "ArrowFunctionExpression") {
        if (i !== value.elements.length - 1)
          fail(element, "an arm without when(...) must be the last of its list", "the arms after it would never be reached");
        const { binding, body } = arrowArm(key, element, lower);
        return { pattern: keyPattern(key, lower, binding), body, pos: element.start };
      }
      return fail(element ?? value, "each arm of the list is when(test, arm) or an arrow function", HINT);
    });
  }
  if (value.type === "ObjectExpression") {
    if (!holdsValue(key) || (key.type === "Identifier" && key.name === "_"))
      fail(value, "nested arms need a value to match: Some, Ok or Err", HINT);
    if (!value.properties.length) fail(value, "an empty object of arms", HINT);
    const seen = new Set<string>();
    return value.properties.flatMap(prop => {
      if (prop.type !== "Property" || prop.computed || prop.method) return fail(prop, "each arm must be an arrow function", HINT);
      const name = armName(prop.key, lower);
      if (seen.has(name)) fail(prop.key, "the arm " + name + " appears twice");
      seen.add(name);
      return leaves(prop.key, prop.value as O.Expression, lower).map(leaf => ({
        ...leaf, pattern: keyPattern(key, lower, undefined, leaf.pattern),
      }));
    });
  }
  return fail(value, "each arm must be an arrow function", HINT);
}

/** The arms of a property whose value is a list of arms or nested arms. */
export function structuredArms(prop: O.ObjectProperty, lower: ArmLowering): MatchArm[] {
  const comments = lower.comments(prop.start);
  return leaves(prop.key, prop.value as O.Expression, lower).map((leaf, i) => ({
    pattern: leaf.pattern,
    ...(leaf.guard && { guard: leaf.guard }),
    body: leaf.body,
    pos: leaf.pos,
    ...(i === 0 && comments && { comments }),
  }));
}
