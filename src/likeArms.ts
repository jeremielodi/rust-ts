// P8-8b: `like(pattern, arm)` in a match list, lowered to one tree.
//
//   like([_, rest], ([first, ...others]) => ...)   →  [first, others @ ..]
//   like({ x: 0 }, ({ y }) => y)                   →  Point { x: 0, y }
//
// The first argument says what must match, and the parameter of the arrow function gives names
// to the parts. This module merges both; codegen/likePatterns.ts checks and prints the result.
import type * as O from "oxc-parser";
import type { Literal, Shape } from "./ast.js";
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
  if (isName(e, "rest")) return fail(e, "rest is the last element of a list pattern", "like([_, rest], ([first, ...others]) => ...)");
  if (e.type === "ArrayExpression") {
    const open = isName(e.elements.at(-1) ?? null, "rest");
    const items = (open ? e.elements.slice(0, -1) : e.elements).map(item =>
      !item || item.type === "SpreadElement" ? fail(item ?? e, "a list pattern has one pattern for each element", HINT) : likeShape(item, read));
    return { test: "list", items, ...(open && { rest: {} }), pos };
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
  if (e.type === "Literal" || e.type === "UnaryExpression") return { test: "literal", literal: read(e), pos };
  return fail(e, "a pattern is made of literals, _, rest, lists and objects", HINT);
}

/** Gives the names of an arrow function's parameter to the parts of the pattern. */
export function nameShape(shape: Shape, param: O.BindingPattern, seen = new Set<string>()): Shape {
  const named = (p: O.BindingPattern): string | undefined => {
    if (p.type !== "Identifier") return fail(p, "the rest of a pattern is a plain name", "[first, ...others]");
    if (p.name === "_") return undefined;
    if (seen.has(p.name)) fail(p, "the names of a pattern must be distinct");
    seen.add(p.name);
    return p.name;
  };
  if (param.type === "Identifier") return { ...shape, binding: named(param) };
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
      if (p.type === "RestElement") {
        if (!rest || i !== items.length) fail(p, "`...` must stand where the pattern has rest", "like([_, rest], ([first, ...others]) => ...)");
        rest = { binding: named(p.argument) };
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
  return { test: "fields", fields, pos: shape.pos };
}
