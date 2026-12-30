// Functions kept in a field, a list or a Map:
//   class Button { onClick: (x: int) => int; }      →  on_click: Box<dyn Fn(i32) -> i32>
//   new Button(x => x + n)                          →  Button::new(Box::new(move |x: i32| x + n))
//   button.onClick(3)                               →  (button.on_click)(3)
// Each function has its own type in Rust; the box gives one type to all of them. The function owns what it
// reads: a variable that the program uses again is cloned first. One that changes afterwards is refused,
// since JavaScript would show the new value to the function (staleCopies.ts follows the objects).
import type { ArrowExpr, CallExpr, Expr, LetDecl, NewExpr } from "../ast.js";
import { isNonNull } from "../nonNull.js";
import { emitKey } from "./collections.js";
import { fail, rustName, type Ctx, type FnSig } from "./context.js";
import { ATOM, callbackType, closureSig, emitClosure, emitExpr, inferType, wrap } from "./expr.js";
import { requireBound } from "./generics.js";
import { moduleConstants } from "./moduleConstants.js";
import { sharedValue } from "./mutableReturns.js";
import { captures } from "./timers.js";
import { asStored, containsTrait, holdsFunction, isCopy, isString, renderType, type Ty } from "./types.js";

const storedFn = (t: Ty | undefined): t is Ty => t?.name === "Fn" && !!t.stored;
const optionOf = (t: Ty): Ty => t.name === "Option" && t.args[0] ? t.args[0] : t;

/** The function called by `button.onClick(3)`, `handlers[0](x)` or `byName.get("a")!(x)`. */
export function storedCallee(e: CallExpr, ctx: Ctx): Ty | undefined {
  const c = e.callee;
  if (c.kind === "MemberExpr") {
    if (c.object.kind === "Identifier" && !ctx.lookup(c.object.name) && (ctx.types.has(c.object.name) || ctx.namespaces.has(c.object.name))) return undefined;
    const info = c.object.kind === "ThisExpr" ? ctx.currentClass : ctx.types.get(inferType(c.object, ctx).name);
    if (!info || info.methods.has(c.property)) return undefined;
    const field = info.fields.get(c.property)?.ty;
    if (!field) return undefined;
    const t = inferType(c, ctx);
    return t.name === "Fn" ? t : undefined;
  }
  if (c.kind !== "IndexExpr" && !isNonNull(c)) return undefined;
  const t = inferType(c, ctx);
  return t.name === "Fn" ? t : undefined;
}

export const storedCallSig = (e: CallExpr, ctx: Ctx): FnSig | undefined => {
  const t = storedCallee(e, ctx);
  return t && closureSig(t);
};

/** `(button.on_click)(3)`; `args` emits the arguments. */
export function emitStoredCall(e: CallExpr, ctx: Ctx, args: (sig: FnSig) => string): string | undefined {
  const t = storedCallee(e, ctx);
  if (!t) return undefined;
  const code = lentFunction(e.callee, ctx) ?? wrap(e.callee, ctx, ATOM);
  const callee = e.callee.kind === "MemberExpr" ? `(${code})` : code;
  return `${callee}(${args(closureSig(t)!)})`;
}

/** The place of a stored function, without a copy: `m.get("a")`, `h.f.as_ref()`. */
function lentFunction(e: Expr, ctx: Ctx, borrow = false): string | undefined {
  if (isNonNull(e)) {
    const t = inferType(e.value, ctx);
    const inner = lentFunction(e.value, ctx, t.name === "Option");
    return t.name === "Option" && inner ? `${inner}.expect("a value asserted with ! is undefined")` : inner;
  }
  if (e.kind === "CallExpr" && e.callee.kind === "MemberExpr" && e.callee.property === "get" && e.args[0]) {
    const map = inferType(e.callee.object, ctx);
    if (map.name !== "HashMap" || !storedFn(optionOf(map.args[1]!))) return undefined;
    return `${wrap(e.callee.object, ctx, ATOM)}.get(${emitKey(e.args[0], map.args[0]!, "the key of Map.get", ctx)})`;
  }
  if (e.kind !== "MemberExpr" && e.kind !== "IndexExpr") return undefined;
  const code = wrap(e, ctx, ATOM);
  return !borrow ? code : inferType(e, ctx).name === "Option" ? code + ".as_ref()" : "&" + code;
}

/** `const f = handlers.get(name);`: a borrow, since a function cannot be copied. */
export function emitStoredLet(s: LetDecl, ctx: Ctx): string | undefined {
  const init = s.init;
  if (!init || s.mutable || s.pattern || !["MemberExpr", "IndexExpr", "CallExpr", "CastExpr"].includes(init.kind)) return undefined;
  const t = inferType(init, ctx);
  if (!storedFn(optionOf(t))) return undefined;
  const code = lentFunction(init, ctx, true);
  if (!code) return undefined;
  const rn = rustName(s.name);
  ctx.declare(s.name, { rustName: rn, ty: t, mutable: false, decl: s });
  return `let ${rn} = ${code};`;
}

/** A parameter that the function keeps is given as a box; true when this is new. */
export function keepsFunction(p: { ty: Ty; input?: Ty }): boolean {
  const kept = optionOf(p.ty);
  if (kept.name !== "Fn" || kept.stored) return false;
  p.ty = asStored(p.ty);
  if (p.input) p.input = asStored(p.input);
  return true;
}

/** The type of the function that a call stores: a boxed parameter, or an element of a list or a Map. */
export function keptParam(e: CallExpr | NewExpr, i: number, consumes: boolean, fn: FnSig | undefined, ctx: Ctx): Ty | undefined {
  const param = fn?.params[i];
  if (param && storedFn(optionOf(param.ty))) return optionOf(param.ty);
  if (!consumes || e.kind !== "CallExpr" || e.callee.kind !== "MemberExpr") return undefined;
  const item = inferType(e.callee.object, ctx).args.at(-1);
  return item && storedFn(optionOf(item)) ? optionOf(item) : undefined;
}

/** The parameter of an interface method and of its class: both take a box. */
export function keepsAlike(p: { ty: Ty; input?: Ty }, q: { ty: Ty; input?: Ty }): boolean {
  const a = optionOf(p.ty), b = optionOf(q.ty);
  if (a.name !== "Fn" || b.name !== "Fn" || !!a.stored === !!b.stored) return false;
  return keepsFunction(a.stored ? q : p);
}

/** `Box<dyn Fn(&T) -> T>` with T = int: the function takes a `&i32`. */
export function storedInstance(t: Ty, bind: (t: Ty) => Ty): Ty {
  const last = t.args.length - 1;
  return { ...t, args: t.args.map((a, i) => {
    const b = bind(a);
    return i < last && ((isCopy(b) && !isCopy(a)) || (isString(b) && !isString(a))) ? { ...b, lentArg: true } : b;
  }) };
}

/** The arrow function of a variable goes into an object later: `const f = () => 1; list.push(f);`. */
export const keptArrow = (s: LetDecl, ctx: Ctx): boolean => s.init?.kind === "ArrowExpr" && ctx.keptFunctions.has(s);

/** The type of a function that is moved into a box. */
export function boxedArrowType(s: LetDecl, declared: Ty | undefined, ctx: Ctx): Ty {
  return asStored(declared ?? inferType(s.init!, ctx));
}

/** A value where a stored function is expected; undefined when it is one already. */
export function emitStored(e: Expr, expected: Ty, ctx: Ctx): string | undefined {
  if (!storedFn(expected)) return undefined;
  if (e.kind === "ArrowExpr") return boxArrow(e, expected, ctx);
  // pick(true): a function returned by another one, `impl Fn`.
  if (e.kind === "CallExpr") {
    const made = inferType(e, ctx);
    return made.name === "Fn" && !made.stored ? `Box::new(${emitExpr(e, ctx)})` : undefined;
  }
  if (e.kind !== "Identifier") return undefined;
  if (!ctx.lookup(e.name) && ctx.fns.has(e.name)) {
    const sig = ctx.fns.get(e.name)!;
    if (sig.async || sig.typeParams?.length) fail(`\`${e.name}\` cannot be stored as it is`, e.pos, "call it from an arrow function: x => f(x)");
    const plain = sig.params.length === expected.args.length - 1 && sig.params.every(p => !p.input && (isCopy(p.ty) || p.mode === "ref") && p.ty.name !== "Fn") &&
      renderType(sig.ret) === renderType(expected.args.at(-1)!);
    if (plain) return `Box::new(${ctx.functionPath(e.name)})`;
    const params = sig.params.map((_, i) => ({ name: "arg" + i, type: undefined, pos: e.pos }));
    return boxArrow({ kind: "ArrowExpr", pos: e.pos, params, returnType: undefined, body: { kind: "CallExpr", callee: e, pos: e.pos,
      args: params.map((p): Expr => ({ kind: "Identifier", name: p.name, pos: e.pos })) } } as ArrowExpr, expected, ctx);
  }
  const v = ctx.lookup(e.name);
  if (v && v.ty.name === "Fn" && !v.ty.stored)
    fail(`\`${e.name}\` cannot be stored here`, e.pos, `write the arrow function in place: (...) => ${e.name}(...)`);
  return undefined;
}

function boxArrow(arrow: ArrowExpr, expected: Ty, ctx: Ctx): string {
  let usesThis = false;
  const look = (x: unknown): void => {
    if (!x || typeof x !== "object") return;
    if ((x as Expr).kind === "ThisExpr") usesThis = true;
    else for (const v of Object.values(x)) look(v);
  };
  look(arrow.body);
  if (usesThis) fail("a stored function cannot keep `this`: the object would hold a borrow of itself", arrow.pos,
    "pass the object as an argument, or copy the field that it reads into a const first");
  if (ctx.mutated.has(arrow)) fail("a stored function cannot modify a variable of the program", arrow.pos,
    "share the state: const n = new Rc(new RefCell<int>(0)), then n.value.set(n.value.get() + 1)");
  const live = ctx.keptArrows.get(arrow);
  const lets: string[] = [];
  ctx.pushScope();
  try {
    const read = captures(arrow, ctx, undefined, true);
    for (const [name, v] of read) {
      const again = !live || live.has(name);
      const modified = !!v.decl && (ctx.reassigned.has(v.decl as LetDecl) || (ctx.mutated.has(v.decl) && !sharedValue(v.ty, ctx)));
      if (modified && v.mutable && again)
        fail(`\`${name}\` is modified, and the stored function would only see a copy of it`, arrow.pos, "read it into a const first, or share it with Rc<RefCell<...>>");
      if (!v.decl && moduleConstants(ctx).get(name)) continue;
      const borrowed = v.mode === "ref" || v.mode === "mut";
      if (!isCopy(v.ty) && (again || borrowed)) {
        if (containsTrait(v.ty)) fail(`\`${name}\` cannot be copied into the stored function`, arrow.pos, "use it only there, or share it with Rc");
        requireBound(v.ty, "Clone", ctx);
        lets.push(`let ${v.rustName} = ${v.rustName}.${borrowed && isString(v.ty) ? "to_string" : "clone"}();`);
      }
      ctx.declare(name, { rustName: v.rustName, ty: v.ty, mutable: false, ...(v.decl && { decl: v.decl }) });
    }
    const declared: Ty | undefined = expected.args.some(a => a.lentArg) ? { ...expected, args: expected.args.map(a => a.lentArg ? { name: "T", args: [] } : a) } : undefined;
    const code = `Box::new(${read.length ? "move " : ""}${emitClosure(quiet(arrow, expected, ctx), ctx, expected, declared)})`;
    return lets.length ? `{\n${[...lets, code].join("\n").split("\n").map(l => l && "    " + l).join("\n")}\n}` : code;
  } finally {
    ctx.popScope();
  }
}

/** `() => count()` where nothing is expected: the result is dropped. */
function quiet(arrow: ArrowExpr, expected: Ty, ctx: Ctx): ArrowExpr {
  if (arrow.body.kind === "Block" || arrow.body.kind === "AssignExpr" || expected.args.at(-1)!.name !== "()") return arrow;
  const c = arrow.body.kind === "CallExpr" ? arrow.body.callee : undefined;
  // `cell.set(value)` is written as a statement.
  const statement = c?.kind === "MemberExpr" && !(c.object.kind === "Identifier" && c.object.name === "console");
  if (!statement && callbackType(arrow, expected.args.slice(0, -1), ctx, true).name === "()") return arrow;
  return { ...arrow, body: { kind: "Block", pos: arrow.body.pos, body: [{ kind: "ExprStmt", expr: arrow.body, pos: arrow.body.pos }] } };
}

/** The parameters and the result of a function given for a field; true when `expected` is a function. */
export function checkStored(value: Expr, actual: Ty, expected: Ty, label: string, ctx: Ctx): boolean {
  if (expected.name !== "Fn" || actual.name !== "Fn") return false;
  const given = actual.args.slice(0, -1), wanted = expected.args.slice(0, -1), ret = expected.args.at(-1)!;
  const same = (a: Ty, b: Ty): boolean => a.name === "_" || renderType(asStored(a)) === renderType(asStored(b));
  if (given.length > wanted.length || given.some((t, i) => !same(t, wanted[i]!)) || (ret.name !== "()" && !same(actual.args.at(-1)!, ret)))
    fail(`mismatched types for ${label}: expected ${renderType(asStored(expected))}, found ${renderType(asStored(actual))}`, value.pos);
  return true;
}

/** `rules.filter(f).map(g)`: the elements kept are lent to `g`, since a function cannot be copied. */
export function lendFilter(e: Expr, ctx: Ctx): void {
  if (e.kind !== "CallExpr" || e.callee.kind !== "MemberExpr" || e.callee.property !== "filter") return;
  const list = inferType(e.callee.object, ctx);
  if (list.name === "Vec" && holdsStored(list.args[0]!, ctx)) ctx.lentFilters.add(e.callee);
}

function holdsStored(t: Ty, ctx: Ctx): boolean {
  const seen = new Set<string>();
  const holds = (x: Ty): boolean => {
    if (x.name === "Fn") return true;
    const info = ctx.types.get(x.name);
    if (!info || seen.has(x.name)) return x.args.some(holds);
    seen.add(x.name);
    return x.args.some(holds) || [...info.fields.values()].some(f => holds(f.ty));
  };
  return holds(t);
}

/** A stored function is not Clone. */
export function refuseFunctionCopy(t: Ty, pos: number, ctx: Ctx): void {
  if (holdsStored(t, ctx)) fail(t.name === "Fn" ? "a stored function cannot be copied" : "a value that holds a function cannot be copied", pos,
    t.name === "Fn" ? "call it where it is, or keep it in a const: const f = object.f;" : "use the value where it is, move it at its last use, or share it with Rc");
}
