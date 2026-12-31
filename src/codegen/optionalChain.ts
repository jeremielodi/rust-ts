// Optional chains (lowered by ../optionalChain.ts): the value is read once, then the rest of
// the chain is mapped over it.
//
//   u?.name                 →  u.as_ref().map(|u| u.name.clone())
//   u?.address?.city        →  u.as_ref().and_then(|u| u.address.as_ref().map(|address| address.city.clone()))
//   rows[0]?.total ?? 0     →  rows.get(0).map(|row| row.total).unwrap_or(0)
//   cb?.(1);                →  if let Some(cb) = &cb { cb(1); }
//
// A place is borrowed (.as_ref()); a Copy value and the value of a call are taken as they are.
// A value that is never undefined (`u.name?.trim()` with a string) reads the chain without `?.`.
import type { Expr, OptionalExpr } from "../ast.js";
import { emitSearchRef, storedSearch } from "./storedFunctions.js";
import { rustName, type Ctx } from "./context.js";
import { leaves } from "./errors.js";
import { ATOM, UNARY, emitExpr, emitOwned, emitRecordRef, inferType, wrap } from "./expr.js";
import { isCopy, isInt, renderType, ty, UNKNOWN, type Ty } from "./types.js";

export type OptionalRoute =
  | { kind: "plain" }
  | { kind: "option" | "index"; inner: Ty; borrowed: boolean };

const isPlace = (e: Expr): boolean => e.kind === "Identifier" || e.kind === "ThisExpr" ||
  (e.kind === "MemberExpr" && isPlace(e.object)) || (e.kind === "IndexExpr" && isPlace(e.object));

/** `list.find(...)`: the element found is borrowed rather than copied (`.cloned()`). */
const isFind = (e: Expr, ctx: Ctx): boolean => e.kind === "CallExpr" && e.callee.kind === "MemberExpr" &&
  (e.callee.property === "find" || e.callee.property === "findLast") && inferType(e.callee.object, ctx).name === "Vec";

/** How the value is tested: an Option, an element of an array (`rows[0]?.`), or never undefined. */
export function optionalRoute(e: OptionalExpr, ctx: Ctx): OptionalRoute {
  const t = inferType(e.value, ctx);
  if (t.name === "Option") {
    const inner = t.args[0] ?? UNKNOWN;
    return { kind: "option", inner, borrowed: (isPlace(e.value) || isFind(e.value, ctx)) && !isCopy(inner) };
  }
  if (e.value.kind === "IndexExpr" && inferType(e.value.object, ctx).name === "Vec") {
    const inner = t;
    return { kind: "index", inner, borrowed: !isCopy(inner) };
  }
  return { kind: "plain" };
}

/** Runs `action` with the binding of the chain declared. */
export function withBinding<T>(e: OptionalExpr, route: Exclude<OptionalRoute, { kind: "plain" }>, ctx: Ctx, action: () => T): T {
  ctx.pushScope();
  try {
    ctx.declare(e.binding, { rustName: rustName(e.binding), ty: route.inner, mutable: false, ...(route.borrowed && { mode: "ref" as const }) });
    return action();
  } finally {
    ctx.popScope();
  }
}

export function optionalChainType(e: OptionalExpr, ctx: Ctx): Ty {
  const route = optionalRoute(e, ctx);
  if (route.kind === "plain") return inferType(e.plain, ctx);
  const t = withBinding(e, route, ctx, () => inferType(e.then, ctx));
  return t.name === "Option" ? t : ty("Option", t);
}

/** The value as an Option: `u.as_ref()`, `rows.get(0)`, `count`. */
function source(e: OptionalExpr, route: Exclude<OptionalRoute, { kind: "plain" }>, ctx: Ctx): string {
  if (route.kind === "index" && e.value.kind === "IndexExpr") {
    const indexTy = inferType(e.value.index, ctx);
    const index = indexTy.name === "usize" || e.value.index.kind === "Literal" ? emitExpr(e.value.index, ctx)
      : `${wrap(e.value.index, ctx, UNARY)} as usize`;
    if (!isInt(indexTy)) return emitExpr(e.value, ctx); // reported by the index itself
    return `${wrap(e.value.object, ctx, ATOM)}.get(${index})${route.borrowed ? "" : ".copied()"}`;
  }
  if (route.borrowed && isFind(e.value, ctx)) {
    const search = storedSearch(e.value, ctx);
    if (search) return emitSearchRef(search, search, ctx);
    const found = emitExpr(e.value, ctx);
    return found.endsWith(".cloned()") ? found.slice(0, -".cloned()".length) : found;
  }
  if (route.borrowed) return emitRecordRef(e.value, ctx) ?? `${wrap(e.value, ctx, ATOM)}.as_ref()`;
  return wrap(e.value, ctx, ATOM);
}

/**
 * `a?.city === "Lyon"` → `a.as_ref().is_some_and(|a| a.city == "Lyon")`: compared inside the
 * chain, without a copy; `!==` is its negation (undefined differs from any value).
 */
export function emitOptionalComparison(e: Extract<Expr, { kind: "BinaryExpr" }>, ctx: Ctx): string | undefined {
  if (e.op !== "===" && e.op !== "!==") return undefined;
  const [chain, other] = e.left.kind === "OptionalExpr" ? [e.left, e.right] : e.right.kind === "OptionalExpr" ? [e.right, e.left] : [];
  if (!chain || !other) return undefined;
  // A literal, or a value read in place that is never undefined.
  const simple = other.kind === "Literal" || ((other.kind === "Identifier" || other.kind === "MemberExpr") && isPlace(other));
  if (leaves(chain, ctx)) return undefined;
  if (!simple || (other.kind === "Literal" && other.litKind !== "number" && other.litKind !== "string" && other.litKind !== "boolean")) return undefined;
  if (other.kind !== "Literal" && inferType(other, ctx).name === "Option") return undefined;
  const test = compareInside(chain, other, ctx);
  if (!test) return undefined;
  return e.op === "===" ? test : `!${test}`;
}

function compareInside(chain: OptionalExpr, other: Expr, ctx: Ctx): string | undefined {
  const route = optionalRoute(chain, ctx);
  if (route.kind === "plain") return undefined;
  const value = source(chain, route, ctx);
  const binding = rustName(chain.binding);
  const body = withBinding(chain, route, ctx, () => {
    if (chain.then.kind === "OptionalExpr") return compareInside(chain.then, other, ctx);
    if (inferType(chain.then, ctx).name === "Option") return undefined;
    return emitExpr({ kind: "BinaryExpr", op: "===", left: chain.then, right: other, pos: chain.pos }, ctx);
  });
  return body === undefined ? undefined : `${value}.is_some_and(|${binding}| ${body})`;
}

/** `cb?.(1)`, `logger?.info("x")`: a chain that ends with a call, allowed as a statement. */
export function isOptionalCall(e: Expr): boolean {
  return e.kind === "OptionalExpr" && (e.then.kind === "CallExpr" || isOptionalCall(e.then));
}

export function emitOptionalChain(e: OptionalExpr, ctx: Ctx, expected?: Ty): string {
  const route = optionalRoute(e, ctx);
  if (route.kind === "plain") {
    if (ctx.discarded !== e) return emitExpr(e.plain, ctx, expected);
    ctx.discarded = e.plain;
    try {
      return emitExpr(e.plain, ctx);
    } finally {
      ctx.discarded = e;
    }
  }
  const value = source(e, route, ctx);
  const binding = rustName(e.binding);
  // cb?.(1); logger?.info("x"); as a statement: nothing to give back.
  if (ctx.discarded === e) {
    const body = withBinding(e, route, ctx, () => {
      ctx.discarded = e.then;
      try {
        return emitExpr(e.then, ctx);
      } finally {
        ctx.discarded = e;
      }
    });
    return `if let Some(${binding}) = ${value} { ${body}; }`;
  }
  const t = withBinding(e, route, ctx, () => inferType(e.then, ctx));
  const body = withBinding(e, route, ctx, () => emitOwned(e.then, ctx, t.name === "Option" ? t : expected?.name === "Option" ? expected.args[0] : undefined));
  // The error of the call leaves the function or the try block: a closure cannot do that.
  if (leaves(e.then, ctx)) return `match ${value} { Some(${binding}) => ${t.name === "Option" ? body : `Some(${body})`}, None => None }`;
  return `${value}.${t.name === "Option" ? "and_then" : "map"}(|${binding}| ${body})`;
}

/** An omitted optional callback (`notify?.(name)` in the function): `None::<fn(&str) -> ()>`, a type rustc can name. */
export function omittedArgument(param: { ty: Ty; input?: Ty }): string {
  const inner = param.input ?? (param.ty.name === "Option" ? param.ty.args[0] : undefined);
  if (inner?.name !== "Fn") return "None";
  return `None::<${renderType(inner).replace(/^impl Fn\(/, "fn(")}>`;
}
