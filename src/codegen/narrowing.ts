// The shapes of a presence test that TypeScript narrows, brought to the ones that optional.ts and
// truthiness.ts emit: a test on a variable, with the value read in the branch where it is present.
//
//   if (u.city !== undefined) { ... u.city ... }  →  if let Some(city) = u.city.as_deref() { ... city ... }
//   if (!u.city) return "-"; ... u.city ...       →  let Some(city) = u.city.as_deref().filter(...) else { ... };
//   x === undefined ? 0 : x                       →  if let Some(x) = x { x } else { 0 }
//   if (x === undefined) { A } else { B }         →  if let Some(x) = x { B } else { A }
//   if (a !== undefined && b !== undefined)       →  if let (Some(a), Some(b)) = (a, b)
//
// Once the field, or the object that holds it, is changed, the reads that follow are left as they
// are, and the branch works on a copy of the value that was tested.
import type { Expr, IfStmt, Stmt } from "../ast.js";
import { rustName, type Ctx, type VarInfo } from "./context.js";
import { inferType } from "./expr.js";
import { binding, isNone, narrowed, noneTest, writes } from "./optional.js";
import { isCopy, isKnown, type Ty } from "./types.js";

type Node = Expr | Stmt;
type Conditional = Expr & { kind: "ConditionalExpr" };

/** Every node under `node`, parents first. `enter` returns false to skip what a node contains. */
function walk(node: unknown, enter: (n: Record<string, unknown>) => boolean | void): void {
  if (Array.isArray(node)) return node.forEach(n => walk(n, enter));
  if (!node || typeof node !== "object") return;
  if (enter(node as Record<string, unknown>) === false) return;
  for (const value of Object.values(node)) walk(value, enter);
}

const isExpr = (n: unknown, kind: Expr["kind"]): boolean => (n as Expr).kind === kind;

/** `u.address.city` → ["u", "address", "city"]; `this.size` → ["this", "size"]. */
function path(e: Expr): string[] | undefined {
  if (e.kind === "Identifier") return [e.name];
  if (e.kind === "ThisExpr") return ["this"];
  if (e.kind !== "MemberExpr" || e.nonNull) return undefined;
  const object = path(e.object);
  return object && [...object, e.property];
}

const samePath = (a: string[] | undefined, b: string[]): boolean => !!a && a.length === b.length && a.every((name, i) => name === b[i]);
const overlap = (a: string[], b: string[]): boolean => a.every((name, i) => i >= b.length || name === b[i]);

/** The operands of `!`, `&&` and `||`, and what they compare with undefined. */
function subjects(test: Expr): Expr[] {
  if (test.kind === "UnaryExpr" && test.op === "!") return subjects(test.operand);
  if (test.kind === "BinaryExpr" && (test.op === "&&" || test.op === "||")) return [...subjects(test.left), ...subjects(test.right)];
  return [noneTest(test)?.subject ?? test];
}

/** The optional field that a path of plain fields ends with. */
function optionalField(e: Expr, ctx: Ctx): { type: Ty; boxed: boolean } | undefined {
  if (e.kind !== "MemberExpr" || e.nonNull) return undefined;
  const holder = e.object;
  if (holder.kind === "Identifier" ? !ctx.lookup(holder.name) || ctx.narrowings.some(n => n.v === ctx.lookup(holder.name))
    : holder.kind === "ThisExpr" ? !ctx.currentClass || !!ctx.ctorLocals : !plainField(holder, ctx)) return undefined;
  const info = ctx.types.get(inferType(holder, ctx).name);
  const field = info?.unionInfo ? undefined : info?.fields.get(e.property);
  if (!field) return undefined;
  const type = inferType(e, ctx);
  return type.name === "Option" && type.args[0] && isKnown(type.args[0]) ? { type, boxed: !!field.boxedLink } : undefined;
}

function plainField(e: Expr, ctx: Ctx): boolean {
  if (e.kind === "Identifier") return !!ctx.lookup(e.name);
  if (e.kind === "ThisExpr") return !!ctx.currentClass && !ctx.ctorLocals;
  if (e.kind !== "MemberExpr" || e.nonNull || !plainField(e.object, ctx)) return false;
  const info = ctx.types.get(inferType(e.object, ctx).name);
  return !info?.unionInfo && !!info?.fields.get(e.property) && inferType(e, ctx).name !== "Option";
}

/** The place itself, without the copy that reading a value makes. */
function placeCode(e: Expr, ctx: Ctx): string {
  if (e.kind === "Identifier") return ctx.lookup(e.name)!.rustName;
  if (e.kind === "MemberExpr") return `${placeCode(e.object, ctx)}.${rustName(e.property)}`;
  return "self";
}

/** Callbacks that run later, or elsewhere, own what they capture. */
const DETACHED = new Set(["spawn", "setTimeout", "setInterval", "setImmediate"]);
const isDetached = (n: Record<string, unknown>): boolean =>
  isExpr(n, "CallExpr") && (n.callee as Expr).kind === "Identifier" && DETACHED.has((n.callee as { name: string }).name);

/** What a rewritten node was, to put it back when the code is generated again. */
const originals = new WeakMap<object, Record<string, unknown>>();

function rewrite(node: Record<string, unknown>, next: Record<string, unknown>): void {
  if (!originals.has(node)) originals.set(node, { ...node });
  for (const key of Object.keys(node)) delete node[key];
  Object.assign(node, next);
}

function restore(node: Record<string, unknown>): void {
  const original = originals.get(node);
  if (!original) return;
  for (const key of Object.keys(node)) delete node[key];
  Object.assign(node, original);
  originals.delete(node);
}

/**
 * The optional fields that `test` checks and `region` reads become variables, in the test and in
 * the region: the functions that narrow a variable then apply. Returns what puts the code back.
 */
export function openFields(test: Expr, region: Node[], ctx: Ctx): () => void {
  const undo: (() => void)[] = [];
  // Fields left open by an earlier generation of the same statements.
  walk([test, region], n => { if (originals.has(n) && isExpr(n, "Identifier") && !ctx.lookup(n.name as string)) restore(n); });
  const tested = subjects(test).filter(e => e.kind === "MemberExpr");
  for (const subject of tested) {
    const field = optionalField(subject, ctx);
    const place = field && path(subject);
    if (!field || !place || !isKnown(field.type)) continue;
    const reads: Record<string, unknown>[] = [];
    const updates: (Expr & { kind: "AssignExpr" })[] = [];
    const tests = tested.filter(e => samePath(path(e), place)).length;
    let changed = false;
    let later = false;
    let handedOver = false;
    const names = new Set<string>();
    const kept = new Set<object>();
    let inTest = true;
    const visit = (n: Record<string, unknown>): boolean | void => {
      if (isDetached(n)) return false;
      // TypeScript does not narrow a field inside a function: it may run after a change.
      if (isExpr(n, "ArrowExpr") && !later) {
        later = true;
        walk(Object.values(n), visit);
        later = false;
        return false;
      }
      if (typeof n.name === "string") names.add(rustName(n.name));
      const e = n as unknown as Expr;
      // `u.nick ?? "-"`, `u.nick?.length`: the code asks again whether the value is there.
      if (!inTest) for (const x of optionalReads(n, ctx)) kept.add(x);
      if (e.kind === "OptionalExpr" && kept.has(e.value) && samePath(path(e.value), place)) {
        walk(e.then, visit);
        return false;
      }
      if (n.kind === "LoopStmt" || n.kind === "ForOfStmt") {
        // A change at the end of the loop is seen by the reads at its start.
        const before = [changed, reads.length, updates.length] as const;
        walk(Object.values(n), visit);
        if (changed && !before[0]) { reads.length = before[1]; updates.length = before[2]; }
        return false;
      }
      if (n.kind === "ExprStmt") {
        // `u.age += 1` is `u.age = u.age + 1`: it reads the value that is present.
        const update = n.expr as Expr;
        if (update.kind === "AssignExpr" && update.op !== "=" && !changed && !later && samePath(path(update.target), place)) updates.push(update);
      }
      if (e.kind === "AssignExpr") {
        const target = path(e.target);
        if (target && overlap(target, place)) {
          walk(e.value, visit);
          changed = true;
          return false;
        }
      }
      const p = path(e);
      if (!p) return;
      if (samePath(p, place)) {
        if (ctx.writes.has(e)) changed = true;
        if (later) handedOver = true;
        else if (!changed && !kept.has(n)) reads.push(n);
        return false;
      }
      if (p.length > place.length && overlap(p, place)) return; // `u.nick.length` reads `u.nick`
      if (overlap(p, place)) {
        // The object that holds the field: changed, or read whole.
        if (ctx.writes.has(e)) changed = true;
        handedOver = true;
      } else if (e.kind === "MemberExpr" && ctx.writes.has(e.object) && !ctx.writes.has(e) && overlap(path(e.object)!, place)) {
        // `u.reset()` may change the field; `u.total += 1` changes another one.
        changed = true;
      }
      return false;
    };
    walk(test, visit);
    if (changed) continue;
    inTest = false;
    walk(region, visit);
    if (reads.length + updates.length <= tests) continue;
    const name = place.join(".");
    const root = ctx.lookup(place[0]!);
    let bound = rustName(place.at(-1)!);
    if (names.has(bound)) bound = rustName(place.slice(-2).join("_"));
    while (names.has(bound)) bound += "_";
    const inner = field.type.args[0]!;
    const info: VarInfo = {
      rustName: bound, ty: field.type, mutable: false, mode: "ref",
      place: { code: placeCode(subject, ctx), boxed: field.boxed, clone: !isCopy(inner) && (changed || (handedOver && !!root && !root.mode)) },
    };
    ctx.declare(name, info);
    for (const e of updates) {
      const left = { ...e.target };
      const next = { ...e, op: "=", value: { kind: "BinaryExpr", op: e.op.slice(0, -1), left, right: e.value, pos: e.pos } };
      rewrite(e as unknown as Record<string, unknown>, next);
      undo.push(() => restore(e as unknown as Record<string, unknown>));
      reads.push(left as unknown as Record<string, unknown>);
    }
    for (const n of reads) {
      rewrite(n, { kind: "Identifier", name, pos: n.pos });
      const known = ctx.reused.has(n as unknown as Expr);
      ctx.reused.add(n as unknown as Expr);
      undo.push(() => {
        restore(n);
        if (!known) ctx.reused.delete(n as unknown as Expr);
      });
    }
    // `req.user!.id`: the value is known to be present.
    walk(region, n => {
      const e = n as unknown as Expr;
      if (e.kind === "MemberExpr" && e.nonNull && e.object.kind === "Identifier" && e.object.name === name) {
        e.nonNull = false;
        undo.push(() => { e.nonNull = true; });
      }
    });
  }
  return () => undo.reverse().forEach(f => f());
}

/** What a node reads as an optional value: the tested values, and the left of `??` and `?.`. */
function optionalReads(n: Record<string, unknown>, ctx: Ctx): Expr[] {
  const bare = (e: Expr | undefined): Expr[] => !e ? [] : [e];
  switch (n.kind) {
    case "IfStmt": case "LoopStmt": case "ConditionalExpr": return bare(n.test as Expr | undefined);
    case "OptionalExpr": return [n.value as Expr];
    case "CallExpr": {
      // `count(x)` with `n?: int`: the parameter takes the optional value as it is.
      const callee = n.callee as Expr, args = n.args as Expr[];
      if (callee.kind !== "Identifier" || ctx.lookup(callee.name)) return [];
      if (callee.name === "clearTimeout" || callee.name === "clearInterval") return args;
      const params = ctx.fns.get(callee.name)?.params;
      return args.filter((_, i) => params?.[i]?.ty.name === "Option");
    }
    case "UnaryExpr": return n.op === "!" ? [n.operand as Expr] : [];
    case "BinaryExpr": {
      if (n.op === "??") return [n.left as Expr];
      if (n.op === "&&" || n.op === "||") return [n.left as Expr, n.right as Expr];
      return bare(noneTest(n as unknown as Expr)?.subject);
    }
    default: return [];
  }
}

/** The region reads the value that an absence test looks at. */
function readsSubject(test: Expr, region: Node[]): boolean {
  let found = false;
  for (const subject of subjects(test)) {
    const p = path(subject);
    if (p) walk(region, n => { if (samePath(path(n as unknown as Expr), p)) found = true; });
  }
  return found;
}

const optional = (e: Expr, ctx: Ctx): boolean => {
  const t = path(e) ? inferType(e, ctx) : undefined;
  return t?.name === "Option" && !!t.args[0] && isKnown(t.args[0]);
};

/**
 * The opposite of a test that is true when values are absent, written as a presence test:
 * `x === undefined` → `x !== undefined`, `!x || y === undefined` → `x && y !== undefined`.
 */
function present(test: Expr, ctx: Ctx): Expr | undefined {
  if (test.kind === "BinaryExpr" && test.op === "||") {
    const left = present(test.left, ctx), right = present(test.right, ctx);
    return left && right && { ...test, op: "&&", left, right };
  }
  if (test.kind === "UnaryExpr" && test.op === "!" && optional(test.operand, ctx)) return test.operand;
  const none = noneTest(test);
  if (test.kind !== "BinaryExpr" || !none || none.present || !optional(none.subject, ctx)) return undefined;
  return { ...test, op: test.op.length === 3 ? "!==" : "!=" };
}

/** `x === undefined ? a : f(x)` → `x !== undefined ? f(x) : a`. */
export function presentFirst(e: Conditional, ctx: Ctx): Conditional {
  if (!readsSubject(e.test, [e.else])) return e;
  const test = present(e.test, ctx);
  return test ? { ...e, test, then: e.else, else: e.then } : e;
}

/** `if (x === undefined) { A } else { f(x); }` → `if (x !== undefined) { f(x); } else { A }`. */
export function presentBranchFirst(s: IfStmt, ctx: Ctx): IfStmt {
  if (!s.else || !readsSubject(s.test, [s.else])) return s;
  const test = present(s.test, ctx);
  if (!test) return s;
  const block = (body: Stmt): Stmt => (body.kind === "Block" ? body : { kind: "Block", body: [body], pos: body.pos });
  return { ...s, test, then: block(s.else), else: block(s.then) };
}

/** `a && b && c` → [a, b, c]. */
const chain = (e: Expr, op: string): Expr[] => (e.kind === "BinaryExpr" && e.op === op ? [...chain(e.left, op), ...chain(e.right, op)] : [e]);

/** The field at the end of `props`, read from the value of an optional place, is optional too. */
function endsOptional(holder: Expr, props: string[], ctx: Ctx): boolean {
  const type = inferType(holder, ctx);
  if (type.name !== "Option") return false;
  let end: Ty | undefined = type.args[0];
  for (const prop of props) end = end && ctx.types.get(end.name)?.fields.get(prop)?.ty;
  return end?.name === "Option";
}

/**
 * `u.home !== undefined && u.home.city !== undefined`, where `region` reads `u.home.city`: the
 * second value is inside the first one, so the test is cut there and each part narrows its own.
 */
function splitNested(test: Expr, op: "&&" | "||", region: Node[], ctx: Ctx): [Expr, Expr] | undefined {
  const parts = chain(test, op);
  if (parts.length < 2) return undefined;
  const subject = (e: Expr): Expr => noneTest(e)?.subject ?? (e.kind === "UnaryExpr" && e.op === "!" ? e.operand : e);
  for (let k = 1; k < parts.length; k++) {
    const inner = path(subject(parts[k]!));
    if (!inner || !readsSubject(parts[k]!, region)) continue;
    const holder = parts.slice(0, k).map(subject).find(e => {
      const p = path(e);
      return p && p.length < inner.length && overlap(p, inner) && endsOptional(e, inner.slice(p.length), ctx);
    });
    if (!holder) continue;
    const join = (list: Expr[]) => list.reduce((left, right): Expr => ({ kind: "BinaryExpr", op, left, right, pos: left.pos }));
    return [join(parts.slice(0, k)), join(parts.slice(k))];
  }
  return undefined;
}

/** `if (a && a.b) { A } else { B }` → `if (a) { if (a.b) { A } else { B } } else { B }`. */
export function splitBranch(s: IfStmt, ctx: Ctx): IfStmt {
  const cut = splitNested(s.test, "&&", [s.then], ctx);
  if (!cut) return s;
  const inner: IfStmt = { ...s, test: cut[1] };
  return { ...s, test: cut[0], then: { kind: "Block", body: [inner], pos: s.pos } };
}

/** `if (!a || !a.b) return;` → `if (!a) return; if (!a.b) return;`. */
export function splitGuard(s: IfStmt, ctx: Ctx): [IfStmt, IfStmt] | undefined {
  const following = ctx.following.get(s) ?? [];
  const cut = s.else ? undefined : splitNested(s.test, "||", following, ctx);
  if (!cut) return undefined;
  const second: IfStmt = { ...s, test: cut[1] };
  const first: IfStmt = { ...s, test: cut[0] };
  ctx.following.set(second, following);
  ctx.following.set(first, [second, ...following]);
  return [first, second];
}

/** `a && a.b ? x : y` → `a ? (a.b ? x : y) : y`. */
export function splitTernary(e: Conditional, ctx: Ctx): Conditional {
  const cut = splitNested(e.test, "&&", [e.then], ctx);
  return cut ? { ...e, test: cut[0], then: { ...e, test: cut[1] } } : e;
}

/** The place that a statement leaves with a value: `x = v;`, or `if (x === undefined) { ...; x = v; }`. */
function assigned(s: Stmt, ctx: Ctx): Expr | undefined {
  if (s.kind === "IfStmt") {
    const last = s.then.kind === "Block" ? s.then.body.at(-1) : s.then;
    const target = !s.else && last && last.kind === "ExprStmt" ? assigned(last, ctx) : undefined;
    const place = target && path(target);
    // The other path is the one where the value was there.
    const absent = place && chain(s.test, "||").some(t => {
      const none = noneTest(t);
      const subject = none ? (none.present ? undefined : none.subject) : t.kind === "UnaryExpr" && t.op === "!" ? t.operand : undefined;
      return subject && samePath(path(subject), place);
    });
    return absent ? target : undefined;
  }
  if (s.kind !== "ExprStmt" || s.expr.kind !== "AssignExpr" || s.expr.op !== "=" || isNone(s.expr.value, ctx)) return undefined;
  const { target, value } = s.expr;
  if (!path(target) || !optional(target, ctx)) return undefined;
  const t = inferType(value, ctx);
  return isKnown(t) && t.name !== "Option" ? target : undefined;
}

/**
 * After `if (this.cache === undefined) { this.cache = load(); }`, TypeScript reads `this.cache` as
 * its value: `let Some(cache) = self.cache.as_deref() else { unreachable!() };`.
 */
export function narrowAssigned(s: Stmt, ctx: Ctx): string[] {
  if (s.kind !== "IfStmt" && s.kind !== "ExprStmt") return [];
  const following = ctx.following.get(s);
  const target = following?.length ? assigned(s, ctx) : undefined;
  if (!following || !target) return [];
  const bind = (name: string, owned: boolean): string[] => {
    const n = narrowed({ subject: { kind: "Identifier", name, pos: s.pos } }, ctx);
    if (!n) return [];
    const b = binding(n, owned);
    ctx.declare(name, b.info);
    return [`let Some(${b.info.rustName}) = ${b.source} else { unreachable!() };`];
  };
  if (target.kind === "Identifier") return readsValue(target.name, following, ctx) ? bind(target.name, false) : [];
  const name = path(target)!.join(".");
  const test: Expr = { kind: "BinaryExpr", op: "!==", left: { ...target }, right: { kind: "Identifier", name: "undefined", pos: s.pos }, pos: s.pos };
  const before = ctx.lookup(name);
  openFields(test, following, ctx);
  return ctx.lookup(name) === before ? [] : bind(name, true);
}

/** The statements only read a variable as its value, and never change it. */
function readsValue(name: string, following: Stmt[], ctx: Ctx): boolean {
  if (writes(name, following, ctx)) return false;
  const kept = new Set<object>();
  let value = false;
  let optionalRead = false;
  walk(following, n => {
    for (const x of optionalReads(n, ctx)) kept.add(x);
    if (n.kind === "LetDecl" && n.name === name) optionalRead = true;
    if (!isExpr(n, "Identifier") || n.name !== name) return;
    if (kept.has(n)) optionalRead = true;
    else value = true;
  });
  return value && !optionalRead;
}
