// Destructuring lowered before the code generator: default values, nested patterns, destructured
// parameters and the destructuring of req.params and req.query.
//
//   const { page = 1, size } = options;   →  const page = options.page ?? 1;  const { size } = options;
//   const { row: { id }, count } = pair;  →  const { row, count } = pair;  const { id } = row;
//   function f({ id, name }: Row) { … }   →  function f(row: Row) { const { id, name } = row; … }
//   const { q, page = "1" } = req.query as ListQuery;
//                                         →  const q = req.query.q as string | undefined;  const page = … ?? "1";
//
// The `??` of a default is marked (`patternDefault`): on a field that is never missing, the
// code generator drops the default, as JavaScript never uses it (patternDefaults.ts).
import type { ArrowExpr, Binding, BindingPattern, Block, Expr, ForOfStmt, InterfaceDecl, LetDecl, Param, Program, Stmt, TypeNode } from "./ast.js";
import { CompileError } from "./diagnostics.js";
import { restDeclaration } from "./restProperties.js";

type Pattern = BindingPattern;

/** The fields of the interfaces that only type `req.query`: their struct is never built. */
const queryFields = new WeakSet<object>();

export function isQueryInterface(fields: object): boolean {
  return queryFields.has(fields);
}

function fail(message: string, pos: number, hint?: string): never {
  throw new CompileError(message, pos, hint);
}

/** `string | undefined`, the type of a value of the query string. */
const OPTIONAL_STRING: TypeNode = { kind: "TypeRef", name: "Option", args: [{ kind: "TypeRef", name: "string", args: [], pos: 0 }], pos: 0 };

const bindings = (p: Pattern): Binding[] => p.kind === "ArrayPattern" ? p.elems.flatMap(b => b ? [b] : []) : p.props;

function needsLowering(p: Pattern): boolean {
  return !!p.rest || bindings(p).some(b => b.default || b.pattern);
}

/** A variable or a chain of fields: reading it again reads the same value. */
function isPlace(e: Expr): boolean {
  return e.kind === "Identifier" || e.kind === "ThisExpr" || (e.kind === "MemberExpr" && isPlace(e.object));
}

/** A new node for each read: the ownership pass records its facts per node. */
function copy<T>(e: T): T {
  return JSON.parse(JSON.stringify(e)) as T;
}

/** Nodes whose `name` is a variable or a function (not a field nor a type). */
const NAMED = new Set(["Identifier", "LetDecl", "FnDecl", "ForOfStmt"]);

/** The variables and functions of the program, so that the new names hide none of them. */
function namesOf(node: unknown, names: Set<string>, binding = false): void {
  if (Array.isArray(node)) {
    for (const item of node) namesOf(item, names, binding);
  } else if (node && typeof node === "object") {
    const kind = (node as { kind?: string }).kind;
    const name = (node as { name?: unknown }).name;
    if (typeof name === "string" && (binding || (kind && NAMED.has(kind)))) names.add(name);
    for (const [key, value] of Object.entries(node)) {
      // Parameters and the bindings of patterns have no kind.
      namesOf(value, names, key === "params" || key === "props" || key === "elems" || key === "param" || key === "rest");
    }
  }
}

export function lowerDestructuring(program: Program): Program {
  // The names of each function or callback being lowered, innermost last: a new name must not
  // hide a name that its function reads or declares. It is reserved in the outer ones too.
  const scopes: Set<string>[] = [];
  const interfaces = new Map<string, InterfaceDecl>();
  for (const s of program.body) if (s.kind === "InterfaceDecl") interfaces.set(s.name, s);
  const fresh = (base: string): string => {
    const names = scopes.at(-1)!;
    let name = base;
    for (let i = 2; names.has(name); i++) name = base + i;
    for (const scope of scopes) scope.add(name);
    return name;
  };

  /** `Row` → `row`, `{ ... }` → `item`, `[k, v]` → `pair`. */
  function paramName(p: Param): string {
    const type = p.type?.kind === "TypeRef" && p.type.name !== "Option" && !p.type.args?.length ? p.type.name : undefined;
    if (type) return fresh(type[0]!.toLowerCase() + type.slice(1));
    return fresh(p.pattern!.kind === "ArrayPattern" ? (p.pattern!.elems.length <= 2 ? "pair" : "items") : "item");
  }

  function lowerParams(params: Param[], body: Block | Expr, pos: number): Block | Expr {
    const decls: LetDecl[] = [];
    for (const p of params) {
      if (!p.pattern) continue;
      p.name = paramName(p);
      decls.push({ kind: "LetDecl", name: "", pattern: p.pattern, type: undefined, mutable: false,
        init: { kind: "Identifier", name: p.name, pos: p.pos }, pos: p.pos } as LetDecl);
      delete p.pattern;
    }
    if (!decls.length) return body;
    if (body.kind === "Block") {
      body.body.unshift(...decls);
      return body;
    }
    // An arrow with an expression body: the expression becomes its return value.
    return { kind: "Block", body: [...decls, { kind: "ReturnStmt", value: body, pos: body.pos }], pos } as Block;
  }

  function lowerForOf(s: ForOfStmt): void {
    if (!s.pattern || !needsLowering(s.pattern)) return;
    s.name = fresh(s.pattern.kind === "ArrayPattern" ? "pair" : "item");
    const decl = { kind: "LetDecl", name: "", pattern: s.pattern, type: undefined, mutable: s.mutable,
      init: { kind: "Identifier", name: s.name, pos: s.pos }, pos: s.pos } as LetDecl;
    delete s.pattern;
    s.body = s.body.kind === "Block" ? (s.body.body.unshift(decl), s.body) : { kind: "Block", body: [decl, s.body], pos: s.body.pos } as Block;
  }

  /** `req.query` / `req.params`, with the cast or the annotation that types it. */
  function requestHolder(s: LetDecl): { holder: Expr; kind: "query" | "params"; type?: TypeNode } | undefined {
    let init = s.init;
    let type = s.type;
    if (init?.kind === "CastExpr") {
      type = init.target;
      init = init.value;
    }
    if (init?.kind !== "MemberExpr" || init.object.kind !== "Identifier" || (init.property !== "query" && init.property !== "params")) return undefined;
    return { holder: init, kind: init.property, type };
  }

  function lowerRequest(s: LetDecl, request: NonNullable<ReturnType<typeof requestHolder>>): Stmt[] {
    const pattern = s.pattern!;
    const what = `req.${request.kind}`;
    if (pattern.kind !== "ObjectPattern") fail(`${what} is an object: destructure it with { ... }`, pattern.pos);
    if (request.kind === "query") {
      const t = request.type;
      if (!t || t.kind !== "TypeRef")
        fail("cast req.query to an interface of optional strings", s.pos, "const { q, page = \"1\" } = req.query as ListQuery;");
      const decl = interfaces.get(t.name);
      if (decl) queryFields.add(decl.fields);
      for (const b of pattern.props) {
        const field = decl?.fields.find(f => f.name === b.key);
        if (decl && !field) fail(`\`${b.key}\` is not a field of \`${t.name}\``, b.pos);
        const text = field?.type?.kind === "TypeRef" && (field.type.name === "string" ||
          (field.type.name === "Option" && field.type.args?.[0]?.kind === "TypeRef" && field.type.args[0].name === "string"));
        if (field && (!text || !field.optional))
          fail(`the values of req.query are optional strings: declare ${b.key}?: string in ${t.name}`, field.pos);
      }
    }
    return pattern.props.map((b, i) => {
      if (b.pattern) fail(`the values of ${what} are strings: they cannot be destructured`, b.pos);
      const read: Expr = { kind: "MemberExpr", object: copy(request.holder), property: b.key, pos: b.pos };
      const value: Expr = request.kind === "query" ? { kind: "CastExpr", value: read, target: OPTIONAL_STRING, pos: b.pos } : read;
      const init: Expr = b.default ? { kind: "BinaryExpr", op: "??", left: value, right: b.default, pos: b.pos, patternDefault: true } : value;
      return { kind: "LetDecl", name: b.name, type: undefined, mutable: s.mutable, init, pos: b.pos,
        ...(i === 0 && s.comments && { comments: s.comments }), ...(i === pattern.props.length - 1 && s.after && { after: s.after }) } as LetDecl;
    });
  }

  /** One declaration with defaults or nested patterns → declarations of plain patterns and names. */
  function expand(s: LetDecl): Stmt[] {
    if (!s.pattern) return [s];
    const request = requestHolder(s);
    if (request) return lowerRequest(s, request);
    if (!needsLowering(s.pattern)) return [s];
    if (!s.init) fail("a destructuring declaration needs a value", s.pos);
    const out: Stmt[] = [];
    let source = s.init;
    let type = s.type;
    // The value of a call is read once: name it first.
    const objectRest = s.pattern.kind === "ObjectPattern" && s.pattern.rest;
    const body = objectRest && source.kind === "MemberExpr" && source.property === "body";
    const parse = objectRest && source.kind === "CallExpr" && source.callee.kind === "MemberExpr" &&
      source.callee.object.kind === "Identifier" && source.callee.object.name === "JSON" && source.callee.property === "parse";
    if (parse) type ??= { kind: "TypeRef", name: "json:value", args: [], pos: source.pos };
    if (!isPlace(source) || body) {
      const name = fresh(s.pattern.kind === "ArrayPattern" ? "items" : "record");
      out.push({ kind: "LetDecl", name, type, mutable: false, init: source, pos: s.pos, ...(body && { restBody: true }) } as LetDecl);
      source = { kind: "Identifier", name, pos: s.pos };
      type = undefined;
    }
    const pattern = s.pattern;
    const defaults: LetDecl[] = [];
    const nested: LetDecl[] = [];
    const read = (key: string | number, pos: number): Expr => typeof key === "number"
      ? { kind: "IndexExpr", object: copy(source), index: { kind: "Literal", litKind: "number", value: key, raw: String(key), pos }, pos }
      : { kind: "MemberExpr", object: copy(source), property: key, pos };
    const plain = (b: Binding, key: string | number): Binding | undefined => {
      if (b.default) {
        defaults.push({ kind: "LetDecl", name: b.name, type: undefined, mutable: s.mutable, pos: b.pos,
          init: { kind: "BinaryExpr", op: "??", left: read(key, b.pos), right: b.default, pos: b.pos, patternDefault: true } } as LetDecl);
        return undefined;
      }
      if (b.pattern) {
        const name = fresh(typeof key === "string" ? key : b.pattern.kind === "ArrayPattern" ? "pair" : "item");
        nested.push({ kind: "LetDecl", name: "", pattern: b.pattern, type: undefined, mutable: s.mutable, pos: b.pos,
          init: { kind: "Identifier", name, pos: b.pos } } as LetDecl);
        return { name, pos: b.pos };
      }
      return b;
    };
    const kept: Pattern = pattern.kind === "ArrayPattern"
      ? { kind: "ArrayPattern", pos: pattern.pos, elems: pattern.elems.map((b, i) => b && plain(b, i)) }
      : { kind: "ObjectPattern", pos: pattern.pos, props: pattern.props.flatMap(b => {
          const p = plain(b, b.key);
          return p ? [{ ...p, key: b.key }] : [];
        }) };
    const main = bindings(kept).length
      ? { kind: "LetDecl", name: "", pattern: kept, type, mutable: s.mutable, init: source, pos: s.pos } as LetDecl
      : undefined;
    // The defaults first, so that the pattern is the last use of the value (it can move its
    // fields), unless a default reads a name that the pattern binds.
    const boundNames = new Set(bindings(kept).map(b => b.name));
    const readsBound = defaults.some(d => {
      const used = new Set<string>();
      namesOf((d.init as Expr & { right: Expr }).right, used);
      return [...used].some(n => boundNames.has(n));
    });
    // [first, ...rest] → const rest = list.slice(1): an empty array when the list is shorter.
    if (pattern.kind === "ArrayPattern" && pattern.rest) {
      const { rest } = pattern;
      const start: Expr = { kind: "Literal", litKind: "number", value: pattern.elems.length, raw: String(pattern.elems.length), pos: rest.pos };
      defaults.push({ kind: "LetDecl", name: rest.name, type: undefined, mutable: s.mutable, pos: rest.pos,
        init: { kind: "CallExpr", callee: { kind: "MemberExpr", object: copy(source), property: "slice", pos: rest.pos }, args: [start], pos: rest.pos, restSlice: true } } as LetDecl);
    }
    // { id, ...rest }: the rest last, the last use of the value: it moves the fields that the
    // pattern does not take, and the pattern borrows the others (Rust accepts disjoint fields).
    // With let, the pattern owns its names, which may change: it comes last.
    const rest = pattern.kind === "ObjectPattern" && pattern.rest ? [restDeclaration(pattern, pattern.rest, copy(source), s.mutable)] : [];
    const ordered = [...(s.mutable ? rest : []), ...(readsBound ? [] : defaults), ...(main ? [main] : []), ...(readsBound ? defaults : []),
      ...(s.mutable ? [] : rest)];
    out.push(...ordered, ...nested.flatMap(expand));
    if (out[0]) {
      if (s.comments) out[0].comments = [...(s.comments ?? []), ...(out[0].comments ?? [])];
      if (s.after) out.at(-1)!.after = s.after;
    }
    return out;
  }

  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        const item = node[i] as { kind?: string } | undefined;
        visit(item);
        if (item?.kind === "LetDecl") {
          const lowered = expand(item as LetDecl);
          if (lowered.length !== 1 || lowered[0] !== item) {
            node.splice(i, 1, ...lowered);
            i += lowered.length - 1;
          }
        }
      }
      return;
    }
    if (!node || typeof node !== "object") return;
    const n = node as { kind?: string; params?: Param[]; body?: unknown; pos?: number };
    const fn = n.kind === "ArrowExpr" || n.kind === "FnDecl" || ("params" in n && Array.isArray(n.params) && !!n.body && n.kind !== "ClassDecl");
    if (fn) {
      const names = new Set<string>();
      namesOf(node, names);
      scopes.push(names);
      if (n.params!.some(p => p.pattern)) {
        const lowered = lowerParams(n.params!, n.body as Block | Expr, n.pos ?? 0);
        (n as ArrowExpr).body = lowered;
      }
    }
    if (n.kind === "ForOfStmt") lowerForOf(n as ForOfStmt);
    if (n.kind === "LoopStmt") {
      const init = (n as { init?: Stmt }).init;
      if (init?.kind === "LetDecl" && init.pattern && needsLowering(init.pattern))
        fail("default values and nested patterns are not supported in a for loop", init.pos, "destructure in the body");
    }
    for (const value of Object.values(node)) visit(value);
    if (fn) scopes.pop();
  };
  // The code outside the functions: the names of the whole program.
  const top = new Set<string>();
  namesOf(program, top);
  scopes.push(top);
  visit(program);
  return program;
}
