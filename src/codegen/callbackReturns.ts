// P8-9x: a return before the end of a callback.
//   xs.forEach(x => { if (!x) return; ... })              →  |x| { if x.is_empty() { return; } ... }
//   xs.map(x => { if (x < 0) return 0; return x; })       →  |&x| { if x < 0 { return 0; } x }
// Where the body of the callback is not the body of a closure (the comparison of sort, the loop
// that lets the errors of a callback out), the return leaves a labeled block: break 'callback 0;
import type { ArrowExpr, Block, Expr, Stmt } from "../ast.js";
import { CompileError } from "../diagnostics.js";
import { fail, rustName, type Ctx } from "./context.js";
import { inferType } from "./expr.js";
import { patternTypes } from "./iteration.js";
import { openFields } from "./narrowing.js";
import { isNone, noneTest } from "./optional.js";
import { isCopy, isFloat, isInt, isKnown, renderType, resolveType, ty, UNKNOWN, type Ty } from "./types.js";

/** The callback whose body is written: what a return before its end becomes. */
export interface CallbackReturn {
  armDepth: number;
  tries: number;
  type: Ty | undefined;
  fails: boolean;
  /** The block that the return leaves; the closure itself when there is none. */
  label?: string;
  used?: boolean;
}

/** `return value` inside a callback; `value` is the code of the value, undefined for a plain return. */
export function callbackReturnCode(to: CallbackReturn, value: string | undefined): string {
  to.used = true;
  const code = to.fails ? `Ok(${value ?? "()"})` : value;
  return `${to.label ? `break ${to.label}` : "return"}${code === undefined ? "" : " " + code};`;
}

const innerOf = (t: Ty): Ty => t.args[0] ?? UNKNOWN;
const list = (s: Stmt | undefined): Stmt[] => !s ? [] : s.kind === "Block" ? s.body : [s];

/** The statements inside one statement, without those of other functions. */
function inside(s: Stmt): Stmt[][] {
  switch (s.kind) {
    case "Block": return [s.body];
    case "IfStmt": return [list(s.then), list(s.else)];
    case "LoopStmt": case "ForOfStmt": return [list(s.body)];
    case "SwitchStmt": return s.cases.map(c => c.body);
    case "TryStmt": return [s.block.body, s.handler?.body ?? [], s.finalizer?.body ?? []];
    default: return [];
  }
}

/** A return that is not the last statement of the callback. */
export function returnsEarly(block: Block): boolean {
  const found = (stmts: Stmt[], top: boolean): boolean => stmts.some((s, i) =>
    s.kind === "ReturnStmt" ? !(top && i === stmts.length - 1) : inside(s).some(part => found(part, false)));
  return found(block.body, true);
}

/** One of the returns gives a value. */
export function returnsValue(block: Block): boolean {
  const found = (stmts: Stmt[]): boolean => stmts.some(s => s.kind === "ReturnStmt" ? !!s.value : inside(s).some(found));
  return found(block.body);
}

const leaves = (stmts: Stmt[]): boolean => {
  const last = stmts.at(-1);
  if (!last) return false;
  if (["ReturnStmt", "ThrowStmt", "LoopControl"].includes(last.kind)) return true;
  return last.kind === "Block" ? leaves(last.body) : last.kind === "IfStmt" && !!last.else && leaves(list(last.then)) && leaves(list(last.else));
};

/** The variables that a test finds present: `x`, `x !== undefined && ...`; with `absent`, those of `!x || ...`. */
function present(test: Expr, absent: boolean): string[] {
  if (test.kind === "BinaryExpr" && test.op === (absent ? "||" : "&&")) return [...present(test.left, absent), ...present(test.right, absent)];
  const none = noneTest(test);
  const subject = none ? (none.present === !absent ? none.subject : undefined)
    : absent ? (test.kind === "UnaryExpr" && test.op === "!" ? test.operand : undefined) : test;
  return subject?.kind === "Identifier" ? [subject.name] : [];
}

/**
 * The type of the value of a callback with several returns: the one that they share, an Option
 * when one of them gives undefined, a double when one of them gives a double and another 0.
 */
export function returnedType(arrow: ArrowExpr, block: Block, ctx: Ctx): Ty {
  if (arrow.returnType) return resolveType(arrow.returnType, ctx.types);
  const found: { type: Ty; value: Expr }[] = [];
  let absent = false;
  let error: CompileError | undefined;
  const infer = (e: Expr): Ty => {
    try {
      return inferType(e, ctx);
    } catch (thrown) {
      if (!(thrown instanceof CompileError)) throw thrown;
      error ??= thrown;
      return UNKNOWN;
    }
  };
  const narrow = (names: string[]): void => names.forEach(name => {
    const v = ctx.lookup(name);
    if (v?.ty.name !== "Option") return;
    const inner = innerOf(v.ty);
    ctx.declare(name, { rustName: v.rustName, ty: inner, mutable: false, ...(!isCopy(inner) && { mode: "ref" as const }) });
  });
  const walk = (stmts: Stmt[], names: string[] = []): void => {
    const undo: (() => void)[] = [];
    ctx.pushScope();
    try {
      narrow(names);
      stmts.forEach((s, i) => {
        if (s.kind === "LetDecl") {
          const t = s.type ? resolveType(s.type, ctx.types) : s.init ? infer(s.init) : UNKNOWN;
          if (s.pattern) for (const [b, bt] of patternTypes(s.pattern, t, ctx)) ctx.declare(b.name, { rustName: rustName(b.name), ty: bt, mutable: s.mutable });
          else ctx.declare(s.name, { rustName: rustName(s.name), ty: t, mutable: s.mutable });
        } else if (s.kind === "ReturnStmt") {
          if (!s.value) fail("this return needs a value, like the others of the callback", s.pos);
          if (isNone(s.value, ctx)) absent = true;
          else found.push({ type: infer(s.value), value: s.value });
        } else if (s.kind === "IfStmt") {
          const close = openFields(s.test, [s.then], ctx);
          try { walk(list(s.then), present(s.test, false)); } finally { close(); }
          walk(list(s.else));
          if (!s.else && leaves(list(s.then))) {
            undo.push(openFields(s.test, stmts.slice(i + 1), ctx));
            narrow(present(s.test, true));
          }
        } else inside(s).forEach(part => walk(part));
      });
    } finally {
      undo.reverse().forEach(close => close());
      ctx.popScope();
    }
  };
  walk(block.body);
  const known = found.filter(f => isKnown(f.type));
  if (!known.length) {
    if (error) throw error;
    return fail("the type of the value that this callback gives is not known", arrow.pos, "write it: (x: int): string => { ... }");
  }
  const inner = (t: Ty): Ty => t.name === "Option" ? innerOf(t) : t;
  absent ||= known.some(f => f.type.name === "Option");
  const literal = (e: Expr): boolean => e.kind === "Literal" || (e.kind === "UnaryExpr" && literal(e.operand));
  // return 0; next to a double, or next to a long.
  const typed = known.filter(f => !(isInt(inner(f.type)) && literal(f.value)));
  const type = inner((typed[0] ?? known[0]!).type);
  for (const f of known) {
    const t = inner(f.type);
    if (renderType(t) !== renderType(type) && !(isInt(t) && literal(f.value) && (isFloat(type) || isInt(type))))
      fail(`this callback returns \`${renderType(type)}\` and \`${renderType(t)}\``, f.value.pos, "every return of a callback gives the same type");
  }
  return absent ? ty("Option", type) : type;
}
