// A loop that reads or writes several arrays at the same index:
//
//   for (let j = 0; j < size; j++) row[j] += factor * b[k][j];
//
//   if size > 0 {
//       let count = size as usize;
//       for (row_j, &b_j) in row[..count].iter_mut().zip(&b[k as usize][..count]) {
//           *row_j += factor * b_j;
//       }
//   }
//
// The bounds are checked once, before the loop, and the processor can handle several elements at a
// time. A program that goes past the end of an array still stops. `if`: with no element to visit,
// `b[k]` is not read, as in TypeScript.

import type { Expr, LetDecl, Stmt } from "../ast.js";
import { forEachExpr, rustName, type Ctx } from "./context.js";
import { emitExpr, inferType } from "./expr.js";
import { isCopy, isNumeric, UNKNOWN } from "./types.js";

type Identifier = Expr & { kind: "Identifier" };

export interface ParallelLoop {
  /** The lines around the loop: a condition, the number of elements. */
  guard?: string;
  count?: string;
  header: string;
}

const root = (e: Expr): string | undefined => e.kind === "IndexExpr" ? root(e.object) : e.kind === "Identifier" ? e.name : undefined;

/** `row`, `b[k]`, `cube[i][0]`: an array found without the counter. */
function isPlace(e: Expr, counter: string): boolean {
  if (e.kind === "Identifier") return e.name !== counter;
  return e.kind === "IndexExpr" && isPlace(e.object, counter) && (e.index.kind === "Literal" || (e.index.kind === "Identifier" && e.index.name !== counter));
}

/** Only arithmetic on variables, constants and elements. */
function arithmetic(e: Expr, counter: string, visit: (access: Expr & { kind: "IndexExpr" }) => void): boolean {
  switch (e.kind) {
    case "Literal": return e.litKind === "number";
    case "Identifier": return e.name !== counter;
    case "UnaryExpr": return e.op === "-" && arithmetic(e.operand, counter, visit);
    case "BinaryExpr": return ["+", "-", "*", "/", "%"].includes(e.op) && arithmetic(e.left, counter, visit) && arithmetic(e.right, counter, visit);
    case "IndexExpr":
      if (e.index.kind === "Identifier" && e.index.name === counter) {
        visit(e);
        return isPlace(e.object, counter);
      }
      return isPlace(e, counter);
    default: return false;
  }
}

/** The loop over several arrays, from index 0 to `end`; undefined when the body has another form. */
export function parallelLoop(init: LetDecl, end: Expr, length: Identifier | undefined, body: Stmt | undefined, ctx: Ctx): ParallelLoop | undefined {
  if (init.init?.kind !== "Literal" || init.init.value !== 0 || body?.kind !== "ExprStmt" || body.expr.kind !== "AssignExpr") return;
  const { target, value, op, postfix } = body.expr;
  if (postfix || !["=", "+=", "-=", "*=", "/="].includes(op)) return;
  const accesses: (Expr & { kind: "IndexExpr" })[] = [];
  const see = (e: Expr & { kind: "IndexExpr" }) => { accesses.push(e); };
  if (!arithmetic(target, init.name, see) || !arithmetic(value, init.name, see)) return;
  const written = accesses.includes(target as never) ? target as Expr & { kind: "IndexExpr" } : undefined;
  if (!written && target.kind !== "Identifier") return;

  // One place per array, the written one first.
  const places = new Map<string, { object: Expr; accesses: Expr[] }>();
  for (const access of accesses) {
    const t = inferType(access.object, ctx);
    const item = t.args[0] ?? UNKNOWN;
    if (t.name !== "Vec" || t.typedBytes || !isCopy(item) || !isNumeric(item)) return;
    const code = emitExpr(access.object, ctx);
    if (!/^\w+(\[\w+( as usize)?\])*$/.test(code)) return;
    const place = places.get(code) ?? { object: access.object, accesses: [] };
    place.accesses.push(access);
    places.set(code, place);
  }
  if (places.size < 2) return;
  // The written array or variable is not read in another way.
  const writtenRoot = root(target)!;
  let reads = 0;
  forEachExpr([{ kind: "ExprStmt", expr: value, pos: value.pos }], e => { if (e.kind === "Identifier" && e.name === writtenRoot) reads++; });
  const own = written ? places.get(emitExpr(written.object, ctx))!.accesses.length - 1 : 0;
  if (reads !== own || (!written && accesses.some(a => root(a) === writtenRoot))) return;
  if (written && end.kind === "Identifier" && end.name === writtenRoot) return;

  const direct = [...places.values()].every(p => p.object.kind === "Identifier");
  const lengthCode = length && emitExpr(length, ctx);
  const literal = end.kind === "Literal";
  if (literal && !(Number(end.value) > 0)) return;
  // The length of an array that is only read can be asked inside the loop header.
  const inline = lengthCode && !(written && emitExpr(written.object, ctx) === lengthCode);
  const count = literal ? emitExpr(end, ctx) : inline ? lengthCode + ".len()" : ctx.freshName("count");
  const taken: string[] = [];
  const names = [...places].map(([code, place]) => {
    const name = ctx.freshName(rustName(root(place.object)!) + "_" + rustName(init.name), taken);
    taken.push(name);
    const mutable = !!written && place.accesses.includes(written);
    for (const access of place.accesses)
      ctx.iteratedAccess.set(access, mutable ? access === written ? "*" + name : `(*${name})` : name);
    const whole = code === lengthCode;
    return { pattern: mutable ? name : "&" + name, first: `${code}${whole ? "" : `[..${count}]`}.${mutable ? "iter_mut" : "iter"}()`, next: whole ? code + ".iter()" : `&${code}[..${count}]` };
  });
  const [first, ...others] = names;
  const pattern = others.reduce((code, n) => `(${code}, ${n.pattern})`, first!.pattern);
  const header = `for ${pattern} in ${first!.first}${others.map(n => `.zip(${n.next})`).join("")}`;
  if (literal) return { header };
  if (length) return { header, ...(!inline && { count: `let ${count} = ${lengthCode}.len();` }), ...(!direct && { guard: `if !${lengthCode}.is_empty() {` }) };
  const size = emitExpr(end, ctx);
  return { header, count: `let ${count} = ${size} as usize;`, guard: `if ${size} > 0 {` };
}
