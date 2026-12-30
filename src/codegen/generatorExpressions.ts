import type { ArrowExpr, Expr, FnDecl, Param, Program, Stmt, TypeNode } from "../ast.js";
import { fail, forEachExpr, type Ctx } from "./context.js";
import { freeReads } from "./moduleConstants.js";
import { literalType } from "./express.js";

type Scope = Map<string, TypeNode | undefined>;
const captureCounts = new WeakMap<FnDecl, number>();

export function checkGeneratorCaptures(fn: FnDecl, ctx: Ctx): void {
  const count = captureCounts.get(fn);
  if (!count) return;
  for (const p of ctx.fns.get(fn.name)!.params.slice(0, count)) {
    if (ctx.mutated.has(p)) fail(`a generator expression cannot modify captured variable \`${p.name}\``, fn.pos,
      "use a local variable inside the generator or a generator method with a shared field");
  }
}

/** Keep a local factory in its lexical scope. Its captures become owned
 * arguments of the generator, so each invocation creates independent state. */
export function liftGeneratorExpressions(program: Program): void {
  if (!program.hasGeneratorExpressions) return;
  delete program.hasGeneratorExpressions;
  const helpers: FnDecl[] = [];
  const taken = new Set(program.body.flatMap(s => "name" in s ? [s.name] : []));

  function lift(a: ArrowExpr, scope: Scope, binding?: string) {
    const meta = a.generatorExpression!;
    const pos = a.pos;
    if (a.body.kind !== "Block") fail("a generator expression requires a block", pos);
    const id = (name: string): Expr => ({ kind: "Identifier", name, pos });
    let name = binding ?? "rustTsGenerator" + pos;
    if (!binding) while (taken.has(name) || scope.has(name)) name += "_";
    taken.add(name);
    const fn: FnDecl = { kind: "FnDecl", generator: true, name, pos, exported: false,
      params: a.params, typeParams: meta.typeParams, returnType: a.returnType, body: a.body };
    const reads = freeReads({ kind: "Program", body: [fn] });
    const captures: Param[] = [];
    for (const key of reads) {
      if (!scope.has(key) || key === meta.name) continue;
      const type = scope.get(key);
      if (!type) fail(`annotate captured variable \`${key}\` with its type`, pos);
      captures.push({ name: key, type, pos });
    }
    const args = () => captures.map(p => id(p.name));
    if (meta.name && reads.has(meta.name)) forEachExpr(fn.body, e => {
      if (e.kind === "CallExpr" && e.callee.kind === "Identifier" && e.callee.name === meta.name) {
        e.callee = id(name);
        e.args.unshift(...args());
      }
    });
    fn.params = [...captures, ...fn.params];
    visit(fn.body, new Map(fn.params.map(p => [p.name, p.type])));
    if (!binding) {
      helpers.push(fn);
      captureCounts.set(fn, captures.length);
    }
    return { fn, callee: id(name), captured: args() };
  }

  function visit(node: unknown, scope: Scope): void {
    if (!node || typeof node !== "object") return;
    const n = node as Stmt | Expr;
    if (n.kind === "Block") {
      const local = new Map(scope);
      for (const s of n.body) {
        visit(s, local);
        if (s.kind === "LetDecl") local.set(s.name, s.type ?? (s.init && literalType(s.init)));
      }
      return;
    }
    if (n.kind === "ArrowExpr" && n.generatorExpression) {
      const { callee, captured } = lift(n, scope);
      n.body = { kind: "CallExpr", callee, pos: n.pos,
        args: [...captured, ...n.params.map((p): Expr => ({ kind: "Identifier", name: p.name, pos: p.pos }))] };
      delete n.generatorExpression;
      return;
    }
    if (n.kind === "CallExpr" && n.callee.kind === "ArrowExpr" && n.callee.generatorExpression) {
      const { callee, captured } = lift(n.callee, scope);
      n.callee = callee;
      n.args.unshift(...captured);
    }
    if ("params" in n && Array.isArray(n.params)) {
      scope = new Map(scope);
      for (const p of n.params) scope.set(p.name, p.type);
    }
    for (const child of Object.values(node)) visit(child, scope);
  }

  for (const [i, s] of program.body.entries()) {
    if (s.kind === "LetDecl" && !s.mutable && !s.pattern && !s.type && s.init?.kind === "ArrowExpr" && s.init.generatorExpression) {
      const { fn } = lift(s.init, new Map(), s.name);
      program.body[i] = { ...fn, exported: !!s.exported, comments: s.comments, after: s.after };
    } else visit(s, new Map());
  }
  program.body.push(...helpers);
}
