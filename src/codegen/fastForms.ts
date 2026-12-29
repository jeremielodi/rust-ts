// Shorter Rust forms with the same result, found by comparing the generated programs with
// hand-written ones (bench/):
//
//   for (let j = i + 1; j < xs.length; j++)   →  for j in i + 1..xs.len()      an index is a usize
//   Math.floor((low + high) / 2)              →  (low + high).div_euclid(2)    no detour by doubles
//   text += `${n};`                           →  write!(text, "{n};").unwrap() no temporary text
//   `${n}`                                   →  n.to_string()               no format to read
//   for (const word of text.split(" "))       →  for word in text.split(' ')   no array of copies

import type { Expr, ForOfStmt, LoopStmt, Stmt, TemplateExpr } from "../ast.js";
import { forEachExpr, rustName, type Ctx } from "./context.js";
import { ATOM, emitExpr, inferType, rustStringLiteral, usesName, wrap } from "./expr.js";
import { doubleToString } from "./doubleText.js";
import { writesTo } from "./unions.js";
import { isInt, isString, type Ty } from "./types.js";

// ---------- counters ----------

/** `i`, `i + 1`, `a - b`: the start of a counter, which has no effect. */
export function simpleStart(e: Expr): boolean {
  if (e.kind === "Identifier") return true;
  if (e.kind === "Literal") return e.litKind === "number";
  return e.kind === "BinaryExpr" && (e.op === "+" || e.op === "-") && simpleStart(e.left) && simpleStart(e.right);
}

/** `i` or `i + 1`: never negative when `i` is an index. */
function followsIndex(e: Expr, name: string): boolean {
  if (e.kind === "Identifier") return e.name === name;
  return e.kind === "BinaryExpr" && e.op === "+" && followsIndex(e.left, name) &&
    e.right.kind === "Literal" && e.right.litKind === "number" && /^\d+$/.test(e.right.raw);
}

/**
 * The uses of the counter `name` that start the counter of an inner loop which is itself an index.
 * `isIndex` tells whether that inner loop counts with a usize when it starts from one.
 */
export function innerStarts(body: Stmt, name: string, isIndex: (loop: LoopStmt) => boolean): Set<Expr> {
  const found = new Set<Expr>();
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== "object") return;
    const loop = node as LoopStmt;
    if (loop.kind === "LoopStmt" && loop.init?.kind === "LetDecl" && !loop.init.type && loop.init.name !== name &&
        loop.init.init && followsIndex(loop.init.init, name) && isIndex(loop))
      forEachExpr([loop.init], e => { if (e.kind === "Identifier") found.add(e); });
    for (const [key, value] of Object.entries(node)) if (typeof value === "object" && !/omments$|^after$/.test(key)) walk(value);
  };
  walk(body);
  return found;
}

// ---------- integer division ----------

const EXACT = new Set(["i8", "i16", "i32", "u8", "u16", "u32"]);

/**
 * Math.floor and Math.trunc of an integer divided by a positive constant. A double holds every
 * 32-bit integer, so the integer division gives the same result.
 */
export function exactDivision(name: string, left: string, right: Expr, t: Ty): string | undefined {
  if (!EXACT.has(t.name) || right.kind !== "Literal" || !/^\d+$/.test(right.raw) || Number(right.value) === 0) return undefined;
  if (name === "trunc" || (name === "floor" && t.name.startsWith("u"))) return `${left} / ${right.raw}`;
  return name === "floor" ? `${left}.div_euclid(${right.raw})` : undefined;
}

// ---------- text ----------

const root = (e: Expr): Expr => e.kind === "MemberExpr" || e.kind === "IndexExpr" ? root(e.object) : e;

/** `text += value`, where `code` is the Rust of `value`: a format! is written directly into the text. */
export function appendFormat(target: Expr, place: string, value: Expr, code: string, ctx: Ctx): string | undefined {
  if (!code.startsWith("format!(") || !code.endsWith(")") || code.includes(".await")) return undefined;
  // The value must not read the text that is being written.
  const owner = root(target);
  if (owner.kind !== "Identifier") return undefined;
  let reads = false;
  forEachExpr([{ kind: "ExprStmt", expr: value, pos: value.pos }], e => {
    if ((e.kind === "Identifier" && e.name === owner.name)) reads = true;
  });
  if (reads) return undefined;
  ctx.uses.add("use std::fmt::Write as _;");
  return `write!(${place}, ${code.slice("format!(".length)}.unwrap()`;
}

/** `${n}` with one number: n.to_string(). */
export function numberText(e: TemplateExpr, ctx: Ctx): string | undefined {
  const [span] = e.spans;
  if (e.head || e.spans.length !== 1 || !span || span.text || span.comments?.length || span.after?.length) return undefined;
  if (inferType(span.expr, ctx).name === "f64" && span.expr.kind !== "Literal") return doubleToString(span.expr, ctx);
  if (span.expr.kind === "Literal" || !isInt(inferType(span.expr, ctx))) return undefined;
  return wrap(span.expr, ctx, ATOM) + ".to_string()";
}

/** The pattern of `split` for a constant separator: a char when there is only one. */
function separator(e: Expr | undefined): string | undefined {
  if (e?.kind !== "Literal" || e.litKind !== "string" || !e.value) return undefined;
  const text = String(e.value);
  return /^[ -&(-[\]-~]$/.test(text) ? `'${text}'` : rustStringLiteral(text);
}

/** `text.split(",")` with a constant separator and no limit. */
export function splitConstant(recv: string, args: Expr[]): string | undefined {
  const [sep] = args;
  if (args.length !== 1 || sep?.kind !== "Literal" || sep.litKind !== "string") return undefined;
  const pattern = separator(sep);
  recv = recv.replace(/^String::from\(("(?:[^"\\]|\\.)*")\)$/, "$1"); // no copy of a constant
  // JavaScript splits "" between UTF-16 units: half of a pair has no text in Rust.
  return pattern ? `${recv}.split(${pattern}).map(String::from).collect::<Vec<String>>()`
    : `${recv}.encode_utf16().map(|unit| char::from_u32(unit.into()).unwrap_or('\\u{FFFD}').to_string()).collect::<Vec<String>>()`;
}

/** `for (const word of text.split(" "))`: the words are read in place when the loop does not change the text. */
export function splitLoop(s: ForOfStmt, ctx: Ctx): string | undefined {
  const call = s.iterable;
  if (s.pattern || ctx.mutated.has(s) || call.kind !== "CallExpr" || call.callee.kind !== "MemberExpr" ||
      call.callee.property !== "split" || call.args.length !== 1) return undefined;
  const text = call.callee.object;
  const pattern = separator(call.args[0]);
  if (!pattern || text.kind !== "Identifier" || !isString(inferType(text, ctx)) || writesTo(text, [s.body], ctx)) return undefined;
  const code = emitExpr(text, ctx);
  if (!/^\w+$/.test(code)) return undefined;
  const body = s.body.kind === "Block" ? s.body : { kind: "Block" as const, body: [s.body], pos: s.pos };
  const name = rustName(s.name);
  ctx.declare(s.name, { rustName: name, ty: inferType(text, ctx), mutable: s.mutable, mode: "ref" });
  return `for ${usesName(body, s.name) ? name : "_"} in ${code}.split(${pattern})`;
}
