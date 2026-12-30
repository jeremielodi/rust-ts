// P8-4a: the results of next() read by hand.
//
//   const r = it.next();                       let r = it.next();
//   if (!r.done) console.log(r.value);         while (!r.done) { use(r.value); r = it.next(); }
//   const { value, done } = it.next();         it.next().value
//
// An IteratorResult<T> is an Option<T> in Rust: Some(value), or None once the iterator is done.
// Before the declarations are collected, `r.done` becomes `r === undefined` and `r.value` becomes `r`,
// so that the narrowing of optional values applies to them.
import type { BindingPattern, Expr, LetDecl, Program, Stmt } from "./ast.js";
import { CompileError } from "./diagnostics.js";

type Node = { kind?: string; [key: string]: unknown };
/** A result variable, the `done` of a destructured result (with the name of its value), or another variable. */
type Entry = { kind: "result" } | { kind: "done"; value: string } | { kind: "value" } | { kind: "other" };
// A generator with a final value keeps done separate from value. Remember
// the projection until the receiver type is available in code generation.
export const iteratorValues = new WeakSet<Expr>();
const doneReceivers = new WeakSet<Expr>();
type Env = Map<string, Entry>;

const undefinedAt = (pos: number): Expr => ({ kind: "Identifier", name: "None", pos });
const finished = (value: Expr, op: "===" | "!==", pos: number): Expr => {
  doneReceivers.add(value);
  return { kind: "BinaryExpr", op, left: value, right: undefinedAt(pos), pos };
};

const isNext = (e: Expr | undefined): boolean =>
  e?.kind === "CallExpr" && e.args.length <= 1 && e.callee.kind === "MemberExpr" && e.callee.property === "next";

/** The program has another next() (a queue, a cursor): its results are read as they are declared. */
function hasOtherNext(program: Program): boolean {
  return program.body.some(s => (s.kind === "ClassDecl" || s.kind === "InterfaceDecl") &&
    (s.methods.some(m => m.name === "next" && !(m.returnType?.kind === "TypeRef" && m.returnType.name === "IteratorResult")) ||
      s.fields.some(f => f.name === "next" && f.type?.kind === "FunctionType" &&
        !(f.type.result.kind === "TypeRef" && f.type.result.name === "IteratorResult")) ||
      (s.fields.some(f => f.name === "done") && s.fields.some(f => f.name === "value"))));
}

export function readIteratorResults(program: Program): void {
  if (hasOtherNext(program)) return;
  visitList(program.body as unknown as Node[], new Map());
}

function visitList(list: Node[], outer: Env): void {
  const env = new Map(outer);
  for (let i = 0; i < list.length; i++) {
    const s = list[i] as unknown as Stmt;
    if (s.kind === "LetDecl" && s.pattern && isNext(s.init)) {
      const parts = destructured(s, s.pattern, env);
      if (parts) {
        list.splice(i, 1, parts as unknown as Node);
        visitValue(parts, "init", env);
        continue;
      }
    }
    list[i] = visit(list[i]!, env);
  }
}

/** `const { value, done } = it.next()` → `const value = it.next()`, and each `done` reads `value === undefined`. */
function destructured(s: LetDecl, p: BindingPattern, env: Env): LetDecl | undefined {
  if (p.kind === "ArrayPattern" || !p.props.length || p.props.some(b => b.key !== "value" && b.key !== "done")) return undefined;
  if (s.mutable) throw new CompileError("the parts of an iterator result are constants", s.pos, "const { value, done } = it.next();");
  const done = p.props.find(b => b.key === "done");
  const value = p.props.find(b => b.key === "value")?.name ?? done!.name + "_value";
  env.set(value, { kind: "value" });
  if (done) env.set(done.name, { kind: "done", value });
  const { pattern: _, ...rest } = s;
  return { ...rest, name: value };
}

function declare(s: Node, env: Env): void {
  const type = s.type as { kind: string; name?: string } | undefined;
  if (typeof s.name !== "string") return;
  const result = isNext(s.init as Expr | undefined) || (type?.kind === "TypeRef" && type.name === "IteratorResult");
  env.set(s.name, { kind: result ? "result" : "other" });
}

function visitValue(owner: object, key: string, env: Env): void {
  const o = owner as Record<string, unknown>;
  const v = o[key];
  if (Array.isArray(v)) {
    if (key === "body") return visitList(v as Node[], env);
    for (let i = 0; i < v.length; i++) if (v[i] && typeof v[i] === "object") visitValue(v, String(i), env);
  } else if (v && typeof v === "object") o[key] = visit(v as Node, env);
}

function visit(n: Node, env: Env): Node {
  switch (n.kind) {
    case "UnaryExpr": {
      const e = n as unknown as Expr & { kind: "UnaryExpr" };
      const done = e.op === "!" ? readDone(e.operand, env, "!==") : undefined;
      if (done) return visit(done as unknown as Node, env);
      break;
    }
    case "Identifier": case "MemberExpr": {
      const e = n as unknown as Expr;
      const done = readDone(e, env, "===");
      if (done) return visit(done as unknown as Node, env);
      if (e.kind === "MemberExpr" && e.property === "value" && isResult(e.object, env)) {
        iteratorValues.add(e.object);
        return visit(e.object as unknown as Node, env);
      }
      if (e.kind === "Identifier" && !doneReceivers.has(e) && env.get(e.name)?.kind === "value") iteratorValues.add(e);
      // A fresh next() cannot have been narrowed by a done check. Accessing
      // a field on its missing value throws, just like an explicit value!.
      if (e.kind === "MemberExpr" && !e.optional && e.object.kind === "MemberExpr" &&
          e.object.property === "value" && isNext(e.object.object)) e.nonNull = true;
      return children(n, env);
    }
    case "CallExpr": {
      const e = n as unknown as Expr & { kind: "CallExpr" };
      if (e.callee.kind === "MemberExpr" && e.callee.object.kind === "Identifier" && e.callee.object.name === "console")
        for (const a of e.args) if (isResult(a, env))
          throw new CompileError("an iterator result is read through .value and .done", a.pos, "const r = it.next(); console.log(r.value, r.done);");
      break;
    }
    case "LetDecl": {
      children(n, env);
      declare(n, env);
      return n;
    }
    case "LoopStmt": env = new Map(env); break;
    case "ForOfStmt": env = new Map(env); env.set(String(n.name), { kind: "other" }); break;
    case "FnDecl": case "ArrowExpr": env = parameters(n, env); break;
  }
  // A method, a constructor: they have no kind.
  if (!n.kind && Array.isArray(n.params)) env = parameters(n, env);
  return children(n, env);
}

function parameters(n: Node, outer: Env): Env {
  const env = new Map(outer);
  for (const p of (n.params as Node[] | undefined) ?? []) declare(p, env);
  return env;
}

function children(n: Node, env: Env): Node {
  // The init of a for loop declares its variable before the test, the body and the update.
  if (n.kind === "LoopStmt" && n.init) visitValue(n, "init", env);
  for (const key of Object.keys(n)) {
    if (key === "comments" || key === "after" || key === "type" || (n.kind === "LoopStmt" && key === "init")) continue;
    visitValue(n, key, env);
  }
  return n;
}

const isResult = (e: Expr, env: Env): boolean => isNext(e) || (e.kind === "Identifier" && env.get(e.name)?.kind === "result");

/** `r.done`, or the `done` of a destructured result. */
function readDone(e: Expr, env: Env, op: "===" | "!=="): Expr | undefined {
  if (e.kind === "MemberExpr" && e.property === "done" && isResult(e.object, env)) return finished(e.object, op, e.pos);
  const entry = e.kind === "Identifier" ? env.get(e.name) : undefined;
  return entry?.kind === "done" ? finished({ kind: "Identifier", name: entry.value, pos: e.pos }, op, e.pos) : undefined;
}
