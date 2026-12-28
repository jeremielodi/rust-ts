// `while (x !== undefined) { ... x = next(); }`: x holds its value in the body, until the
// statement that gives the next one.
//
//   while (row !== undefined) { total += row.length; row = q.next(); }
//     →  while let Some(row_value) = row.as_deref() { total += ...; row = q.next(); }
//
// After the assignment, TypeScript reads x with its declared type again: a loop that does so
// keeps the plain test.
import type { Expr, LoopStmt, Stmt } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { forEachNode } from "./lending.js";
import { binding, narrowed, noneTest } from "./optional.js";
import { narrowArm, subjectCode, tagBranches, writesTo } from "./unions.js";
import { isCopy } from "./types.js";

const andChain = (e: Expr): Expr[] => e.kind === "BinaryExpr" && e.op === "&&" ? [...andChain(e.left), e.right] : [e];

/** The assignments `x = value` of a tree. */
const assigns = (n: { kind: string }, name: string): boolean => {
  const e = n as Expr;
  return e.kind === "AssignExpr" && e.target.kind === "Identifier" && e.target.name === name;
};

function writes(node: unknown, name: string): boolean {
  let found = false;
  forEachNode(node, n => { if (assigns(n, name)) found = true; });
  return found;
}

function reads(node: unknown, name: string): boolean {
  let found = false;
  forEachNode(node, (n, parent) => {
    if (n.kind === "Identifier" && (n as { name?: string }).name === name &&
        !(parent && assigns(parent as { kind: string }, name) && (parent as { target?: unknown }).target === n)) found = true;
  });
  return found;
}

/** True when no path of an iteration reads x after giving it a new value. */
function ordered(list: Stmt[], name: string, later: boolean): boolean {
  const last = list.at(-1);
  if (last && ["LoopControl", "ReturnStmt", "ThrowStmt"].includes(last.kind)) later = false;
  for (const s of [...list].reverse()) {
    if (writes(s, name)) {
      if (s.kind === "ExprStmt" && assigns(s.expr, name)) {
        if (later || (s.expr as { op?: string }).op !== "=" || writes((s.expr as Expr & { kind: "AssignExpr" }).value, name)) return false;
      } else if (s.kind === "Block") {
        if (!ordered(s.body, name, later)) return false;
      } else if (s.kind === "IfStmt" && !writes(s.test, name)) {
        for (const part of [s.then, s.else]) if (part && !ordered([part], name, later)) return false;
      } else return false;
    }
    later ||= reads(s, name);
  }
  return true;
}

/** Recheck the discriminant on every iteration. A final reassignment targets the union. */
export function unionLoop(s: LoopStmt, ctx: Ctx) {
  const test = s.test && tagBranches(s.test, ctx);
  if (!test?.then || test.access.object.kind !== "Identifier") return;
  const object = test.access.object;
  const body: Stmt[] = [s.body];
  if (s.update) body.push({ kind: "ExprStmt", expr: s.update, pos: s.pos });
  if (test.guard) body.unshift({ kind: "ExprStmt", expr: test.guard, pos: test.guard.pos });
  if (!reads(body, object.name)) return;
  const changed = writes(body, object.name);
  if (changed && !ordered(body, object.name, false)) return;
  const mutable = writesTo(object, body, ctx);
  const arm = narrowArm(test.access, test.then, body, mutable, ctx, changed);
  const n = arm.narrowing;
  const header = `while let ${arm.pattern} = ${subjectCode(object, mutable, ctx)}`;
  return { header, guard: test.guard, narrowing: changed && n?.whole ? undefined : n, declare() {
    if (changed && n?.whole) ctx.declare(object.name, { ...n.whole, outer: n.v });
  } };
}

/** The header of the loop; `declare` gives x its value type in the body. */
export function narrowedLoop(s: LoopStmt, ctx: Ctx, emit: (e: Expr) => string): { header: string; declare: () => void } | undefined {
  if (!s.test) return undefined;
  const [first, ...rest] = andChain(s.test);
  const test = noneTest(first!);
  const n = test?.present ? narrowed(test, ctx) : undefined;
  if (!n || n.v.mode === "mut" || !reads([s.body, s.update], n.name)) return undefined;
  let hidden = false;
  forEachNode(s.body, d => { if (d.kind === "LetDecl" && (d as { name?: string }).name === n.name) hidden = true; });
  const inBody = writes(s.body, n.name);
  if (hidden || (inBody && s.update)) return undefined;
  if (!ordered([s.body, ...(s.update ? [{ kind: "ExprStmt", expr: s.update, pos: s.pos } as Stmt] : [])], n.name, false)) return undefined;
  const changed = inBody || writes(s.update, n.name);
  const b = binding(n, false);
  const name = changed ? ctx.freshName(n.v.rustName + "_value") : n.v.rustName;
  const info = { ...b.info, rustName: name, ...(changed && { outer: n.v }) };
  let source = b.source;
  if (rest.length) {
    const condition = rest.reduce((left, right): Expr => ({ kind: "BinaryExpr", op: "&&", left, right, pos: s.pos }));
    ctx.pushScope();
    ctx.declare(n.name, info);
    const code = emit(condition);
    ctx.popScope();
    // The closure sees the value by reference: a copy, or the reference itself.
    source = `${source.startsWith("&") && !isCopy(n.inner) ? n.v.rustName + ".as_ref()" : source}.filter(|&${name}| ${code})`;
  }
  return { header: `while let Some(${name}) = ${source}`, declare: () => ctx.declare(n.name, info) };
}

/** `x = next()` in such a loop writes the variable itself, not the value of the iteration. */
export function outerTarget(e: Expr & { kind: "AssignExpr" }, ctx: Ctx, emitOwned: (e: Expr, expected: import("./types.js").Ty) => string): string | undefined {
  if (e.target.kind !== "Identifier") return undefined;
  const outer = ctx.lookup(e.target.name)?.outer;
  if (!outer) return undefined;
  if (!outer.mutable) fail(`cannot modify \`${e.target.name}\`: it is a constant`, e.target.pos, `declare it with \`let ${e.target.name}\``);
  return `${outer.rustName} = ${emitOwned(e.value, outer.ty)}`;
}
