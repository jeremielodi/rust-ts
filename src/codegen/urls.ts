// new URL(text, base) and new URLSearchParams(...), with the methods of JavaScript:
//   new URL(text)                     →  crate::rust_ts_url(&text, None)   (the url crate follows the WHATWG standard)
//   url.hostname                      →  url.hostname()
//   url.pathname = "/users"           →  url.set_pathname("/users")
//   url.searchParams.set("page", "2") →  url.search_params.set("page", "2")
//   new URLSearchParams({ q: text })  →  crate::RustTsSearchParams::from_pairs(vec![(String::from("q"), text)])
//   for (const [name, value] of params)  reads the pairs in place
// Both are described as classes of the runtime: the rules of `let`, of the copies that would not show a
// change (staleCopies.ts) and of the calls are those of the classes of the program.
// An invalid text gives "TypeError: Invalid URL": a try catches it, elsewhere the program stops with it.
import type { ArrowExpr, AssignExpr, BinaryExpr, CallExpr, Expr, ExprStmt, ImportDecl, NewExpr, Program } from "../ast.js";
import { fail, type Ctx, type FnSig, type MethodInfo, type ParamInfo, type TypeInfo } from "./context.js";
import { catches, propagate } from "./errors.js";
import { ATOM, emitArgs, emitOwned, inferType, wrap } from "./expr.js";
import { provideIterable } from "./iterables.js";
import { forEachNode } from "./lending.js";
import { isRecord } from "./records.js";
import { describeChanges } from "./staleCopies.js";
import { BOOL, I32, SEARCH_PARAMS, STRING, UNIT, URL_TYPE, isString, ty, type Ty } from "./types.js";

const CLASSES: Record<string, Ty> = { URL: URL_TYPE, URLSearchParams: SEARCH_PARAMS };
const WRITABLE = ["href", "protocol", "username", "password", "host", "hostname", "port", "pathname", "search", "hash"];
/** The text a search parameter gives, `null` in JavaScript when it is missing. */
const FOUND: Ty = { ...ty("Option", STRING), nullable: true };
const PAIRS = ty("Vec", ty("Tuple", STRING, STRING));
/** The pairs of a URLSearchParams, a field that the program cannot name. */
const PAIRS_FIELD = "pairs";

const text = (name: string): ParamInfo => ({ name, ty: STRING, mode: "ref" });
const optionalText = (name: string): ParamInfo => ({ name, ty: ty("Option", STRING), input: STRING, mode: "owned" });
const method = (receiver: "ref" | "mut", params: ParamInfo[], ret: Ty): MethodInfo => ({ receiver, params, ret });
/** `url.hostname = value` is a call of this method. */
const setter = (name: string): string => name + "=";

const info = (name: string, members: Pick<TypeInfo, "fields" | "methods">, more: Partial<TypeInfo> = {}): TypeInfo => ({
  name, isClass: true, isTrait: false, traits: new Set(), privateMembers: new Set(), ctor: undefined,
  standard: { display: true, equality: false, order: false, factory: false, hashCode: false }, ...members, ...more,
});

/** The program, or a module it imports, uses a URL: both classes are declared. */
export function declareUrls(program: Program, ctx: Ctx): void {
  const mark = "$url";
  if (!ctx.getters.has(mark)) {
    let named = false;
    forEachNode(program.body, n => {
      const node = n as { kind?: string; name?: unknown; className?: unknown };
      if (Object.hasOwn(CLASSES, String(node.kind === "NewExpr" ? node.className : node.kind === "Identifier" || node.kind === "TypeRef" ? node.name : ""))) named = true;
      return named ? false : undefined;
    });
    if (!named) return;
    // The modules of a program share this map, and a module comes after those it imports.
    ctx.getters.set(mark, new Set());
  }
  const changing = [`${SEARCH_PARAMS.name}.*`];
  const params = new Map(Object.entries({
    get: method("ref", [text("name")], FOUND),
    getAll: method("ref", [text("name")], ty("Vec", STRING)),
    has: method("ref", [text("name"), optionalText("value")], BOOL),
    append: method("mut", [text("name"), text("value")], UNIT),
    set: method("mut", [text("name"), text("value")], UNIT),
    delete: method("mut", [text("name"), optionalText("value")], UNIT),
    sort: method("mut", [], UNIT),
    keys: method("ref", [], ty("Vec", STRING)),
    values: method("ref", [], ty("Vec", STRING)),
    entries: method("ref", [], PAIRS),
    toString: method("ref", [], STRING),
    size: { ...method("ref", [], I32), getter: true },
  }));
  for (const m of params.values()) if (m.receiver === "mut") describeChanges(m, changing);
  const url = new Map<string, MethodInfo>([["toString", method("ref", [], STRING)], ["toJSON", method("ref", [], STRING)]]);
  for (const name of [...WRITABLE, "origin"]) url.set(name, { ...method("ref", [], STRING), getter: true });
  for (const name of WRITABLE) {
    const write = method("mut", [text("value")], UNIT);
    url.set(setter(name), write);
    describeChanges(write, [`${URL_TYPE.name}.*`, ...name === "href" || name === "search" ? changing : []]);
  }
  const list = info(SEARCH_PARAMS.name, { methods: params, fields: new Map([[PAIRS_FIELD, { ty: PAIRS, optional: false }]]) }, { privateMembers: new Set([PAIRS_FIELD]) });
  ctx.types.set(SEARCH_PARAMS.name, list);
  provideIterable(list, PAIRS_FIELD);
  ctx.types.set(URL_TYPE.name, info(URL_TYPE.name, { methods: url, fields: new Map([["searchParams", { ty: SEARCH_PARAMS, optional: false }]]) }, { serialized: true }));
}

/** The type of `new URL(...)` and `new URLSearchParams(...)`, unless the program declares its own. */
export function urlNewType(e: NewExpr, ctx: Ctx): Ty | undefined {
  return Object.hasOwn(CLASSES, e.className) && ctx.unbound(e.className) && !ctx.types.has(e.className) ? CLASSES[e.className] : undefined;
}

const member = (object: Expr, property: string): Expr => ({ kind: "MemberExpr", object, property, pos: object.pos });
const list = (items: Expr[], pos: number): Expr => ({ kind: "ArrayExpr", items: items.map(value => ({ value })), pos } as Expr);

/** Before its ownership is known: a URL given as a text is its href, and an object or a Map its list of pairs. */
export function lowerUrlNew(e: Expr, ctx: Ctx): void {
  if (e.kind === "CallExpr" ? !urlStatic(e, ctx) : e.kind !== "NewExpr" || !urlNewType(e, ctx)) return;
  const call = e as NewExpr | CallExpr;
  if (e.kind !== "NewExpr" || e.className === "URL") {
    call.args.forEach((a, i) => { if (inferType(a, ctx).name === URL_TYPE.name) call.args[i] = member(a, "href"); });
    return;
  }
  const [init] = call.args;
  if (!init) return;
  if (init.kind === "ObjectExpr") {
    for (const f of init.fields) if (/^(0|[1-9]\d*)$/.test(f.name))
      fail("JavaScript puts the keys that are numbers first", f.pos, 'give the pairs in a list: [["1", "a"], ["q", "b"]]');
    const pairs = init.fields.map(f => ({ ...(f.comments && { comments: f.comments }), ...(f.after && { after: f.after }),
      value: list([{ kind: "Literal", litKind: "string", value: f.name, raw: JSON.stringify(f.name), pos: f.pos }, f.value], f.pos) }));
    call.args[0] = { kind: "ArrayExpr", items: pairs, ...(init.endComments && { endComments: init.endComments }), pos: init.pos } as Expr;
    return;
  }
  const t = inferType(init, ctx), pos = init.pos;
  const from = (name: string, property: string): Expr =>
    ({ kind: "CallExpr", callee: member({ kind: "Identifier", name, pos }, property), args: [init], pos });
  if (isRecord(t)) call.args[0] = from("Object", "entries");
  else if (t.name === "HashMap") call.args[0] = from("Array", "from");
}

/** What the constructor takes: the texts are read, a list of pairs is kept. */
export function urlConstructor(e: NewExpr, ctx: Ctx): FnSig | undefined {
  const t = urlNewType(e, ctx);
  if (!t) return undefined;
  if (e.typeArgs) fail(`${e.className} takes no type arguments`, e.pos);
  if (t === URL_TYPE) return { params: [text("url"), optionalText("base")], ret: t };
  const init = e.args[0], given = init && inferType(init, ctx);
  const param: ParamInfo = !given || isString(given) ? text("init") : given.name === SEARCH_PARAMS.name ? { name: "init", ty: SEARCH_PARAMS, mode: "ref" } : { name: "init", ty: PAIRS, mode: "owned" };
  return { params: init ? [param] : [], ret: t };
}

/** `URL.canParse(text, base)` */
function urlStatic(e: CallExpr, ctx: Ctx): string | undefined {
  const c = e.callee;
  return c.kind === "MemberExpr" && c.object.kind === "Identifier" && c.object.name === "URL" && ctx.unbound("URL") && !ctx.types.has("URL") ? c.property : undefined;
}

export function urlStaticSig(e: CallExpr, ctx: Ctx): FnSig | undefined {
  const name = urlStatic(e, ctx);
  if (!name) return undefined;
  if (name !== "canParse") fail(`URL.${name} is not supported`, e.pos, "URL.canParse(text), or new URL(text) in a try");
  return { params: [text("url"), optionalText("base")], ret: BOOL };
}

/** `new URL(...)` can throw a TypeError. */
export const urlFails = (e: Expr, ctx: Ctx): boolean => e.kind === "NewExpr" && urlNewType(e, ctx) === URL_TYPE;

export function emitUrlNew(e: NewExpr, ctx: Ctx): string | undefined {
  const sig = urlConstructor(e, ctx);
  if (!sig) return undefined;
  if (sig.ret === URL_TYPE) {
    const args = `(${emitArgs(e.args, sig, "new URL", e.pos, ctx)})`;
    return catches(e, ctx) ? propagate("crate::rust_ts_try_url" + args, e, ctx) : "crate::rust_ts_url" + args;
  }
  const made = "crate::RustTsSearchParams::", [init] = e.args;
  if (!init) return made + "new()";
  if (e.args.length > 1) fail("new URLSearchParams takes one value", e.pos);
  const t = inferType(init, ctx);
  if (t.name === SEARCH_PARAMS.name) return `${wrap(init, ctx, ATOM)}.clone()`;
  if (isString(t)) return `${made}parse(${emitArgs(e.args, sig, "new URLSearchParams", e.pos, ctx)})`;
  if (init.kind !== "ArrayExpr" && !(t.name === "Vec" && t.args[0]?.name === "Tuple"))
    fail("new URLSearchParams takes a text, an object, a list of pairs or a Map", init.pos, 'new URLSearchParams([["page", "1"]]), or [string, string][] as the type of the list');
  return `${made}from_pairs(${emitOwned(init, ctx, PAIRS)})`;
}

export function emitUrlCall(e: CallExpr, ctx: Ctx): string | undefined {
  const sig = urlStaticSig(e, ctx);
  if (sig) return `crate::rust_ts_can_parse_url(${emitArgs(e.args, sig, "URL.canParse", e.pos, ctx)})`;
  const c = e.callee;
  if (c.kind !== "MemberExpr" || !c.property.endsWith("=") || inferType(c.object, ctx).name !== URL_TYPE.name) return undefined;
  const name = c.property.slice(0, -1), set = ctx.types.get(URL_TYPE.name)!.methods.get(c.property)!;
  let root = c.object;
  while (root.kind === "MemberExpr") root = root.object;
  const v = root.kind === "Identifier" ? ctx.lookup(root.name) : undefined;
  if (v && !v.mutable && v.mode !== "mut") fail(`this changes \`${(root as { name: string }).name}\`, which is a constant`, c.pos, `declare it with \`let ${(root as { name: string }).name}\` instead of \`const\``);
  return `${wrap(c.object, ctx, ATOM)}.set_${name}(${emitArgs(e.args, set, `url.${name}`, e.pos, ctx)})`;
}

/** `url.pathname = value` becomes a call, in its place in the tree. */
export function lowerUrlWrite(e: AssignExpr, ctx: Ctx): boolean {
  const target = e.target;
  if (target.kind !== "MemberExpr" || !ctx.types.has(URL_TYPE.name)) return false;
  const t = inferType(target.object, ctx);
  if (t.name !== URL_TYPE.name) return false;
  if (!WRITABLE.includes(target.property)) fail(`\`${target.property}\` of a URL is read-only`, e.pos,
    target.property === "searchParams" ? "change its parameters, or url.search" : "change protocol or host");
  if (e.op !== "=" && e.op !== "+=") fail(`${e.op} does not apply to a text`, e.pos);
  const value: Expr = e.op === "=" ? e.value : { kind: "BinaryExpr", op: "+", left: structuredClone(target), right: e.value, pos: e.pos } as BinaryExpr;
  const node = e as unknown as Record<string, unknown>, pos = e.pos;
  for (const key of Object.keys(node)) delete node[key];
  Object.assign(node, { kind: "CallExpr", callee: { ...target, property: setter(target.property) }, args: [value], pos });
  return true;
}

/** `params.forEach((value, name) => { ... });` is a loop over the pairs. */
export function lowerParamsLoop(s: ExprStmt, ctx: Ctx): boolean {
  const e = s.expr;
  if (e.kind !== "CallExpr" || e.callee.kind !== "MemberExpr" || e.callee.property !== "forEach" || !ctx.types.has(SEARCH_PARAMS.name) ||
      inferType(e.callee.object, ctx).name !== SEARCH_PARAMS.name) return false;
  const hint = "for (const [name, value] of params) { ... }";
  const f = e.args[0] as ArrowExpr | undefined;
  if (e.args.length !== 1 || f?.kind !== "ArrowExpr" || f.async || f.params.length > 2) return fail("forEach of a URLSearchParams takes an arrow function (value, name)", e.pos, hint);
  if (f.body.kind === "Block") forEachNode(f.body, n => {
    if ((n as { kind?: string }).kind === "ReturnStmt") fail("return in forEach of a URLSearchParams is not supported", (n as unknown as { pos: number }).pos, hint);
    return (n as { kind?: string }).kind === "ArrowExpr" ? false : undefined;
  });
  const [value, name] = f.params, node = s as unknown as Record<string, unknown>, iterable = e.callee.object;
  const body = f.body.kind === "Block" ? f.body : { kind: "Block", body: [{ kind: "ExprStmt", expr: f.body, pos: f.pos }], pos: f.pos };
  delete node.expr;
  const read = new Set<unknown>();
  forEachNode(f.body, n => { if (n.kind === "Identifier") read.add((n as unknown as { name: string }).name); });
  const binding = (p: typeof name) => p && read.has(p.name) ? { name: p.name, pos: p.pos } : undefined;
  Object.assign(node, { kind: "ForOfStmt", name: "", mutable: false, iterable, body,
    pattern: { kind: "ArrayPattern", elems: [binding(name), binding(value)], pos: f.pos } });
  return true;
}

/** `console.log(url)` prints the object in Node.js, not its text. */
export function refuseUrlPrint(t: Ty, pos: number): void {
  const inner = t.name === "Option" ? t.args[0]! : t;
  if (inner.name === URL_TYPE.name) fail("Node.js prints all the parts of a URL", pos, "print its text: console.log(url.href)");
  if (inner.name === SEARCH_PARAMS.name) fail("Node.js prints a URLSearchParams as an object", pos, "print its text: console.log(params.toString())");
}

/** `params.get("q") === undefined` is false in JavaScript, where a missing parameter is null. */
export function refuseNullTest(e: BinaryExpr, ctx: Ctx): void {
  if (e.op !== "===" && e.op !== "!==") return;
  const none = (x: Expr): boolean => x.kind === "Identifier" && ["None", "undefined"].includes(x.name) && !ctx.lookup(x.name);
  const value = none(e.right) ? e.left : none(e.left) ? e.right : undefined;
  if (value && inferType(value, ctx).nullable)
    fail("URLSearchParams gives null for a missing parameter, not undefined", e.pos, `write ${e.op.slice(0, 2)} undefined, which accepts both, or test the name: params.has("q")`);
}

/** `import { URL } from "node:url"`: the class that every program already has. */
export function checkUrlImport(imp: ImportDecl): void {
  for (const b of imp.bindings) {
    if (!Object.hasOwn(CLASSES, b.name)) fail(`${b.name} of node:url is not supported`, b.pos, "supported: URL and URLSearchParams");
    if (b.local !== b.name) fail(`import ${b.name} under its own name`, b.pos);
  }
}
