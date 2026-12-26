// Optional chains, lowered right after parsing: each `?.` link becomes an OptionalExpr whose
// `then` reads the value under a name, once it is known to be set.
//
//   u?.address?.city   →  Optional(u, u ⇒ Optional(u.address, address ⇒ address.city))
//   rows[0]?.name      →  Optional(rows[0], row ⇒ row.name)
//   cb?.(1)            →  Optional(cb, cb ⇒ cb(1))
//
// The code generator (codegen/optionalChain.ts) reads the value with .as_ref() / .get(i), and
// the chain becomes .map(...) or .and_then(...); a value that is never undefined keeps `plain`.
import type { Expr, OptionalExpr } from "./ast.js";

type Link = Extract<Expr, { kind: "MemberExpr" | "IndexExpr" | "CallExpr" }>;

const isLink = (e: Expr): e is Link => e.kind === "MemberExpr" || e.kind === "IndexExpr" || e.kind === "CallExpr";
const childOf = (e: Link): Expr => e.kind === "CallExpr" ? e.callee : e.object;

/** A copy of a link with another child; `tested`: without its `?.`, lowered now. */
function relink(e: Link, child: Expr, tested: boolean): Link {
  const copy = { ...e } as Link & { optional?: boolean };
  if (tested) delete copy.optional;
  if (copy.kind === "CallExpr") copy.callee = child;
  else copy.object = child;
  return copy;
}

/** The name under which `then` reads the value: `u`, `address`, `row` for rows[0], `found` for find(...), `value`. */
function bindingName(value: Expr): string {
  if (value.kind === "Identifier") return value.name;
  if (value.kind === "MemberExpr") return value.property;
  if (value.kind === "IndexExpr" && value.object.kind === "Identifier") {
    const name = value.object.name;
    return /[^s]s$/.test(name) && name.length > 3 ? name.slice(0, -1) : "item";
  }
  if (value.kind === "IndexExpr" && value.object.kind === "MemberExpr" && /[^s]s$/.test(value.object.property))
    return value.object.property.slice(0, -1);
  if (value.kind === "CallExpr" && value.callee.kind === "MemberExpr" && value.callee.property === "find") return "found";
  return "value";
}

/** The identifiers that the links read besides their value: the arguments and the indices. */
function namesRead(links: Link[]): Set<string> {
  const names = new Set<string>();
  const visit = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(visit);
    const e = node as { kind?: string; name?: string };
    if (e.kind === "Identifier" && e.name) names.add(e.name);
    for (const value of Object.values(node)) visit(value);
  };
  for (const l of links) {
    if (l.kind === "CallExpr") visit(l.args);
    if (l.kind === "IndexExpr") visit(l.index);
  }
  return names;
}

/** Lowers the `?.` links of a chain, from the first one: the value before it is tested first. */
export function lowerOptionalChain(e: Expr): Expr {
  const links: Link[] = [];
  for (let n = e; isLink(n); n = childOf(n)) links.push(n);
  // The links from the outermost; the first `?.` evaluated is the innermost one.
  let at = links.length - 1;
  while (at >= 0 && !(links[at] as { optional?: boolean }).optional) at--;
  if (at < 0) return e;
  const value = childOf(links[at]!);
  const above = links.slice(0, at + 1);
  let binding = bindingName(value);
  if (namesRead(above).has(binding)) binding += "Value";
  const rebuild = (child: Expr): Expr => above.reduceRight<Expr>((inner, link, i) => relink(link, inner, i === at), child);
  const read: Expr = { kind: "Identifier", name: binding, pos: value.pos };
  const optional: OptionalExpr = {
    kind: "OptionalExpr", value, binding, pos: e.pos,
    then: lowerOptionalChain(rebuild(read)),
    plain: lowerOptionalChain(rebuild(value)),
  };
  return optional;
}
