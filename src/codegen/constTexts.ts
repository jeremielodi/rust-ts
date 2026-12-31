// Texts in @const functions, and local constants computed by rustc (P8-6):
//
//   /** @const */ function size(n: int): string { return n > 9 ? "big" : "small"; }
//     →  const fn size(n: i32) -> &'static str { if n > 9 { "big" } else { "small" } }
//   /** @const */ const SIDE = width(range(9, 4)) * 2;   (inside a function)
//     →  const SIDE: i32 = width(range(9, 4)) * 2;
//
// rustc cannot build a String: a text of a @const function is one of its literals or parameters.
// Elsewhere the result of the call is a String, as any text of the program.
import type { BinaryExpr, CallExpr, Expr, FnDecl, LetDecl } from "../ast.js";
import { checkConstValue } from "./constFunctions.js";
import { fail, forEachExpr, type Ctx, type FnSig } from "./context.js";
import { emitExpr, emitOwned, inferType, rustStringLiteral } from "./expr.js";
import { emitCondition } from "./truthiness.js";
import { moduleConstants } from "./moduleConstants.js";
import { isCopy, isString, renderType, resolveType } from "./types.js";

const isText = (e: Expr): boolean => e.kind === "Literal" && e.litKind === "string";

/** The texts are borrowed: the ownership pass leaves these parameters alone. */
export function lendConstTexts(sig: FnSig): void {
  for (const p of sig.params) if (isString(p.ty)) Object.assign(p, { mode: "ref", fixed: true });
}

/** A text in a `const fn`: a `&str`. */
export function constText(e: Expr, ctx: Ctx): string | undefined {
  if (!ctx.inConst || !isString(inferType(e, ctx))) return undefined;
  if (e.kind === "Literal") return rustStringLiteral(String(e.value));
  if (e.kind === "ConditionalExpr") return `if ${emitCondition(e.test, ctx)} { ${constText(e.then, ctx)} } else { ${constText(e.else, ctx)} }`;
  return emitExpr(e, ctx);
}

/** `kind === "big"` → `matches!(kind.as_bytes(), b"big")`: Rust compares texts only at run time, but matches bytes in a `const fn`. */
export function constTextTest(e: BinaryExpr, ctx: Ctx): string | undefined {
  if (!ctx.inConst || !["==", "===", "!=", "!=="].includes(e.op) || !isString(inferType(e.left, ctx))) return undefined;
  const [value, text] = isText(e.right) ? [e.left, e.right] : [e.right, e.left];
  return `${e.op.startsWith("!") ? "!" : ""}matches!(${value.kind === "Identifier" ? constText(value, ctx) : `(${constText(value, ctx)})`}.as_bytes(), ${bytes(text)})`;
}

const bytes = (e: Expr): string => 'b"' + [...Buffer.from(String((e as Expr & { kind: "Literal" }).value), "utf8")]
  .map(b => b >= 32 && b < 127 && b !== 34 && b !== 92 ? String.fromCharCode(b) : "\\x" + b.toString(16).padStart(2, "0")).join("") + '"';

export const isConstTextTest = (e: BinaryExpr, ctx: Ctx): boolean =>
  ["==", "===", "!=", "!=="].includes(e.op) && isString(inferType(e.left, ctx)) && (isText(e.left) || isText(e.right));

/** The call gives a `&str`, where the program expects a String. */
export const givesConstText = (e: CallExpr, ctx: Ctx): boolean => {
  const sig = !ctx.inConst && e.callee.kind === "Identifier" && !ctx.lookup(e.callee.name) ? ctx.fns.get(e.callee.name) : undefined;
  return !!sig?.constant && isString(sig.ret);
};

/** `const fn pick<'a>(a: &'a str, b: &'a str) -> &'a str`. */
export function constTextHeader(fn: FnDecl, sig: FnSig, params: string[]): { params: string[]; ret: string; lifetime: boolean } | undefined {
  if (!fn.constant || !isString(sig.ret)) return undefined;
  const lifetime = sig.params.some(p => isString(p.ty));
  return { params: params.map((p, i) => isString(sig.params[i]!.ty) ? p.replace(": &str", ": &'a str") : p), ret: lifetime ? " -> &'a str" : " -> &'static str", lifetime };
}

/** A variable of a @const function that holds a text, or a local constant. */
export function emitConstLet(s: LetDecl, ctx: Ctx): string | undefined {
  if (!s.init) return undefined;
  if (s.constant) return emitLocalConstant(s, s.init, ctx);
  if (!ctx.inConst || !isString(s.type ? resolveType(s.type, ctx.types) : inferType(s.init, ctx))) return undefined;
  const init = constText(s.init, ctx)!;
  ctx.declare(s.name, { rustName: s.name, ty: inferType(s.init, ctx), mutable: s.mutable, decl: s, mode: "ref" });
  return `let ${s.mutable && ctx.mutated.has(s) ? "mut " : ""}${s.name} = ${init};`;
}

const localConstants = new WeakSet<object>();

function emitLocalConstant(s: LetDecl, init: Expr, ctx: Ctx): string {
  // A Rust const sees no variable of the function around it.
  forEachExpr([{ kind: "ExprStmt", expr: init, pos: init.pos }], e => {
    if (e.kind === "ThisExpr") fail("`this` is not known at compile time", e.pos);
    const v = e.kind === "Identifier" ? ctx.lookup(e.name) : undefined;
    if (v && !localConstants.has(v.decl ?? v) && !moduleConstants(ctx).get((e as { name: string }).name)?.literal)
      fail(`\`${(e as { name: string }).name}\` is not known at compile time`, e.pos, "a @const variable reads literals, other @const variables and @const functions");
  });
  const t = s.type ? resolveType(s.type, ctx.types) : inferType(init, ctx);
  const outer = ctx.inConst;
  ctx.inConst = true;
  try {
    checkConstValue(init, t, ctx);
    const text = isString(t);
    const code = text ? constText(init, ctx)! : emitOwned(init, ctx, t);
    const name = ctx.freshName(s.name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toUpperCase());
    localConstants.add(s);
    ctx.declare(s.name, { rustName: name, ty: t, mutable: false, decl: s, ...(text && { mode: "ref" as const }) });
    return `const ${name}: ${text ? "&str" : renderType(t, ctx.uses)} = ${code};`;
  } finally {
    ctx.inConst = outer;
  }
}
