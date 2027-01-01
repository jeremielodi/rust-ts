// Functions kept in a field, a list or a Map:
//   class Button { onClick: (x: int) => int; }      →  on_click: Box<dyn Fn(i32) -> i32>
//   new Button(x => x + n)                          →  Button::new(Box::new(move |x: i32| x + n))
//   button.onClick(3)                               →  (button.on_click)(3)
// Each function has its own type in Rust; the box gives one type to all of them. The function owns what it
// reads: a variable that the program uses again is cloned first. One that changes afterwards is refused,
// since JavaScript would show the new value to the function (staleCopies.ts follows the objects).
import type { ArrowExpr, CallExpr, Expr, LetDecl, NewExpr, Stmt } from "../ast.js";
import { isNonNull } from "../nonNull.js";
import { emitKey } from "./collections.js";
import { fail, rustName, type Ctx, type FnSig } from "./context.js";
import { ATOM, callbackType, closureSig, emitClosure, emitExpr, inferType, wrap } from "./expr.js";
import { fieldType, requireBound, requireStatic } from "./generics.js";
import { checkKept, path } from "./lending.js";
import { givenTo, heldFails, keepArrow } from "./callbackParams.js";
import { adaptMade, arrowFails, madeBy } from "./returnedFunctions.js";
import { functionsSends, storedArrowSig, storedFails, storedSends, writeAs } from "./storedErrors.js";
import { moduleConstants } from "./moduleConstants.js";
import { isThreadLocal } from "./sharedTypes.js";
import { sharedValue } from "./mutableReturns.js";
import { captures } from "./timers.js";
import { asStored, containsTrait, holdsFunction, isCopy, isString, renderType, type Ty } from "./types.js";

const storedFn = (t: Ty | undefined): t is Ty => t?.name === "Fn" && !!t.stored;

/** Send applies to the callback itself, not to its argument or result types. */
export function sentFunctions(t: Ty): Ty {
  if (t.name === "Fn") return { ...t, send: true };
  return holdsFunction(t) ? { ...t, args: t.args.map(sentFunctions) } : t;
}

/** Fields have one Rust type across all constructors and uses of a record. */
export function markThreadInput(t: Ty, decl: object, ctx: Ctx): void {
  ctx.threadInputs.add(decl);
  const seen = new Set<string>();
  function visit(value: Ty): void {
    if (value.name === "Fn") return;
    value.args.forEach(visit);
    const info = ctx.types.get(value.name);
    if (!info || seen.has(value.name)) return;
    seen.add(value.name);
    for (const field of info.fields.values()) {
      field.ty = sentFunctions(field.ty);
      visit(field.ty);
    }
    for (const sig of [info.ctor, ...info.methods.values()]) {
      for (const p of sig?.params ?? []) {
        if (!holdsFunction(p.ty)) continue;
        p.ty = sentFunctions(p.ty);
        if (p.input) p.input = sentFunctions(p.input);
      }
    }
  }
  visit(t);
}
export const optionOf = (t: Ty): Ty => t.name === "Option" && t.args[0] ? t.args[0] : t;

/** The function called by `button.onClick(3)`, `handlers[0](x)` or `byName.get("a")!(x)`. */
export function storedCallee(e: CallExpr, ctx: Ctx): Ty | undefined {
  const t = calledPlace(e, ctx);
  return t?.name === "Fn" ? t : undefined;
}

/** The same before the tests of the program are known: `if (o.hook) return o.hook(n);` calls the function of an optional field. */
export function maybeStoredCallee(e: CallExpr, ctx: Ctx): Ty | undefined {
  const t = calledPlace(e, ctx), held = t && optionOf(t);
  return held?.name === "Fn" ? held : undefined;
}

function calledPlace(e: CallExpr, ctx: Ctx): Ty | undefined {
  const c = e.callee;
  if (c.kind === "MemberExpr") {
    if (c.object.kind === "Identifier" && !ctx.lookup(c.object.name) && (ctx.types.has(c.object.name) || ctx.namespaces.has(c.object.name))) return undefined;
    const info = c.object.kind === "ThisExpr" ? ctx.currentClass : ctx.types.get(inferType(c.object, ctx).name);
    if (!info || info.methods.has(c.property)) return undefined;
    const field = info.fields.get(c.property)?.ty;
    if (!field) return undefined;
    return inferType(c, ctx);
  }
  return c.kind === "IndexExpr" || isNonNull(c) ? inferType(c, ctx) : undefined;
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
  return `${callee}(${args(closureSig(t)!)})` + (t.asyncFn ? ".await" : "");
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

/** An array search can lend an element containing a non-Clone function. */
export function storedSearch(e: Expr, ctx: Ctx): CallExpr | undefined {
  const call = isNonNull(e) ? e.value : e;
  if (call.kind !== "CallExpr" || call.optional || call.callee.kind !== "MemberExpr") return;
  const c = call.callee;
  if (c.optional || (c.property !== "find" && c.property !== "findLast")) return;
  const list = inferType(c.object, ctx);
  if (list.name === "Vec" && holdsStored(list.args[0]!, ctx)) return call;
}

export function emitSearchRef(e: Expr, call: CallExpr, ctx: Ctx): string {
  const previous = ctx.borrowedFind;
  ctx.borrowedFind = call;
  try { return emitExpr(e, ctx); }
  finally { ctx.borrowedFind = previous; }
}

/** `const f = handlers.get(name);`: a borrow, since a function cannot be copied. */
export function emitStoredLet(s: LetDecl, ctx: Ctx, declared?: Ty): string | undefined {
  const init = s.init;
  if (!init || s.mutable || s.pattern || !["MemberExpr", "IndexExpr", "CallExpr", "CastExpr"].includes(init.kind)) return undefined;
  const t = inferType(init, ctx);
  const search = storedSearch(init, ctx);
  if (search && search.callee.kind === "MemberExpr") {
    const source = path(search.callee.object);
    if (!source)
      fail("a stored search result needs a stable array", init.pos, "keep the array in a const first");
    checkKept(s, source, search.callee, ctx.following.get(s) ?? [], ctx);
    if (declared && renderType(declared) !== renderType(t)) fail("incompatible search result type", init.pos);
    const code = emitSearchRef(init, search, ctx);
    const rn = rustName(s.name);
    ctx.declare(s.name, { rustName: rn, ty: t, mutable: false, decl: s, mode: "ref" });
    return `let ${rn} = ${code};`;
  }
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
    const from = madeBy(e, ctx);
    if (made.name === "Fn" && !made.stored && !made.asyncFn && (!!from && ctx.errors.results.has(from)) !== storedFails(expected))
      return adaptMade(e, from, ctx, callee => boxArrow(callsFunction(callee, expected.args.length - 1, e.pos, ctx), expected, ctx));
    return made.name === "Fn" && !made.stored ? `Box::new(${emitExpr(e, ctx)})` : undefined;
  }
  if (e.kind !== "Identifier") return undefined;
  if (!ctx.lookup(e.name) && ctx.fns.has(e.name)) {
    const sig = ctx.fns.get(e.name)!;
    if (!!sig.async !== !!expected.asyncFn || sig.typeParams?.length) fail(`\`${e.name}\` cannot be stored as it is`, e.pos, "call it from an arrow function: x => f(x)");
    const plain = sig.params.length === expected.args.length - 1 && sig.params.every(p => !p.input && (isCopy(p.ty) || p.mode === "ref") && p.ty.name !== "Fn") &&
      renderType(sig.ret) === renderType(expected.args.at(-1)!);
    if (sig.async || ctx.errors.results.has(sig) !== storedFails(expected)) return boxArrow(callsFunction(e, sig.params.length, e.pos, ctx, sig.async), expected, ctx);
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

/** `(arg0) => check(arg0)`: its errors are those of the function that keeps it. */
function callsFunction(callee: Expr, count: number, pos: number, ctx: Ctx, async?: boolean): ArrowExpr {
  const params = Array.from({ length: count }, (_, i) => ({ name: "arg" + i, type: undefined, pos }));
  const body: Expr = { kind: "CallExpr", ...(async && { awaited: true }), callee, pos, args: params.map((p): Expr => ({ kind: "Identifier", name: p.name, pos })) };
  const arrow = { kind: "ArrowExpr", ...(async && { async }), pos, params, returnType: undefined, body } as ArrowExpr;
  const owner = storedArrowSig(arrow);
  keepArrow(arrow, owner);
  // It owns the function that it calls.
  ctx.keptArrows.set(arrow, new Set());
  ctx.errors.byNode.set(body, { node: body, kind: "call", owner, target: "fn", lexicalTry: false, pos });
  return arrow;
}

/** Only owned data can move into a repeatable closure. Stop at recursive records. */
function privateState(t: Ty, ctx: Ctx, path = new Set<string>()): boolean {
  if (isCopy(t) || isString(t)) return true;
  if (t.name === "Vec") return !t.typedBytes && !t.size && privateState(t.args[0]!, ctx, path);
  const info = ctx.types.get(t.name);
  if (!info?.fields.size || info.isTrait || info.nativeType || info.unionInfo || info.layout ||
      ctx.borrowedFields.has(t.name) || path.has(t.name)) return false;
  const nested = new Set(path).add(t.name);
  for (const [key, field] of info.fields) {
    if (field.boxedLink || field.generatorShared || !privateState(fieldType(t, key, ctx), ctx, nested)) return false;
  }
  return true;
}

/**
 * A stored function that modifies its state: JavaScript would share the object that it stores or returns,
 * and the next call would change one of the two copies only.
 */
export function refuseStateCopy(t: Ty, pos: number, ctx: Ctx): void {
  if (ctx.callbackState && sharedValue(t, ctx))
    fail("a stored function that modifies its state cannot store or return an object that others can see", pos,
      "make an independent copy: list.slice(), { ...value }");
}

/** `[...xs]` and `{ ...p }` share nothing when their elements or their fields are plain values. */
export function spreadCopy(e: Expr, ctx: Ctx, emit: () => string): string {
  const state = ctx.callbackState;
  if (state) {
    const t = inferType(e, ctx), info = ctx.types.get(t.name);
    const parts = t.name === "Vec" ? [t.args[0]!] : info?.fields.size ? [...info.fields.keys()].map(key => fieldType(t, key, ctx)) : [t];
    if (!parts.some(part => sharedValue(part, ctx))) ctx.callbackState = false;
  }
  try { return emit(); }
  finally { ctx.callbackState = state; }
}

/** `return () => { n++; return n; }`: the function that the caller receives owns its state. */
export function returnedArrow(arrow: ArrowExpr, expected: Ty, ctx: Ctx): string | undefined {
  return ctx.mutated.has(arrow) && !arrow.async ? boxArrow(arrow, expected, ctx, true) : undefined;
}

/** `returned`: an `impl Fn`, without the box, and the last use of what it captures. */
function boxArrow(arrow: ArrowExpr, expected: Ty, ctx: Ctx, returned = false): string {
  if (!!arrow.async !== !!expected.asyncFn)
    fail("stored async functions require a matching Promise<T> callback type", arrow.pos,
      expected.asyncFn ? "write async and await: async x => await f(x)" : undefined);
  if (arrow.async && ctx.mutated.has(arrow)) fail("an async stored function cannot modify captures", arrow.pos);
  if (!returned) writeAs(givenTo(arrow), expected);
  const fails = returned ? arrowFails(arrow, ctx) : storedFails(expected);
  let usesThis = false;
  const results = new Set<string>();
  const result = (value: Expr | undefined): void => {
    if (value?.kind === "Identifier") results.add(value.name);
    if (value?.kind === "ConditionalExpr") {
      result(value.then);
      result(value.else);
    }
  };
  const look = (x: unknown): void => {
    if (!x || typeof x !== "object") return;
    const node = x as Stmt | Expr;
    if (node.kind === "ReturnStmt") result(node.value);
    if (node.kind === "LetDecl" && node.init && ["Identifier", "MemberExpr", "IndexExpr"].includes(node.init.kind)) ctx.stateLets.add(node.init);
    if (node.kind === "ThisExpr") usesThis = true;
    else for (const v of Object.values(x)) look(v);
  };
  look(arrow.body);
  if (usesThis) fail("a stored function cannot keep `this`: the object would hold a borrow of itself", arrow.pos,
    "pass the object as an argument, or copy the field that it reads into a const first");
  const writes = ctx.writtenCaptures.get(arrow);
  const live = returned ? new Set<string>() : ctx.keptArrows.get(arrow);
  const lets: string[] = [];
  const futureCaptures = arrow.async ? [] as string[] : undefined;
  ctx.pushScope();
  try {
    const read = captures(arrow, ctx, undefined, true);
    if (ctx.mutated.has(arrow) && (!writes || [...writes].some(decl => {
      const capture = read.find(([, v]) => v.decl === decl);
      // `function counter(n: int) { return () => { n++; return n; }; }`: a parameter of its own.
      if (returned && capture && (decl as LetDecl).kind !== "LetDecl" && (isCopy(capture[1].ty) || isString(capture[1].ty))) return false;
      return !capture || !live || live.has(capture[0]) || (decl as LetDecl).kind !== "LetDecl" ||
        !capture[1].mutable || !!capture[1].mode || !privateState(capture[1].ty, ctx);
    }))) fail("a stored function cannot modify a variable of the program", arrow.pos,
      "share the state: const n = new Rc(new RefCell<int>(0)), then n.value.set(n.value.get() + 1)");
    for (const [name, v] of read) {
      if ((expected.send || (arrow.async && storedSends())) && isThreadLocal(v.ty))
        fail(`a stored function sent to a thread cannot capture \`${name}\``, arrow.pos, "use Arc or Mutex for shared state");
      if (v.decl && writes?.has(v.decl) && !isCopy(v.ty) && !isString(v.ty) &&
          !(v.ty.name === "Vec" && (isCopy(v.ty.args[0]!) || isString(v.ty.args[0]!)))) {
        const ret = expected.args.at(-1)!;
        if (!isCopy(ret) && !isString(ret))
          fail("a stored function with mutable nested state must return a value that cannot alias it", arrow.pos,
            "return a number, a string or a boolean, or update the state without returning it");
      }
      // Returning the same array would expose future mutations in JS but a snapshot in Rust.
      if (v.ty.name === "Vec" && v.decl && writes?.has(v.decl) && results.has(name))
        fail("a stored function cannot return its mutable array directly", arrow.pos, `return ${name}.slice() for an independent copy`);
      const again = !live || live.has(name);
      const modified = !!v.decl && (ctx.reassigned.has(v.decl as LetDecl) || (ctx.mutated.has(v.decl) && !sharedValue(v.ty, ctx)));
      if (modified && v.mutable && again)
        fail(`\`${name}\` is modified, and the stored function would only see a copy of it`, arrow.pos, "read it into a const first, or share it with Rc<RefCell<...>>");
      if (!v.decl && moduleConstants(ctx).get(name)) continue;
      if (futureCaptures && !isCopy(v.ty)) {
        if (containsTrait(v.ty)) fail("an async callback needs a copyable capture", arrow.pos);
        requireBound(v.ty, "Clone", ctx);
        futureCaptures.push(`let ${v.rustName} = ${v.rustName}.clone();`);
      }
      if (!returned) requireStatic(v.ty, ctx);
      const borrowed = !storedFn(v.ty) && (v.mode === "ref" || v.mode === "mut");
      if (!isCopy(v.ty) && (again || borrowed)) {
        if (storedFn(v.ty)) fail(`\`${name}\` is used again, and a function cannot be copied into the stored function`, arrow.pos,
          `call \`${name}\` before, or keep only one function that uses it`);
        if (containsTrait(v.ty)) fail(`\`${name}\` cannot be copied into the stored function`, arrow.pos, "use it only there, or share it with Rc");
        requireBound(v.ty, "Clone", ctx);
        lets.push(`let ${v.decl && writes?.has(v.decl) ? "mut " : ""}${v.rustName} = ${v.rustName}.${borrowed && isString(v.ty) ? "to_string" : "clone"}();`);
      }
      ctx.declare(name, { rustName: v.rustName, ty: v.ty, mutable: !!v.decl && !!writes?.has(v.decl), ...(v.decl && { decl: v.decl }) });
    }
    const declared: Ty | undefined = expected.args.some(a => a.lentArg) ? { ...expected, args: expected.args.map(a => a.lentArg ? { name: "T", args: [] } : a) } : undefined;
    const before = ctx.inAsync, state = ctx.callbackState;
    let closure: string;
    try {
      if (arrow.async) ctx.inAsync = true;
      ctx.callbackState = read.some(([, v]) => !!v.decl && !!writes?.has(v.decl) && sharedValue(v.ty, ctx));
      closure = (read.length ? "move " : "") + emitClosure(quiet(arrow, expected, ctx), ctx, expected, declared, futureCaptures, fails, true);
    } finally {
      ctx.inAsync = before;
      ctx.callbackState = state;
    }
    const box = (code: string): string => returned ? code : `Box::new(${code})`;
    let code = box(closure);
    if (writes?.size) {
      // Keep the collection's Fn interface while each stored FnMut owns its state.
      const cell = ctx.freshName("__callback");
      const args = expected.args.slice(0, -1).map((_, i) => "arg" + i).join(", ");
      const shared = !returned && functionsSends();
      lets.push(`let ${cell} = ${shared ? "std::sync::Mutex" : "std::cell::RefCell"}::new(${closure});`);
      // The state stays usable after a call that threw, as in JavaScript.
      code = box(`move |${args}| (${cell}.${shared ? "lock().unwrap_or_else(|error| error.into_inner())" : "borrow_mut()"})(${args})`);
    }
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

export function holdsStored(t: Ty, ctx: Ctx): boolean {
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
