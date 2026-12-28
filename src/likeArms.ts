// P8-8b: `like(pattern, arm)` in a match list, lowered to one tree.
//
//   like([_, rest], ([first, ...others]) => ...)   →  [first, others @ ..]
//   like({ x: 0 }, ({ y }) => y)                   →  Point { x: 0, y }
//
// The first argument says what must match, and the parameter of the arrow function gives names
// to the parts. This module merges both; codegen/likePatterns.ts checks and prints the result.
import type * as O from "oxc-parser";
import type { Expr, Literal, Shape } from "./ast.js";
import { CompileError } from "./diagnostics.js";

type Read = (value: O.Expression) => Literal;
type Part = O.ArrayExpression["elements"][number];

const HINT = "like([], ...), like([_, rest], ([first, ...others]) => ...), like({ x: 0 }, ({ y }) => ...)";

function fail(node: O.Span, message: string, hint?: string): never {
  throw new CompileError(message, node.start, hint);
}

const isName = (e: Part, name: string): boolean => e?.type === "Identifier" && e.name === name;

/** What the value must look like. */
export function likeShape(e: O.Expression, read: Read): Shape {
  const pos = e.start;
  if (isName(e, "_")) return { test: "any", pos };
  if (isName(e, "rest")) return fail(e, "rest belongs directly inside a list pattern", "like([_, rest], ([first, ...others]) => ...)");
  if (e.type === "ArrayExpression") {
    const index = e.elements.findIndex(item => isName(item, "rest"));
    if (index >= 0 && e.elements.slice(index + 1).some(item => isName(item, "rest")))
      return fail(e, "a list pattern accepts only one rest", HINT);
    const items = e.elements.filter((_, i) => i !== index).map(item =>
      !item || item.type === "SpreadElement" ? fail(item ?? e, "a list pattern has one pattern for each element", HINT) : likeShape(item, read));
    return { test: "list", items, ...(index >= 0 && { rest: { index } }), pos };
  }
  if (e.type === "ObjectExpression") {
    const seen = new Set<string>();
    const fields = e.properties.map(p => {
      if (p.type !== "Property" || p.computed || p.method || p.key.type !== "Identifier") return fail(p, "an object pattern lists fields", HINT);
      if (seen.has(p.key.name)) fail(p, `the field ${p.key.name} is given twice`);
      seen.add(p.key.name);
      return { key: p.key.name, shape: likeShape(p.value as O.Expression, read) };
    });
    return { test: "fields", fields, pos };
  }
  if (isName(e, "undefined")) return { test: "none", pos };
  if (e.type === "MemberExpression" && !e.computed && e.object.type === "Identifier" && e.property.type === "Identifier")
    return { test: "member", owner: e.object.name, member: e.property.name, pos };
  if (e.type === "CallExpression" && e.callee.type === "Identifier" && e.callee.name === "range") {
    const [first, last] = e.arguments;
    if (e.arguments.length !== 2 || first!.type === "SpreadElement" || last!.type === "SpreadElement") return fail(e, "inside like, range takes two bounds", "like({ x: range(1, 9) }, ({ x }) => ...)");
    return { test: "range", first: read(first!), last: read(last!), pos };
  }
  if (e.type === "CallExpression" && e.callee.type === "Identifier" && e.callee.name === "oneOf") {
    const [list] = e.arguments;
    if (e.arguments.length !== 1 || list?.type !== "ArrayExpression" || !list.elements.length) return fail(e, "inside like, oneOf takes a list of values", "like({ x: oneOf([1, 2]) }, ({ x }) => ...)");
    const options = list.elements.map(o => {
      const shape = !o || o.type === "SpreadElement" ? fail(o ?? list, "oneOf requires literal alternatives") : likeShape(o, read);
      return shape.test === "literal" || shape.test === "member" ? shape : fail(o!, "oneOf takes literals or enum members");
    });
    return { test: "choice", options, pos };
  }
  if (e.type === "Identifier" || e.type === "Literal" || e.type === "UnaryExpression") return { test: "literal", literal: read(e), pos };
  return fail(e, "a pattern is made of literals, enum members, undefined, range, oneOf, _, rest, lists and objects", HINT);
}

/** Gives the names of an arrow function's parameter to the parts of the pattern. */
export function nameShape(shape: Shape, param: O.BindingPattern, seen = new Set<string>()): Shape {
  const named = (p: O.BindingPattern, given?: string): string | undefined => {
    if (p.type !== "Identifier") return fail(p, "the rest of a pattern is a plain name", "[first, ...others]");
    if (p.name === "_") return given;
    if (seen.has(p.name)) fail(p, "the names of a pattern must be distinct");
    if (given && given !== p.name) fail(p, `the test and the arm of when name this part ${given} and ${p.name}`, "give it the same name");
    seen.add(p.name);
    return p.name;
  };
  if (param.type === "Identifier") return { ...shape, binding: named(param, shape.binding) };
  if (param.type === "AssignmentPattern") return fail(param, "a match arm has no default value", "add an arm for the other values");
  if (param.type === "ArrayPattern") {
    if (shape.test === "any") {
      const items = param.elements.map((p, i): Shape => {
        if (p?.type === "RestElement") return fail(p, "`...` must stand where the pattern has rest", "like([_, rest], ([first, ...others]) => ...)");
        const any: Shape = { test: "any", pos: param.elements[i]?.start ?? param.start };
        return p ? nameShape(any, p, seen) : any;
      });
      return { test: "list", items, named: true, pos: shape.pos };
    }
    if (shape.test !== "list") return fail(param, "the pattern gives no list here", "like([_, _], ([a, b]) => ...)");
    const items = [...shape.items];
    let rest = shape.rest;
    param.elements.forEach((p, i) => {
      if (!p) return;
      if (rest && rest.index < items.length && i >= rest.index)
        return fail(p, "only elements before rest can be destructured with a suffix", "name the whole array to read its last elements");
      if (p.type === "RestElement") {
        if (!rest || i !== items.length) fail(p, "`...` must stand where the pattern has rest", "like([_, rest], ([first, ...others]) => ...)");
        rest = { index: rest.index, binding: named(p.argument, rest.binding) };
      } else if (i >= items.length && shape.named) {
        while (items.length < i) items.push({ test: "any", pos: shape.pos });
        items.push(nameShape({ test: "any", pos: p.start }, p, seen));
      } else if (i >= items.length) fail(p, "the pattern has no such element", `add _ to the pattern: it has ${items.length} element(s)`);
      else items[i] = nameShape(items[i]!, p, seen);
    });
    return { ...shape, items, rest };
  }
  if (shape.test !== "fields" && shape.test !== "any") return fail(param, "the pattern gives no object here", "like({ x: 0 }, ({ y }) => ...)");
  const fields = shape.test === "fields" ? [...shape.fields] : [];
  for (const p of param.properties) {
    if (p.type === "RestElement") return fail(p, "a match arm cannot gather the other fields", "name the whole value: p => ...");
    if (p.computed || p.key.type !== "Identifier") return fail(p, "name a field", "({ y }) => ...");
    const key = p.key.name;
    const at = fields.findIndex(f => f.key === key);
    const value = nameShape(at < 0 ? { test: "any", pos: p.start } : fields[at]!.shape, p.value as O.BindingPattern, seen);
    if (at < 0) fields.push({ key, shape: value });
    else fields[at] = { key, shape: value };
  }
  return { ...(shape.binding && { binding: shape.binding }), test: "fields", fields, pos: shape.pos };
}

/** The names given by an arm, each one once: `when` names the parts in its test and in its arm. */
export function checkNames(shape: Shape): void {
  const seen = new Set<string>();
  const add = (name: string | undefined, pos: number) => {
    if (name && seen.has(name)) throw new CompileError(`two parts of the pattern are named ${name}`, pos, "give the same names in the test and in the arm of when");
    if (name) seen.add(name);
  };
  const visit = (s: Shape): void => {
    add(s.binding, s.pos);
    if (s.test === "list") { s.items.forEach(visit); add(s.rest?.binding, s.pos); }
    if (s.test === "fields") s.fields.forEach(f => visit(f.shape));
  };
  visit(shape);
}

/** `when(test, arm)` in place of the arm of `like`. */
export function guardedLike(e: O.Expression, expr: (e: O.Expression) => Expr): { test: O.ArrowFunctionExpression; guard: Expr; arm: O.ArrowFunctionExpression } | undefined {
  if (e.type !== "CallExpression" || e.callee.type !== "Identifier" || e.callee.name !== "when") return undefined;
  const [test, arm] = e.arguments;
  if (e.arguments.length !== 2 || test?.type !== "ArrowFunctionExpression" || arm?.type !== "ArrowFunctionExpression" || test.async || arm.async)
    return fail(e, "when takes a test and an arm", "like(pattern, when(({ x }) => x > 0, ({ x }) => ...))");
  if (test.body.type === "BlockStatement") return fail(test, "the test of when is an expression", "when(({ x }) => x > 0, ...)");
  if (test.params.length > 1) fail(test, "the test of when takes one parameter");
  return { test, guard: expr(test.body as O.Expression), arm };
}
