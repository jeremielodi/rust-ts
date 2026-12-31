// `new Promise((resolve, reject) => { ... })`, awaited or returned, while parsing (the Rust:
// src/codegen/promiseHandles.ts). Its function runs at once: it becomes ordinary statements before
// the wait, so that its variables, its callbacks and its errors follow the ordinary rules.
//
//   const text = await new Promise<string>((resolve, reject) => { load(resolve, reject); });
//     const promise = PROMISE<string>();
//     const resolve = RESOLVE(promise);
//     const reject = REJECT(promise);
//     load(value => resolve(value), error => reject(error));
//     const text = await promise.settled();
//
// A function that returns a new Promise is async: `function wait(ms: int): Promise<void> { return new Promise(...); }`.
import type * as O from "oxc-parser";
import { CompileError } from "./diagnostics.js";
import { sleepDelay } from "./promises.js";

/** The calls of the statements above: no program can name them. */
export const PROMISE = "rust_ts:promise", RESOLVE = "rust_ts:resolve", REJECT = "rust_ts:reject";

type Node = { type: string; start: number; end: number; [key: string]: unknown };
type Fn = Node & { async: boolean; returnType?: Node | null; body: Node };

const isNode = (v: unknown): v is Node => !!v && typeof v === "object" && typeof (v as Node).type === "string";
const children = (n: Node): Node[] => Object.entries(n).flatMap(([key, v]) => key === "parent" ? [] : Array.isArray(v) ? v.filter(isNode) : isNode(v) ? [v] : []);
const isFunction = (n: Node): n is Fn => n.type === "ArrowFunctionExpression" || n.type === "FunctionExpression" || n.type === "FunctionDeclaration";
const fail = (n: Node, message: string, hint?: string): never => { throw new CompileError(message, n.start, hint); };

const isPromise = (n: unknown): n is Node => isNode(n) && n.type === "NewExpression" && isNode(n.callee) && n.callee.type === "Identifier" && n.callee.name === "Promise";

/** `new Promise(r => setTimeout(r, ms))`: a wait, written by promises.ts. */
function isWait(n: Node): boolean {
  try { return !!sleepDelay(n as unknown as O.NewExpression); }
  catch (error) { if (error instanceof CompileError) return false; throw error; }
}

// ---------- building nodes ----------

const id = (name: string, pos: number): Node => ({ type: "Identifier", name, start: pos, end: pos, decorators: [], optional: false, typeAnnotation: null });
const call = (callee: Node, args: Node[], pos: number, type?: Node): Node =>
  ({ type: "CallExpression", callee, arguments: args, optional: false, typeArguments: type ? { type: "TSTypeParameterInstantiation", params: [type], start: pos, end: pos } : null, start: pos, end: pos });
const constant = (name: string, init: Node, pos: number): Node => ({ type: "VariableDeclaration", kind: "const", declare: false, start: pos, end: pos,
  declarations: [{ type: "VariableDeclarator", id: id(name, pos), init, definite: false, start: pos, end: pos }] });
const statement = (expression: Node): Node => ({ type: "ExpressionStatement", expression, directive: null, start: expression.start, end: expression.end });
const arrow = (params: string[], body: Node, pos: number): Node => ({ type: "ArrowFunctionExpression", expression: true, async: false, generator: false, id: null,
  typeParameters: null, returnType: null, params: params.map(p => id(p, pos)), body, start: pos, end: pos });

// ---------- the function of the promise ----------

function hasReturn(n: Node): boolean {
  return n.type === "ReturnStatement" || (!isFunction(n) && children(n).some(hasReturn));
}

const list = (n: Node): Node[] => n.type === "BlockStatement" ? n.body as Node[] : [n];
const block = (body: Node[], from: Node): Node => ({ type: "BlockStatement", body, start: from.start, end: from.end });

/** Does this statement always return? */
function leaves(n: Node): boolean {
  if (n.type === "ReturnStatement" || n.type === "ThrowStatement") return true;
  if (n.type === "BlockStatement") return (n.body as Node[]).some(leaves);
  return n.type === "IfStatement" && isNode(n.alternate) && leaves(n.consequent as Node) && leaves(n.alternate);
}

/** `if (error) return reject(error); resolve(1);` → `if (error) { reject(error); } else { resolve(1); }` */
function withoutReturns(body: Node[]): Node[] {
  const out: Node[] = [];
  for (const [i, s] of body.entries()) {
    if (s.type === "ReturnStatement") {
      if (isNode(s.argument)) out.push({ ...statement(s.argument), start: s.start, end: s.end });
      return out;
    }
    if (!hasReturn(s)) { out.push(s); continue; }
    const rest = body.slice(i + 1);
    if (s.type === "BlockStatement" && (leaves(s) || !rest.length)) return [...out, block(withoutReturns(s.body as Node[]), s)];
    if (s.type !== "IfStatement") return fail(s, "a return inside this statement of new Promise is not supported yet", "call resolve or reject last in the statement, or use an if");
    const yes = s.consequent as Node, no = isNode(s.alternate) ? s.alternate : undefined;
    if (!rest.length) return [...out, { ...s, consequent: block(withoutReturns(list(yes)), yes), alternate: no ? block(withoutReturns(list(no)), no) : null }];
    if (leaves(yes)) return [...out, { ...s, consequent: block(withoutReturns(list(yes)), yes), alternate: block(withoutReturns([...(no ? list(no) : []), ...rest]), no ?? rest[0]!) }];
    if (no && leaves(no)) return [...out, { ...s, consequent: block(withoutReturns([...list(yes), ...rest]), yes), alternate: block(withoutReturns(list(no)), no) }];
    return fail(s, "a return in a part of this if is not supported yet", "end the block with return, or write an else");
  }
  return out;
}

/** The names that a node reads or declares; `outside`: not those of its new Promise calls. */
function names(n: Node, outside = false, out = new Set<string>()): Set<string> {
  if (n.type === "Identifier") out.add(n.name as string);
  if (!outside || !isPromise(n)) children(n).forEach(c => names(c, outside, out));
  return out;
}

const declares = (n: Node, name: string): boolean => isFunction(n) && (n.params as Node[]).some(p => names(p).has(name));

/** Renames `resolve`, and gives an arrow where it is a value: `on("end", resolve)`. */
function rename(n: Node, from: string, to: string, params: (callee: Node | undefined) => string[]): number {
  let count = 0;
  const value = (pos: number, callee?: Node): Node => {
    const args = params(callee);
    return arrow(args, call(id(to, pos), args.map(a => id(a, pos)), pos), pos);
  };
  const visit = (parent: Node): void => {
    for (const [key, v] of Object.entries(parent)) {
      if (key === "parent" || key === "typeAnnotation" || key === "returnType" || key === "typeArguments") continue;
      if ((key === "property" && parent.type === "MemberExpression" && !parent.computed) || (key === "key" && !parent.computed)) continue;
      const replaced = (x: unknown): unknown => {
        if (!isNode(x)) return x;
        if (x.type === "Identifier") {
          if (x.name !== from) return x;
          count++;
          if (key === "callee") return { ...x, name: to };
          return value(x.start, key === "arguments" ? parent.callee as Node : undefined);
        }
        if (!declares(x, from)) visit(x);
        return x;
      };
      (parent as Record<string, unknown>)[key] = Array.isArray(v) ? v.map(replaced) : replaced(v);
    }
    if (parent.type === "Property" && parent.shorthand) parent.shorthand = false;
  };
  visit(n);
  return count;
}

// ---------- the statements ----------

const VOID = (pos: number): Node => ({ type: "TSVoidKeyword", start: pos, end: pos });

/** `T` of `Promise<T>`. */
function promised(annotation: unknown): Node | undefined {
  const t = isNode(annotation) && annotation.type === "TSTypeAnnotation" ? annotation.typeAnnotation as Node : undefined;
  if (t?.type !== "TSTypeReference" || !isNode(t.typeName) || t.typeName.name !== "Promise" || !isNode(t.typeArguments)) return undefined;
  return (t.typeArguments.params as Node[])[0];
}

interface Found { node: Node; type?: Node; rest: (value: Node) => Node[] }

/** The new Promise that a statement waits for before anything else. */
function find(s: Node, fn: Fn | undefined): Found | undefined {
  const awaited = (x: unknown): Node | undefined => isNode(x) && x.type === "AwaitExpression" && isPromise(x.argument) ? x.argument : undefined;
  if (s.type === "ExpressionStatement") {
    const e = s.expression as Node, node = awaited(e);
    if (node) return { node, type: VOID(node.start), rest: value => [{ ...s, start: s.end, expression: value }] };
    const right = e.type === "AssignmentExpression" ? awaited(e.right) : undefined;
    return right && { node: right, rest: value => [{ ...s, start: s.end, expression: { ...e, right: value } }] };
  }
  if (s.type === "VariableDeclaration") {
    const [d] = s.declarations as Node[], node = awaited(d?.init);
    if (!node || (s.declarations as Node[]).length !== 1) return undefined;
    const written = isNode(d!.id) && isNode(d!.id.typeAnnotation) ? d!.id.typeAnnotation.typeAnnotation as Node : undefined;
    return { node, ...(written && { type: written }), rest: value => [{ ...s, start: s.end, declarations: [{ ...d!, init: value }] }] };
  }
  if (s.type !== "ReturnStatement") return undefined;
  const node = isPromise(s.argument) ? s.argument : awaited(s.argument);
  const type = promised(fn?.returnType);
  return node && { node, ...(type && { type }), rest: value => type?.type === "TSVoidKeyword"
    ? [{ ...statement(value), start: s.end, end: s.end }, { ...s, start: s.end, argument: null }] : [{ ...s, start: s.end, argument: value }] };
}

function expand(s: Node, found: Found, taken: Set<string>): Node[] {
  const { node } = found, pos = s.start;
  const [executor, extra] = node.arguments as Node[];
  if (!executor || extra || !isFunction(executor) || executor.async) return fail(node, "new Promise takes a function written in the call", "new Promise<string>((resolve, reject) => { ... })");
  const params = executor.params as Node[];
  if (params.length > 2 || params.some(p => p.type !== "Identifier")) return fail(executor, "the function of new Promise takes resolve and reject");
  const type = isNode(node.typeArguments) ? (node.typeArguments.params as Node[])[0]! : found.type
    ?? fail(node, "write the type of this promise", "new Promise<string>((resolve, reject) => { ... })");
  const fresh = (name: string): string => {
    let free = name;
    for (let i = 2; taken.has(free); i++) free = name + i;
    taken.add(free);
    return free;
  };
  const body = executor.body.type === "BlockStatement" ? withoutReturns(executor.body.body as Node[]) : [statement(executor.body)];
  names(executor.body).forEach(name => { if (!params.some(p => p.name === name)) taken.add(name); });
  const holder = block(body, executor.body), promise = fresh("promise");
  const lines: Node[] = [constant(promise, call(id(PROMISE, pos), [], pos, type), pos)];
  const nothing = type.type === "TSVoidKeyword";
  let rejects = false;
  for (const [i, make] of [RESOLVE, REJECT].entries()) {
    const from = params[i]?.name as string | undefined;
    if (!from) continue;
    const to = fresh(from);
    // setTimeout(resolve, ms) gives no value.
    const uses = rename(holder, from, to, callee => i === 0 ? (nothing || callee?.name === "setTimeout" ? [] : ["value"]) : ["error"]);
    if (!uses) continue;
    if (i === 1) rejects = true;
    lines.push(constant(to, call(id(make, pos), [id(promise, pos)], pos), pos));
  }
  const inner = holder.body as Node[];
  // Its own variables stay in a block.
  if (inner.some(x => /Declaration$/.test(x.type))) lines.push(holder); else lines.push(...inner);
  const wait: Node = { type: "AwaitExpression", start: s.end, end: s.end,
    argument: call({ type: "MemberExpression", object: id(promise, s.end), property: id(rejects ? "settled" : "value", s.end), computed: false, optional: false, start: s.end, end: s.end }, [], s.end) };
  return [...lines, ...found.rest(wait)];
}

/** Rewrites every `new Promise` that is awaited or returned. */
export function expandPromises(program: O.Program): void {
  const visit = (n: Node, fn: Fn | undefined, taken: Set<string>): void => {
    if (isFunction(n)) {
      fn = n;
      taken = names(n, true);
      if (n.body && isPromise(n.body)) {
        n.body = block([{ type: "ReturnStatement", argument: n.body, start: n.body.start, end: n.body.end }], n.body);
        n.expression = false;
      }
    }
    if (isPromise(n) && !isWait(n))
      fail(n, "a new Promise is awaited or returned in a statement of its own", "const value = await new Promise<string>((resolve, reject) => { ... });");
    for (const [key, v] of Object.entries(n)) {
      if (key === "parent") continue;
      if (Array.isArray(v) && (n.type === "BlockStatement" || n.type === "Program" || (n.type === "SwitchCase" && key === "consequent")))
        n[key] = v.flatMap((s: unknown) => isNode(s) ? rewritten(s, fn, taken) : [s]);
      else if ((key === "consequent" || key === "alternate" || (key === "body" && !isFunction(n))) && isNode(v) && /Statement$/.test(v.type) && v.type !== "BlockStatement") {
        const lines = rewritten(v, fn, taken);
        n[key] = lines.length === 1 ? lines[0] : block(lines, v);
      }
    }
    children(n).forEach(c => visit(c, fn, taken));
  };
  const rewritten = (s: Node, fn: Fn | undefined, taken: Set<string>): Node[] => {
    const found = find(s, fn);
    if (!found) return [s];
    if (s.type === "ReturnStatement" && fn && !fn.async) {
      if (!promised(fn.returnType) && fn.type !== "ArrowFunctionExpression") fail(s, "a function that returns a promise declares its type", "function wait(ms: int): Promise<void> { ... }");
      fn.async = true;
    }
    if (isWait(found.node)) {
      if (s.type !== "ReturnStatement") return [s];
      const wait: Node = { type: "AwaitExpression", argument: found.node, start: s.start, end: s.end };
      return [{ ...statement(wait), start: s.start, end: s.end }, ...(fn && list(fn.body).at(-1) === s ? [] : [{ ...s, start: s.end, argument: null }])];
    }
    const lines = expand(s, found, taken);
    if (s.type === "ReturnStatement" && fn && list(fn.body).at(-1) === s && lines.at(-1)?.type === "ReturnStatement" && lines.at(-1)!.argument === null) lines.pop();
    return lines;
  };
  const root = program as unknown as Node;
  visit(root, undefined, names(root, true));
}
