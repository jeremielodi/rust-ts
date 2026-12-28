import { Visitor, type Program, type Span, type Expression, type BindingPattern, type BindingRestElement, type FormalParameterRest, type Function, type ArrowFunctionExpression } from "oxc-parser";

import type { Expr, LetDecl, Literal, Program as LoweredProgram } from "./ast.js";
import { CompileError } from "./diagnostics.js";
import { integer } from "./patternInteger.js";

// Build this index only for files that actually reference a constant in a pattern.
// Record nonconstant bindings too: a parameter or let can hide an outer const.
function patternConstants(program: Program, declarations: Map<number, LetDecl>, imported: ResolvePattern) {
  const scopes: Span[] = [program];
  const bindings = new Map<string, { scope: Span; init?: Expression }[]>();
  const enter = (scope: Span) => { scopes.push(scope); };
  const leave = () => { scopes.pop(); };
  function bind(p: BindingPattern | BindingRestElement | FormalParameterRest, init?: Expression): void {
    switch (p.type) {
      case "Identifier": {
        const entries = bindings.get(p.name) ?? [];
        entries.push({ scope: scopes.at(-1)!, init });
        bindings.set(p.name, entries);
        break;
      }
      case "AssignmentPattern": bind(p.left); break;
      case "RestElement": bind(p.argument); break;
      case "ArrayPattern": for (const item of p.elements) if (item) bind(item); break;
      case "ObjectPattern":
        for (const item of p.properties) bind(item.type === "RestElement" ? item.argument : item.value as BindingPattern);
    }
  }
  function fn(node: Function | ArrowFunctionExpression) {
    enter(node);
    for (const p of node.params) if (p.type !== "TSParameterProperty") bind(p);
  }
  new Visitor({
    FunctionDeclaration: fn, "FunctionDeclaration:exit": leave,
    FunctionExpression: fn, "FunctionExpression:exit": leave,
    ArrowFunctionExpression: fn, "ArrowFunctionExpression:exit": leave,
    BlockStatement: enter, "BlockStatement:exit": leave,
    SwitchStatement: enter, "SwitchStatement:exit": leave,
    ForStatement: enter, "ForStatement:exit": leave,
    ForOfStatement: enter, "ForOfStatement:exit": leave,
    CatchClause(n) { enter(n); if (n.param) bind(n.param); }, "CatchClause:exit": leave,
    VariableDeclaration(n) {
      for (const d of n.declarations) bind(d.id, n.kind === "const" && d.init ? d.init : undefined);
    },
  }).visit(program);

  const lookup = (name: string, pos: number): Expression | undefined | null => {
    let nearest: Span | undefined;
    let value: Expression | undefined;
    for (const { scope, init } of bindings.get(name) ?? []) {
      if (scope.start <= pos && pos < scope.end && (!nearest || scope.end - scope.start < nearest.end - nearest.start)) {
        nearest = scope;
        value = init && init.end <= pos ? init : undefined;
      }
    }
    return nearest ? value : null;
  };
  // Each dependency precedes its use, so the graph is acyclic. Memoize shared
  // subexpressions such as constant chains built by doubling a previous value.
  const values = new Map<LetDecl, Literal>();
  function resolve(name: string, pos: number): Literal {
    const init = lookup(name, pos);
    if (init === null) return imported(name, pos);
    const decl = init && declarations.get(init.start);
    if (!decl?.init) throw new CompileError("a match pattern requires literal values or a preceding const", pos);
    let result = values.get(decl);
    if (!result) {
      result = evaluatePattern(decl.init, resolve);
      decl.patternConstant = true;
      values.set(decl, result);
    }
    return { ...result, pos };
  }

  return resolve;
}

export function evaluatePattern(e: Expr, resolve: ResolvePattern): Literal {
  if (e.kind === "Literal") return e;
  if (e.kind === "Identifier") return resolve(e.name, e.pos);
  const pos = e.pos;
  const number = (n: bigint): Literal => {
    if (n < -(1n << 127n) || n >= (1n << 128n))
      throw new CompileError("pattern constant exceeds 128 bits", pos);
    return { kind: "Literal", litKind: "number", raw: String(n), value: Number(n), pos };
  };
  if (e.kind === "UnaryExpr") {
    const arg = evaluatePattern(e.operand, resolve);
    if (e.op === "-" && arg.litKind === "number" && e.operand.kind === "Literal")
      return { ...arg, value: -Number(arg.value), raw: "-" + arg.raw, pos };
    if (e.op === "-") return number(-integer(arg));
    if (e.op === "!" && arg.litKind === "boolean")
      return { kind: "Literal", litKind: "boolean", value: !arg.value, raw: String(!arg.value), pos };
  }
  if (e.kind === "BinaryExpr" && ["+", "-", "*", "/", "%"].includes(e.op)) {
    const left = evaluatePattern(e.left, resolve), right = evaluatePattern(e.right, resolve);
    if (e.op === "+" && typeof left.value === "string" && typeof right.value === "string") {
      // Repeated doubling can otherwise expand a tiny source file exponentially.
      if (left.value.length + right.value.length > 1_048_576)
        throw new CompileError("computed pattern string exceeds 1,048,576 UTF-16 units", pos);
      const value = left.value + right.value;
      return { kind: "Literal", litKind: "string", value, raw: JSON.stringify(value), pos };
    }
    const a = integer(left), b = integer(right);
    if ((e.op === "/" || e.op === "%") && b === 0n) throw new CompileError("division by zero in pattern constant", pos);
    if (e.op === "/" && a % b !== 0n) throw new CompileError("pattern constant division must be exact", pos);
    switch (e.op) {
      case "+": return number(a + b);
      case "-": return number(a - b);
      case "*": return number(a * b);
      case "/": return number(a / b);
      case "%": return number(a % b);
    }
  }
  throw new CompileError("a pattern constant requires literal values or constant arithmetic", pos);
}

export type ResolvePattern = (name: string, pos: number) => Literal;

// Only the module compiler can link imported pattern values. A standalone
// parse (including verification) must never treat an unresolved name as a value.
const pending = new WeakMap<LoweredProgram, (lookup: ResolvePattern) => void>();

export function linkPatterns(program: LoweredProgram, lookup: ResolvePattern): void {
  pending.get(program)?.(lookup);
  pending.delete(program);
}

export function patternLinker(tree: Program, declarations: Map<number, LetDecl>, defer: boolean) {
  let lookup: ResolvePattern | undefined;
  const unresolved = Symbol("imported pattern");
  const resolve = patternConstants(tree, declarations, (name, pos) => {
    if (lookup) return lookup(name, pos);
    if (defer && tree.body.some(s => s.type === "ImportDeclaration" && s.specifiers.some(b => b.local.name === name)))
      throw unresolved;
    throw new CompileError("a match pattern requires literal values or a preceding const", pos);
  });
  const uses: { name: string; literal: Literal }[] = [];
  return {
    read(name: string, pos: number): Literal {
      try { return resolve(name, pos); }
      catch (error) {
        if (error !== unresolved) throw error;
        // No pattern checking happens before the imports have been linked.
        const literal: Literal = { kind: "Literal", litKind: "number", raw: name, value: NaN, pos };
        uses.push({ name, literal });
        return literal;
      }
    },
    finish(program: LoweredProgram) {
      if (uses.length) pending.set(program, imported => {
        lookup = imported;
        for (const { name, literal } of uses) Object.assign(literal, resolve(name, literal.pos));
      });
    },
  };
}
