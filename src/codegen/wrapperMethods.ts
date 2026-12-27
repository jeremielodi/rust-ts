// P7-3: the combinators of Option and Result (map, andThen, okOr, mapErr...),
// and error conversion through `static from(e: Other): MyError` (`impl From`).
// The receiver is consumed as in Rust: rust-ts clones it when it is used again.
// isSomeAnd, isOkAnd and isErrAnd only look at the value, through as_ref().

import type { ArrowExpr, CallExpr, ClassDecl, MemberExpr } from "../ast.js";
import { fail, rustName, type Ctx, type TypeInfo } from "./context.js";
import { callbackType, emitOwned, inferType, rustStringLiteral, usesName } from "./expr.js";
import { requireBound } from "./generics.js";
import { BOOL, isCopy, isKnown, renderType, ty, UNKNOWN, type Ty } from "./types.js";

type Family = "Option" | "Result";

interface Spec {
  family: Family;
  /** Closure parameters: the value (`owned`), a reference to it (`ref`), or none. */
  closure?: "owned" | "ref" | "none";
  /** The closure receives the error of a Result, not its value. */
  onError?: boolean;
  /** The closure reads the value through as_ref() and the receiver is not consumed. */
  borrows?: boolean;
  args: 0 | 1;
}

const OPTION: Record<string, Spec> = {
  map: { family: "Option", closure: "owned", args: 1 },
  andThen: { family: "Option", closure: "owned", args: 1 },
  filter: { family: "Option", closure: "ref", args: 1 },
  okOr: { family: "Option", args: 1 },
  unwrapOrElse: { family: "Option", closure: "none", args: 1 },
  unwrapOrDefault: { family: "Option", args: 0 },
  or: { family: "Option", args: 1 },
  orElse: { family: "Option", closure: "none", args: 1 },
  isSomeAnd: { family: "Option", closure: "ref", borrows: true, args: 1 },
};

const RESULT: Record<string, Spec> = {
  map: { family: "Result", closure: "owned", args: 1 },
  mapErr: { family: "Result", closure: "owned", onError: true, args: 1 },
  andThen: { family: "Result", closure: "owned", args: 1 },
  orElse: { family: "Result", closure: "owned", onError: true, args: 1 },
  ok: { family: "Result", args: 0 },
  err: { family: "Result", args: 0 },
  unwrapOrElse: { family: "Result", closure: "owned", onError: true, args: 1 },
  unwrapOrDefault: { family: "Result", args: 0 },
  unwrapErr: { family: "Result", args: 0 },
  expectErr: { family: "Result", args: 1 },
  isOkAnd: { family: "Result", closure: "ref", borrows: true, args: 1 },
  isErrAnd: { family: "Result", closure: "ref", onError: true, borrows: true, args: 1 },
};

function spec(t: Ty, method: string): Spec | undefined {
  const table = t.name === "Option" ? OPTION : t.name === "Result" ? RESULT : undefined;
  return table && Object.hasOwn(table, method) ? table[method] : undefined;
}

/** The names offered in diagnostics, after the methods that already existed. */
export function wrapperMethodNames(t: Ty): string[] {
  return Object.keys(t.name === "Option" ? OPTION : RESULT);
}

/** Whether the call moves its receiver (rust-ts clones it when it is used again). */
export function wrapperConsumes(t: Ty, method: string): boolean {
  const s = spec(t, method);
  return !!s && !s.borrows;
}

const inner = (t: Ty, i = 0): Ty => t.args[i] ?? UNKNOWN;

/** The type the closure receives. */
function closureInput(t: Ty, s: Spec): Ty[] {
  if (s.closure === "none" || !s.closure) return [];
  return [inner(t, s.onError ? 1 : 0)];
}

function arrowOf(e: CallExpr, method: string): ArrowExpr {
  const arg = e.args[0];
  if (arg?.kind !== "ArrowExpr") fail(`\`${method}\` takes an arrow function`, e.pos, `${method}(value => ...)`);
  if (arg.async) fail("async callbacks are not supported yet", arg.pos);
  return arg;
}

/** The type of `x.method(...)`, or undefined when the method is not one of these. */
export function wrapperMethodType(e: CallExpr, c: MemberExpr, t: Ty, ctx: Ctx, expected?: Ty): Ty | undefined {
  const s = spec(t, c.property);
  if (!s) return undefined;
  const T = inner(t), E = inner(t, 1);
  const result = (): Ty => callbackType(arrowOf(e, c.property), closureInput(t, s), ctx);
  switch (c.property) {
    case "map": return t.name === "Option" ? ty("Option", result()) : ty("Result", result(), E);
    case "mapErr": return ty("Result", T, result());
    case "andThen": case "orElse": {
      if (t.name === "Option" && c.property === "orElse") return t;
      const r = result();
      // A closure that only gives None or Err(...) leaves a part unknown: the receiver or the expected type fills it.
      const family = t.name as Family;
      if (r.name !== family) {
        if (isKnown(r)) fail(`the arrow function of \`${c.property}\` must give an ${family}, not \`${renderType(r)}\``, e.pos);
        return expected?.name === family ? expected : t;
      }
      if (family === "Option") return isKnown(inner(r)) ? r : expected?.name === "Option" ? expected : ty("Option", UNKNOWN);
      const ok = isKnown(inner(r)) ? inner(r) : c.property === "orElse" ? T : expected?.name === "Result" ? inner(expected) : UNKNOWN;
      const err = isKnown(inner(r, 1)) ? inner(r, 1) : c.property === "andThen" ? E : expected?.name === "Result" ? inner(expected, 1) : UNKNOWN;
      return ty("Result", ok, err);
    }
    case "filter": case "or": return t;
    case "okOr": {
      const err = expected?.name === "Result" && isKnown(inner(expected, 1)) ? inner(expected, 1) : e.args[0] ? inferType(e.args[0], ctx) : UNKNOWN;
      return ty("Result", T, err);
    }
    case "unwrapOrElse": case "unwrapOrDefault": return T;
    case "ok": return ty("Option", T);
    case "err": return ty("Option", E);
    case "unwrapErr": case "expectErr": return E;
    case "isSomeAnd": case "isOkAnd": case "isErrAnd": return BOOL;
  }
  return undefined;
}

/**
 * A closure for these methods. An `owned` parameter is a value the closure may keep.
 * A `ref` parameter is a reference: `&x: &i32` copies a number, `x: &String` borrows.
 */
function emitWrapperClosure(arrow: ArrowExpr, input: Ty[], mode: "owned" | "ref", result: Ty, ctx: Ctx): string {
  if (arrow.params.length > input.length) fail("too many callback parameters", arrow.pos);
  ctx.pushScope();
  try {
    const params = input.map((t, i) => {
      const p = arrow.params[i];
      if (!p) return "_";
      const name = usesName(arrow.body, p.name) ? rustName(p.name) : "_";
      const borrowed = mode === "ref" && !isCopy(t);
      ctx.declare(p.name, { rustName: name, ty: t, mutable: false, ...(borrowed && { mode: "ref" as const }) });
      if (mode === "owned") return `${name}: ${renderType(t, ctx.uses)}`;
      return isCopy(t) ? `&${name}: &${renderType(t, ctx.uses)}` : `${name}: &${renderType(t, ctx.uses)}`;
    });
    const body = arrow.body.kind === "Block"
      ? "{\n" + ctx.emitArmBlock!(arrow.body, result).join("\n").split("\n").map(l => (l ? "    " + l : l)).join("\n") + "\n}"
      : emitOwned(arrow.body, ctx, result);
    return "|" + params.join(", ") + "| " + body;
  } finally {
    ctx.popScope();
  }
}

/** `x.method(...)` in Rust; recv is the receiver, already owned or cloned when consumed. */
export function emitWrapperExtra(e: CallExpr, c: MemberExpr, t: Ty, recv: string, ctx: Ctx, expected?: Ty): string | undefined {
  const s = spec(t, c.property);
  if (!s) return undefined;
  if (e.args.length !== s.args) fail(`\`${c.property}\` expects ${s.args} argument(s), ${e.args.length} given`, e.pos);
  const T = inner(t), E = inner(t, 1);
  const method = c.property.replace(/[A-Z]/g, m => "_" + m.toLowerCase());
  const arg = e.args[0];
  if (["unwrapErr", "expectErr"].includes(c.property)) requireBound(T, "std::fmt::Debug", ctx);
  if (c.property === "unwrapOrDefault") requireBound(T, "Default", ctx);
  const type = wrapperMethodType(e, c, t, ctx, expected)!;

  if (s.closure) {
    const arrow = arrowOf(e, c.property);
    const result = closureResult(c.property, t, type, arrow, ctx);
    // An Option kept for later is read through as_ref() rather than cloned whole.
    const kept = recv.endsWith(".clone()") && t.name === "Option" && ["map", "andThen"].includes(c.property) && !isCopy(T);
    const receiver = kept ? recv.slice(0, -".clone()".length) + ".as_ref()" : recv + (s.borrows ? ".as_ref()" : "");
    const mode = s.closure === "ref" || kept ? "ref" : "owned";
    const closure = emitWrapperClosure(arrow, closureInput(t, s), mode, result, ctx);
    return `${receiver}.${method}(${closure})`;
  }
  switch (c.property) {
    case "okOr": {
      // A literal is built only on None, as ok_or_else does; other values are evaluated first, as in JavaScript.
      const value = emitOwned(arg!, ctx, inner(type, 1));
      return arg!.kind === "Literal" ? `${recv}.ok_or_else(|| ${value})` : `${recv}.ok_or(${value})`;
    }
    case "or": return `${recv}.or(${emitOwned(arg!, ctx, t)})`;
    case "expectErr": {
      const text = arg!.kind === "Literal" && arg!.litKind === "string" ? rustStringLiteral(String(arg!.value)) : `&${emitOwned(arg!, ctx, ty("String"))}`;
      return `${recv}.expect_err(${text})`;
    }
    default: return `${recv}.${method}()`;
  }
}

/** What the closure must give: the value of map, the whole Option or Result of andThen, a bool for the tests. */
function closureResult(method: string, t: Ty, type: Ty, arrow: ArrowExpr, ctx: Ctx): Ty {
  switch (method) {
    case "filter": case "isSomeAnd": case "isOkAnd": case "isErrAnd": return BOOL;
    case "unwrapOrElse": return inner(t);
    case "andThen": case "orElse": return type;
    case "map": return inner(type);
    case "mapErr": return inner(type, 1);
  }
  return callbackType(arrow, [], ctx);
}

// ---------- error conversion ----------

/** The static `from` of a class: `static from(e: Other): MyError` converts errors for `.try()`. */
function conversion(info: TypeInfo | undefined) {
  const from = info?.isClass && !info.typeParams ? info.methods.get("from") : undefined;
  if (!from || from.receiver !== "none" || from.typeParams || from.params.length !== 1) return undefined;
  if (from.ret.name !== info!.name || from.params[0]!.ty.name === info!.name) return undefined;
  return from;
}

/** `.try()` may propagate an error of type `source` from a function that returns `target` errors. */
export function convertsError(source: Ty, target: Ty, ctx: Ctx): boolean {
  const from = conversion(ctx.types.get(target.name));
  return !!from && renderType(from.params[0]!.ty) === renderType(source);
}

/** `impl From<Other> for MyError`, which `?` uses, delegating to the static method. */
export function emitFromImpl(s: ClassDecl, ctx: Ctx): string[] {
  const from = conversion(ctx.types.get(s.name));
  if (!from) return [];
  const p = from.params[0]!;
  const source = renderType(p.ty, ctx.uses);
  const arg = p.mode === "ref" ? "&value" : p.mode === "mut" ? "&mut value" : "value";
  return [
    "",
    `impl From<${source}> for ${s.name} {`,
    `    fn from(${p.mode === "mut" ? "mut " : ""}value: ${source}) -> Self {`,
    `        ${s.name}::from(${arg})`,
    "    }",
    "}",
  ];
}
