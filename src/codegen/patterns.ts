// Destructuring in the generated code, after destructuring.ts: the defaults of the bindings and
// the bindings that nothing reads.
//
//   const { page = 1 } = options;   →  let page = options.page.unwrap_or(1);   (page?: int)
//   const [first = 0] = list;       →  let first = list.get(0).copied().unwrap_or(0);
//   const { size = 10 } = options;  →  let size = options.size;                (size: int, never missing)
//   const { id, name } = row;       →  let &Row { id, .. } = row;              (name is never read)
import type { BinaryExpr, BindingPattern, Expr, LetDecl } from "../ast.js";
import { forEachExpr, type Ctx } from "./context.js";
import { ATOM, cheapDefault, checkFieldValue, emitOwned, inferType, wrap } from "./expr.js";
import { isCopy, isKnown, type Ty } from "./types.js";

/** The type of a default on a value that is never missing: the value's own type. */
export function patternDefaultType(e: BinaryExpr, ctx: Ctx): Ty | undefined {
  if (!e.patternDefault) return undefined;
  const t = inferType(e.left, ctx);
  return isKnown(t) && t.name !== "Option" ? t : undefined;
}

/** The value of a binding with a default, or undefined when `??` applies as written. */
export function emitPatternDefault(e: BinaryExpr, ctx: Ctx): string | undefined {
  if (!e.patternDefault) return undefined;
  const left = e.left;
  if (left.kind === "IndexExpr") {
    const list = inferType(left.object, ctx);
    if (list.name === "Vec" && left.index.kind === "Literal") {
      // An element past the end is undefined in JavaScript: the default replaces it.
      const item = list.args[0]!;
      checkFieldValue(e.right, item, "the default value", ctx);
      const get = `${wrap(left.object, ctx, ATOM)}.get(${left.index.raw}).${isCopy(item) ? "copied" : "cloned"}()`;
      const fallback = emitOwned(e.right, ctx, item);
      return cheapDefault(e.right) ? `${get}.unwrap_or(${fallback})` : `${get}.unwrap_or_else(|| ${fallback})`;
    }
  }
  // A field that is never missing: JavaScript never evaluates the default.
  if (patternDefaultType(e, ctx)) return emitOwned(left, ctx);
  return undefined;
}

/** The pattern without the bindings that the rest of the block never reads, or undefined if none is read. */
export function readPattern(s: LetDecl, pattern: BindingPattern, ctx: Ctx): BindingPattern | undefined {
  const following = ctx.following.get(s);
  if (!following) return pattern;
  const used = new Set<string>();
  forEachExpr(following, e => {
    if (e.kind === "Identifier") used.add(e.name);
  });
  if (pattern.kind === "ObjectPattern") {
    const props = pattern.props.filter(b => used.has(b.name));
    return props.length ? { ...pattern, props } : undefined;
  }
  const elems = pattern.elems.map(b => (b && used.has(b.name) ? b : undefined));
  return elems.some(b => b) ? { ...pattern, elems } : undefined;
}

/** A destructuring whose bindings are all unused: only the value, if it has effects. */
export function unusedPattern(init: Expr, ctx: Ctx): string {
  if (init.kind === "Identifier" || init.kind === "ThisExpr" || init.kind === "MemberExpr" || init.kind === "IndexExpr") return "";
  return `let _ = ${emitOwned(init, ctx)};`;
}
