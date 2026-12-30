// Functions that the Rust compiler runs: `/** @const */ function square(n: int): int`.
//
//   function square(n) { ... }       →  const fn square(n: i32) -> i32 { ... }
//   const LIMIT = square(12) + 1;    →  const LIMIT: i32 = square(12) + 1;
//   const TABLE = crcTable();        →  static TABLE_STATIC: [u32; 256] = crc_table();
//
// rustc computes the constant while it builds the program, and a `throw` that it reaches stops
// the build. Such a function only holds what a `const fn` accepts: numbers, booleans, fixed arrays
// of them, conditions, loops and calls to other @const functions. The rest is refused here.
import { isNonNull } from "../nonNull.js";
import type { Expr, FnDecl, Stmt } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { constEnumTest, isConstMath, isEnumMember } from "./constMath.js";
import { isConstTextTest } from "./constTexts.js";
import { inferType } from "./expr.js";
import { mathFunction } from "./math.js";
import { integerMethod } from "./integers.js";
import { moduleConstants } from "./moduleConstants.js";
import { isFloat, isInt, isKnown, isNumeric, isString, renderType, resolveType, type Ty } from "./types.js";

const HINT = "a @const function works on numbers, booleans, enums, literal texts, and fixed arrays and objects of them";

/** A type that rustc can compute: a number, a boolean, or a FixedArray of them. */
const isConstType = (t: Ty): boolean => t.name === "Vec" ? !!t.size && isConstType(t.args[0]!) : isNumeric(t) || t.name === "bool" || !!t.enum;

/** An object of numbers and booleans, without methods: `{ from: 1, to: 2 }`. */
function isConstStruct(t: Ty, ctx: Ctx): boolean {
  const info = ctx.types.get(t.name);
  return !!info && !info.isClass && !info.isTrait && !info.enumInfo && !info.unionInfo && !info.parameter && !info.typeParams &&
    info.fields.size > 0 && [...info.fields.values()].every(f => !f.boxedLink && !f.optional && (isConstType(f.ty) || isConstStruct(f.ty, ctx)));
}

/** An object that would be copied: a `const fn` cannot call clone(). */
function refuseCopy(e: Expr | undefined, ctx: Ctx): void {
  if (!e || !isConstStruct(inferType(e, ctx), ctx) || e.kind === "ObjectExpr" || e.kind === "CallExpr") return;
  const v = e.kind === "Identifier" ? ctx.lookup(e.name) : undefined;
  if (e.kind !== "Identifier" || ctx.reused.has(e) || !v?.decl || !("init" in v.decl)) fail("the copy of an object cannot run at compile time", e.pos, "build a new object from its fields");
}

function checkType(t: Ty, what: string, pos: number, ctx: Ctx): void {
  if (!isString(t) && !isConstType(t) && !isConstStruct(t, ctx)) fail(`${what} cannot be computed at compile time${isKnown(t) ? `: \`${renderType(t)}\`` : ""}`, pos, HINT);
}

/** Checks the body of a @const function: what is left is valid in a Rust `const fn`. */
export function checkConstFunction(fn: FnDecl, ctx: Ctx): void {
  const sig = ctx.fns.get(fn.name);
  if (!sig) return;
  if (fn.async || fn.generator || fn.typeParams?.some(p => !p.const) || fn.cAbi || fn.testName || fn.blanket || fn.name === "main")
    fail(`\`${fn.name}\` cannot be a @const function`, fn.pos, "@const applies to a plain function: not async, generic, extern or main");
  if (fn.body.contracts?.length) fail("a @const function has no contracts yet", fn.pos, "throw an error in the body");
  ctx.pushScope();
  fn.params.forEach((p, i) => {
    const param = sig.params[i]!;
    if (p.rest || p.defaultValue || p.optional || p.pattern) fail("a parameter of a @const function is a plain name", p.pos);
    checkType(param.ty, `the parameter \`${p.name}\``, p.pos, ctx);
    ctx.declare(p.name, { rustName: p.name, ty: param.ty, mutable: false });
  });
  if (sig.ret.name !== "()") checkType(sig.ret, "the result", fn.pos, ctx);
  const stmts = (list: Stmt[]): void => list.forEach(stmt);
  const scoped = (run: () => void): void => {
    ctx.pushScope();
    run();
    ctx.popScope();
  };
  const stmt = (s: Stmt): void => {
    switch (s.kind) {
      case "LetDecl": {
        if (s.pattern || s.using) fail("a variable of a @const function is a plain name", s.pos);
        if (s.init) expr(s.init);
        const t = s.type ? resolveType(s.type, ctx.types) : inferType(s.init!, ctx);
        checkType(t, `\`${s.name}\``, s.pos, ctx);
        refuseCopy(s.init, ctx);
        ctx.declare(s.name, { rustName: s.name, ty: t, mutable: s.mutable, decl: s });
        return;
      }
      case "ReturnStmt": if (s.value) { expr(s.value); refuseCopy(s.value, ctx); } return;
      case "ExprStmt": expr(s.expr, true); return;
      case "Block": return scoped(() => stmts(s.body));
      case "IfStmt": expr(s.test); scoped(() => stmt(s.then)); if (s.else) scoped(() => stmt(s.else!)); return;
      case "LoopStmt":
        return scoped(() => {
          if (s.init) stmt(s.init);
          if (s.test) expr(s.test);
          if (s.update) expr(s.update, true);
          stmt(s.body);
        });
      case "SwitchStmt":
        if (isString(inferType(s.subject, ctx))) fail("a switch on a text cannot run at compile time", s.pos, 'compare the text: if (kind === "big") { ... }');
        expr(s.subject);
        for (const c of s.cases) scoped(() => { c.tests.forEach(t => expr(t)); stmts(c.body); });
        return;
      case "LoopControl": return;
      case "ThrowStmt":
        if (s.rethrow || s.message.kind !== "Literal") fail("the error of a @const function has a literal message", s.pos, 'throw new Error("message");');
        return;
      case "ForOfStmt": return fail("for...of cannot run at compile time", s.pos, "for (let i = 0; i < xs.length; i++) { ... }");
      default: return fail("this statement cannot run at compile time", s.pos, HINT);
    }
  };
  const expr = (e: Expr, statement = false): void => checkExpr(e, ctx, statement, true);
  stmts(fn.body.body);
  ctx.popScope();
}

/** `body`: inside a @const function, where Math and the comparison of enums have their own code. */
function checkExpr(e: Expr, ctx: Ctx, statement = false, body = false): void {
  const visit = (x: Expr): void => checkExpr(x, ctx, false, body);
  const refuse = (what: string, hint = HINT): never => fail(`${what} cannot run at compile time`, e.pos, hint);
  switch (e.kind) {
    case "Literal":
      return;
    case "Identifier":
      if (ctx.lookup(e.name)) return;
      if (!moduleConstants(ctx).get(e.name)?.literal) refuse(`\`${e.name}\``, "read a parameter, a local variable or a constant known at compile time");
      return;
    case "UnaryExpr": return visit(e.operand);
    case "BinaryExpr":
      if (isString(inferType(e, ctx))) refuse("building a text", "choose between literal texts");
      if (isString(inferType(e.left, ctx)) && !(body && isConstTextTest(e, ctx))) refuse("this comparison", 'compare with a literal: kind === "big"');
      if (inferType(e.left, ctx).enum && !(body && constEnumTest(e, ctx))) refuse("this comparison", "compare with a member: color === Color.Red");
      visit(e.left);
      visit(e.right);
      if (e.op === "**" && isFloat(inferType(e, ctx))) refuse("`**` on a double", "multiply the value by itself");
      return;
    case "ConditionalExpr": [e.test, e.then, e.else].forEach(visit); return;
    case "AssignExpr":
      if (!statement) refuse("an assignment inside an expression", "write it as a statement");
      if (e.target.kind !== "Identifier" && e.target.kind !== "IndexExpr") refuse("this assignment");
      if (e.target.kind === "Identifier") {
        if (!ctx.lookup(e.target.name)) refuse(`changing \`${e.target.name}\``);
      } else visit(e.target);
      return visit(e.value);
    case "IndexExpr":
      if (e.optional) refuse("`?.`");
      visit(e.object);
      return visit(e.index);
    case "ObjectExpr": e.fields.forEach(f => { visit(f.value); refuseCopy(f.value, ctx); }); return;
    case "ArrayExpr": e.items.forEach(i => visit(i.value)); return;
    case "MemberExpr":
      if (isEnumMember(e, ctx)) return;
      if (!e.optional && !e.nonNull && isConstStruct(inferType(e.object, ctx), ctx)) return visit(e.object);
      if (e.property !== "length" || !inferType(e.object, ctx).size) refuse(`\`${e.property}\``);
      return visit(e.object);
    case "CastExpr": {
      if (isNonNull(e)) return refuse("the assertion !");
      const filled = filledItem(e.value);
      checkType(resolveType(e.target, ctx.types), "this type", e.pos, ctx);
      return visit(filled ?? e.value);
    }
    case "CallExpr": {
      const c = e.callee;
      if (e.awaited || e.args.some(a => a.kind === "SpreadExpr" || a.kind === "ArrowExpr")) refuse("this call");
      if (c.kind === "Identifier") {
        if (!ctx.fns.get(c.name)?.constant || ctx.lookup(c.name)) refuse(`\`${c.name}\``, `mark it: /** @const */ function ${c.name}`);
      } else if (mathFunction(e, ctx)) {
        const name = mathFunction(e, ctx)!;
        if (!body || !isConstMath(e, name, ctx)) refuse(`Math.${name}`, "at compile time: max, min, abs, floor, ceil and trunc, and sign and pow of integers");
      } else if (c.kind === "MemberExpr" && !filledItem(e)) {
        const t = inferType(c.object, ctx);
        const method = isInt(t) ? integerMethod(c, t, ctx) : undefined;
        if (!method || !isConstType(method.ret)) refuse(`\`${c.property}\``);
        visit(c.object);
      } else refuse("this call", "new Array<int>(16).fill(0) as FixedArray<int, 16>");
      e.args.forEach(visit);
      return;
    }
    default: refuse("this expression");
  }
}

/** The value of `new Array<int>(64).fill(0)`: `[0; 64]` once it is seen as a FixedArray. */
function filledItem(e: Expr): Expr | undefined {
  if (e.kind !== "CallExpr" || e.callee.kind !== "MemberExpr" || e.callee.property !== "fill" || e.args.length !== 1) return undefined;
  const made = e.callee.object;
  return made.kind === "NewExpr" && made.className === "Array" && made.args[0]?.kind === "Literal" ? e.args[0] : undefined;
}

/** The value of a local constant. */
export function checkConstValue(e: Expr, t: Ty, ctx: Ctx): void {
  checkType(t, "this value", e.pos, ctx);
  checkExpr(e, ctx, false, true);
  refuseCopy(e, ctx);
}

/** The expression calls a @const function. */
export function callsConst(e: Expr, ctx: Ctx): boolean {
  let found = false;
  const walk = (n: unknown): void => {
    if (found || !n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(walk);
    const x = n as Expr;
    if (x.kind === "CallExpr" && x.callee.kind === "Identifier" && ctx.fns.get(x.callee.name)?.constant) found = true;
    else Object.values(n).forEach(walk);
  };
  walk(e);
  return found;
}

/**
 * The initializer of a module constant that rustc computes: it calls a @const function, and
 * holds nothing that needs the program to run. Otherwise it stays a LazyLock.
 */
export function isConstInit(e: Expr, t: Ty, ctx: Ctx): boolean {
  if (!(isConstType(t) || isString(t)) || !callsConst(e, ctx)) return false;
  try {
    checkExpr(e, ctx);
    return true;
  } catch {
    return false;
  }
}
