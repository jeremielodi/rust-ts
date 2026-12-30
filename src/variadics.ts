// Functions with any number of arguments of any types (P8-6), what `macro_rules!` is used for in Rust:
//
//   function show<A extends Display[]>(...args: A): string {
//     let out = "";
//     for (const a of args) out += `[${a}]`;
//     return out;
//   }
//   show(1, "a", true);
//
// Each number of arguments gets its own function, `show_3<A1, A2, A3>(args1: A1, args2: A2, args3: A3)`,
// where the loop over the arguments is written out. Nothing is allocated or boxed.
import type { Expr, FnDecl, Program, Stmt, TypeParam } from "./ast.js";
import { CompileError } from "./diagnostics.js";

type Node = Record<string, unknown> & { kind?: string; pos?: number };
const MAX = 64;

const fail = (message: string, pos: number, hint?: string): never => { throw new CompileError(message, pos, hint); };

function walk(node: unknown, visit: (n: Node, replace: (next: unknown) => void, inList: boolean) => boolean | void): void {
  if (!node || typeof node !== "object") return;
  for (const [key, child] of Object.entries(node)) {
    if (!child || typeof child !== "object") continue;
    if (!Array.isArray(child) && visit(child as Node, next => { (node as Record<string, unknown>)[key] = next; }, false) === false) continue;
    if (Array.isArray(child)) {
      // From the end: a visit may replace an item by several ones.
      for (let i = child.length - 1; i >= 0; i--) {
        const item = child[i] as Node;
        if (item && typeof item === "object" && !Array.isArray(item) && visit(item, next => { child.splice(i, 1, ...(Array.isArray(next) ? next : [next])); }, true) === false) continue;
        walk(child[i], visit);
      }
    } else walk((node as Record<string, unknown>)[key], visit);
  }
}

const isName = (e: unknown, name: string): boolean => !!e && (e as Node).kind === "Identifier" && (e as Node).name === name;

export function expandVariadics(program: Program): void {
  const templates = new Map<string, { fn: FnDecl; type: TypeParam }>();
  const names = new Set<string>();
  walk(program, n => { if (typeof n.name === "string") names.add(n.name); });
  for (const s of program.body) {
    if (!("typeParams" in s)) continue;
    const type = s.typeParams?.find(p => p.variadic);
    if (!type) continue;
    if (s.kind !== "FnDecl") return fail("a list of types belongs to a function", type.pos, "function show<A extends Display[]>(...args: A): string");
    if (s.exported) return fail(`\`${s.name}\` takes any arguments: it cannot be exported yet`, s.pos, "call it from a function of this file");
    if (s.async || s.generator || s.constant || s.blanket || s.name === "main") return fail(`\`${s.name}\` cannot take any number of types`, s.pos, "a plain function");
    const rest = s.params.at(-1);
    const uses: Node[] = [];
    walk(s, n => { if (n.kind === "TypeRef" && n.name === type.name) uses.push(n); });
    if (!rest?.rest || rest.type?.kind !== "TypeRef" || rest.type.name !== type.name || uses.length !== 1)
      return fail(`the types ${type.name} are those of the rest parameter only`, type.pos, `...args: ${type.name}`);
    templates.set(s.name, { fn: s, type });
  }
  if (!templates.size) return;
  for (const name of templates.keys()) walk(program, n => {
    if ((n.kind === "LetDecl" || (n.kind === undefined && "type" in n && "pos" in n)) && n.name === name) fail(`\`${name}\` is already a function with any number of arguments`, n.pos ?? 0, "choose another name");
  });
  const made = new Map<string, string>();
  const added = new Map<string, FnDecl[]>();
  const fresh = (base: string): string => {
    let name = base;
    while (names.has(name)) name += "_";
    names.add(name);
    return name;
  };
  const calls = (root: unknown): void => walk(root, n => {
    if (n.kind === "CallExpr" && (n.callee as Node).kind === "Identifier") {
      const template = templates.get((n.callee as Node).name as string);
      if (!template) return;
      const args = n.args as Expr[], fixed = template.fn.params.length - 1;
      if (n.typeArgs) fail("the types of these arguments are inferred", n.pos ?? 0, "remove the type arguments");
      const spread = args.find(a => a.kind === "SpreadExpr");
      if (spread) fail("the number of arguments must be known here", spread.pos, "list the arguments");
      if (args.length < fixed) return;
      const count = args.length - fixed;
      if (count > MAX) fail(`more than ${MAX} arguments`, n.pos ?? 0, "use an array");
      const key = `${template.fn.name} ${count}`;
      let name = made.get(key);
      if (!name) {
        name = fresh(`${template.fn.name}_${count}`);
        made.set(key, name);
        const fn = specialize(template.fn, template.type, name, count, names);
        added.set(template.fn.name, [...added.get(template.fn.name) ?? [], fn]);
        calls(fn);
      }
      n.callee = { ...(n.callee as Node), name };
    } else if (n.kind === "Identifier" && templates.has(n.name as string))
      fail(`\`${n.name as string}\` takes any number of arguments: it is not a value`, n.pos ?? 0, "call it, or write an arrow function");
  });
  const others = program.body.filter(s => s.kind !== "FnDecl" || !templates.has(s.name));
  calls({ body: others });
  program.body = program.body.flatMap((s): Stmt[] => s.kind === "FnDecl" && templates.has(s.name) ? added.get(s.name) ?? [] : [s]);
}

function specialize(template: FnDecl, type: TypeParam, name: string, count: number, taken: ReadonlySet<string>): FnDecl {
  const fresh = (base: string): string => taken.has(base) ? fresh(base + "_") : base;
  const fn = structuredClone(template);
  const rest = fn.params.pop()!;
  const types = Array.from({ length: count }, (_, i) => fresh(`${type.name}${i + 1}`));
  const params = Array.from({ length: count }, (_, i) => fresh(`${rest.name}${i + 1}`));
  fn.name = name;
  fn.typeParams = fn.typeParams!.flatMap(p => p.name !== type.name ? [p] : types.map((t): TypeParam => ({ ...p, name: t, variadic: undefined, printed: true })));
  if (!fn.typeParams.length) fn.typeParams = undefined;
  fn.params.push(...params.map((p, i) => ({ name: p, type: { kind: "TypeRef" as const, name: types[i]!, args: [], pos: rest.pos }, pos: rest.pos })));
  const number = (value: number, pos: number): Expr => ({ kind: "Literal", litKind: "number", value, raw: String(value), pos });
  decide(fn.body, rest.name, count);
  walk(fn.body, (n, replace, inList) => {
    if (n.kind === "ForOfStmt" && isName(n.iterable, rest.name)) {
      if (n.mutable || n.pattern || n.await || !n.name) fail("the loop over the arguments has a plain constant", n.pos ?? 0, `for (const value of ${rest.name})`);
      const item = n.name as string, body = n.body as Stmt;
      leaves(body);
      const turns = params.map((p): Stmt => {
        const turn = { body: structuredClone(body) };
        walk(turn, x => {
          if ((x.kind === "LetDecl" || x.kind === "ForOfStmt") && x.name === item) fail(`\`${item}\` is declared twice in this loop`, x.pos ?? 0, "choose another name");
          if (isName(x, item)) x.name = p;
        });
        return turn.body.kind === "Block" ? turn.body : { kind: "Block", body: [turn.body], pos: turn.body.pos };
      });
      const block = { kind: "Block", body: turns, pos: n.pos, ...(n.comments ? { comments: n.comments } : {}), ...(n.after ? { after: n.after } : {}) };
      walk(block, visitArgument);
      if (inList && turns[0]) turns[0].comments = n.comments as FnDecl["comments"];
      replace(inList ? turns : block);
      return false;
    }
    return visitArgument(n, replace);
  });
  return fn;

  function visitArgument(n: Node, replace: (next: unknown) => void): boolean | void {
    if (n.kind === "MemberExpr" && isName(n.object, rest.name) && n.property === "length") {
      replace(number(count, n.pos ?? 0));
      return false;
    }
    if (n.kind === "IndexExpr" && isName(n.object, rest.name)) {
      const index = n.index as Expr;
      if (index.kind !== "Literal" || typeof index.value !== "number") return fail("the position of the argument must be a literal here", n.pos ?? 0, `${rest.name}[0], or for (const value of ${rest.name})`);
      const param = params[index.value];
      if (param === undefined) return fail(`\`${template.name}\` reads the argument ${index.value + 1}, and a call gives ${count}`, n.pos ?? 0);
      replace({ kind: "Identifier", name: param, pos: n.pos });
      return false;
    }
    if (n.kind === "SpreadExpr" && isName(n.value, rest.name)) {
      replace(params.map(p => ({ kind: "Identifier", name: p, pos: n.pos })));
      return false;
    }
    if (isName(n, rest.name)) fail(`\`${rest.name}\` holds values of several types: it is not an array in Rust`, n.pos ?? 0, `read it with for...of, ${rest.name}.length or ${rest.name}[0], or pass it on: f(...${rest.name})`);
  }
}

const COMPARE: Record<string, (a: number, b: number) => boolean> = {
  "===": (a, b) => a === b, "==": (a, b) => a === b, "!==": (a, b) => a !== b, "!=": (a, b) => a !== b,
  "<": (a, b) => a < b, "<=": (a, b) => a <= b, ">": (a, b) => a > b, ">=": (a, b) => a >= b,
};

/** `if (args.length === 0) return "";`: the number is known, so only the branch that runs is kept. */
function decide(body: Stmt, name: string, count: number): void {
  const answer = (test: unknown): boolean | undefined => {
    const t = test as Node;
    if (t?.kind !== "BinaryExpr") return undefined;
    const left = t.left as Node, right = t.right as Expr;
    if (left.kind !== "MemberExpr" || !isName(left.object, name) || left.property !== "length" || right.kind !== "Literal") return undefined;
    return COMPARE[t.op as string]?.(count, Number(right.value));
  };
  walk({ body }, (n, replace) => {
    if (n.kind === "ConditionalExpr" && answer(n.test) !== undefined) {
      const taken = answer(n.test) ? n.then : n.else;
      decide({ kind: "ExprStmt", expr: taken as Expr, pos: n.pos ?? 0 }, name, count);
      replace(taken);
      return false;
    }
    if (n.kind !== "Block") return;
    const list: Stmt[] = [];
    for (const s of n.body as Stmt[]) {
      const known = s.kind === "IfStmt" ? answer(s.test) : undefined;
      const taken = s.kind === "IfStmt" && known !== undefined ? known ? s.then : s.else : s;
      if (!taken) continue;
      if (taken !== s && taken.kind === "Block" && !taken.body.some(x => x.kind === "LetDecl")) list.push(...taken.body);
      else list.push(taken);
      // What follows a return never runs.
      const last = taken.kind === "Block" ? taken.body.at(-1) : taken;
      if (last?.kind === "ReturnStmt" || last?.kind === "ThrowStmt") break;
    }
    n.body = list;
  });
}

/** The loop is written out: nothing can leave it halfway. */
function leaves(body: Stmt): void {
  walk({ body }, n => {
    if (n.kind === "LoopStmt" || n.kind === "ForOfStmt") return false;
    if (n.kind === "LoopControl") fail(`\`${n.op as string}\` is not supported in a loop over the arguments`, n.pos ?? 0, "use an if");
  });
}
