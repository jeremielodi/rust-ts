// get total(): int { ... }: a method without parameters. `order.total` becomes `order.total()`.
//
// Most reads are found by their name before the analyses: `total` is only a getter in the program.
// A name that is also a field somewhere (`name`, `size`) is resolved later, with the type of the object.
import type { AssignExpr, CallExpr, Expr, MemberExpr, MethodDecl, Program } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import type { Ty } from "./types.js";
import { callSetter, hasSetter, noteAssignment, refuseRead, settersOf } from "./setters.js";
import { setterMethod } from "../setterNames.js";

type Node = Record<string, unknown> & { kind?: string };

/** Properties of the values that no declaration of the program describes. */
const BUILTIN = new Set(["length", "size", "name", "message", "stack", "code", "status", "statusCode", "ok", "body", "params", "query", "headers",
  "url", "method", "path", "ip", "file", "files", "session", "rows", "rowCount", "value", "done", "env", "argv", "platform", "index", "input",
  "groups", "text", "type", "data", "id", "reason", "signal", "buffer", "byteLength", "PI", "E", "stdout", "stderr", "constructor", "x", "y", "z", "w"]);

function each(node: unknown, visit: (n: Node, parent?: Node, key?: string) => void, parent?: Node, key?: string): void {
  if (Array.isArray(node)) return node.forEach(n => each(n, visit, parent, key));
  if (!node || typeof node !== "object") return;
  visit(node as Node, parent, key);
  for (const [k, child] of Object.entries(node)) each(child, visit, node as Node, k);
}

const reads = new WeakSet<object>();

/** The read becomes a call, in its place in the tree. */
function callGetter(e: MemberExpr): CallExpr {
  const callee = { ...e }, node = e as unknown as Record<string, unknown>;
  for (const key of Object.keys(node)) delete node[key];
  reads.add(e);
  return Object.assign(node, { kind: "CallExpr", callee, args: [], pos: callee.pos }) as unknown as CallExpr;
}

const refuseWrite = (e: MemberExpr): never => fail(`\`${e.property}\` is a getter: it cannot be assigned`, e.pos, "write a method, or assign the field that it reads");
const refuseCall = (e: MemberExpr): never => fail(`\`${e.property}\` is a getter: it is read without parentheses`, e.pos, `const value = order.${e.property};`);

/** Before the declarations of the program are collected; `ctx.getters` holds those of the modules it imports. */
export function readGetters(program: Program, ctx: Ctx): void {
  const getters = new Set<string>(), setters = new Set<string>(), others = new Set(BUILTIN);
  for (const names of ctx.getters.values()) for (const name of names) getters.add(name);
  for (const names of ctx.setters.values()) for (const name of names) setters.add(name);
  for (const info of ctx.types.values()) {
    for (const [name, m] of info.methods) (m.getter ? getters : others).add(name);
    for (const name of info.fields.keys()) others.add(name);
    for (const name of info.enumInfo?.members.keys() ?? []) others.add(name);
  }
  each(program.body, n => {
    if (n.kind === "ClassDecl" || n.kind === "InterfaceDecl") {
      const own = new Set<string>();
      for (const m of n.methods as { name: string; getter?: boolean }[]) {
        (m.getter ? getters : others).add(m.name);
        if (m.getter) own.add(m.name);
      }
      const written = settersOf(String(n.name), n.methods as MethodDecl[]);
      for (const name of written) setters.add(name);
      if (written.size) ctx.setters.set(String(n.name), new Set([...written, ...(ctx.setters.get(String(n.name)) ?? [])]));
      if (own.size) ctx.getters.set(String(n.name), new Set([...own, ...(ctx.getters.get(String(n.name)) ?? [])]));
    }
    for (const list of [n.fields, n.members, n.parts, n.variants])
      if (Array.isArray(list)) for (const f of list) if (f && typeof f.name === "string") others.add(f.name);
  });
  if (!getters.size && !setters.size) return;
  // An optional chain holds its value twice (optionalChain.ts): one conversion.
  const found = new Set<MemberExpr>();
  const assigned = new Set<AssignExpr>();
  const scan = (root: unknown, own: Set<string>) => each(root, (n, parent, key) => {
    if (n.kind === "AssignExpr" && setters.size) noteAssignment(n, parent);
    if (n.kind !== "MemberExpr") return;
    const e = n as unknown as MemberExpr;
    if ((!getters.has(e.property) && !setters.has(e.property)) || (others.has(e.property) && !(e.object.kind === "ThisExpr" && own.has(e.property)))) return;
    if (parent?.kind === "AssignExpr" && key === "target") {
      if (!setters.has(e.property)) refuseWrite(e);
      assigned.add(parent as unknown as AssignExpr);
      return;
    }
    if (!getters.has(e.property)) refuseRead(e);
    if (parent?.kind === "CallExpr" && key === "callee") refuseCall(e);
    found.add(e);
  });
  for (const s of program.body)
    scan(s, new Set(s.kind === "ClassDecl" || s.kind === "InterfaceDecl" ? s.methods.filter(m => m.getter || m.setter).map(m => m.setter ?? m.name) : []));
  for (const e of assigned) {
    const read = callSetter(e, getters.has((e.target as MemberExpr).property));
    if (read) callGetter(read);
  }
  // The objects of a chain come after it: a.first.second.
  for (const e of found) callGetter(e);
}

/** `p.name`, where the type of `p` has a getter of this name: true when the read has become a call. */
export function resolveGetter(e: Expr, ctx: Ctx, infer: (e: Expr, ctx: Ctx) => Ty): boolean {
  if (e.kind !== "MemberExpr") return false;
  if (hasSetter(e.property, ctx) && isSetter(e, ctx, infer) && !isGetter(e, ctx, infer)) refuseRead(e);
  if (!hasGetter(e.property, ctx)) return false;
  if (!isGetter(e, ctx, infer)) return false;
  callGetter(e);
  return true;
}

function objectType(e: MemberExpr, ctx: Ctx, infer: (e: Expr, ctx: Ctx) => Ty): Ty {
  let t = infer(e.object, ctx);
  while ((t.name === "Option" || t.name === "std::rc::Rc") && t.args[0]) t = t.args[0];
  return t;
}

function isSetter(e: MemberExpr, ctx: Ctx, infer: (e: Expr, ctx: Ctx) => Ty): boolean {
  const t = objectType(e, ctx, infer), info = ctx.types.get(t.name);
  return info ? info.methods.get(setterMethod(e.property))?.setter === e.property : !!ctx.setters.get(t.name.split("::").at(-1)!)?.has(e.property);
}

/** `p.name = value`, where the type of `p` has a setter of this name: true when it has become a call. */
export function resolveSetter(e: AssignExpr, ctx: Ctx, infer: (e: Expr, ctx: Ctx) => Ty): boolean {
  if (e.target.kind !== "MemberExpr" || !hasSetter(e.target.property, ctx) || !isSetter(e.target, ctx, infer)) return false;
  callSetter(e, isGetter(e.target, ctx, infer));
  return true;
}

function isGetter(e: MemberExpr, ctx: Ctx, infer: (e: Expr, ctx: Ctx) => Ty): boolean {
  const t = objectType(e, ctx, infer);
  const info = ctx.types.get(t.name);
  return info ? !!info.methods.get(e.property)?.getter : !!ctx.getters.get(t.name.split("::").at(-1)!)?.has(e.property);
}

/** `p.name = value` and `p.name()`, where `name` is a getter of the type of `p`. */
export function checkGetterUse(e: Expr, ctx: Ctx, infer: (e: Expr, ctx: Ctx) => Ty): void {
  const place = e.kind === "AssignExpr" ? e.target : e.kind === "CallExpr" && !reads.has(e) ? e.callee : undefined;
  if (place?.kind !== "MemberExpr" || !hasGetter(place.property, ctx) || !isGetter(place, ctx, infer)) return;
  if (e.kind === "AssignExpr") refuseWrite(place);
  else refuseCall(place);
}

/** The getters of the classes of the runtime: their names say nothing about the other objects of the program (urls.ts). */
const RUNTIME = new Set(["href", "origin", "protocol", "username", "password", "host", "hostname", "port", "pathname", "search", "hash", "size"]);

const hasGetter = (name: string, ctx: Ctx): boolean => {
  if (RUNTIME.has(name) && ctx.types.has("crate::RustTsUrl")) return true;
  for (const names of ctx.getters.values()) if (names.has(name)) return true;
  return false;
};
