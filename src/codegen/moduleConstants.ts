// Module constants: the top-level `const` declarations that functions, methods and other
// constants read, as a Node.js backend declares its pool and its models.
//
//   const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
//   export default new BookModel();
//     → static POOL: LazyLock<sqlx::PgPool> = LazyLock::new(|| ...);
//       pub(crate) static BOOK_MODEL: LazyLock<BookModel> = LazyLock::new(|| BookModel::new());
//
// A function or a method that reads one starts with a reference to it (`let pool = &*POOL;`,
// a copy for a Copy value). Each static is created at startup, where Node.js evaluates its
// declaration: the module's initializer forces it among its other statements, after the
// modules it imports (`LazyLock::force(&POOL);`, or the reference that the rest of the
// entry file reads). In the entry file, only the constants that a function, a method or
// another constant reads become statics: the others stay variables of main. In an imported
// module, every top-level constant is one. Modified module state (`let count = 0` written by
// a function) is not supported yet. An exported constant can be imported by name or by
// default (`import books from "./models/books"`); its class becomes visible to the importer.

import type { Block, ClassDecl, Comment, Expr, FnDecl, ImportDecl, LetDecl, Program, Stmt } from "../ast.js";
import { applyComments } from "./comments.js";

type ImportBinding = ImportDecl["bindings"][number];
import { fail, forEachExpr, rustName, type Ctx, type TypeInfo } from "./context.js";
import { emitOwned, inferType, rustStringLiteral } from "./expr.js";
import { imported, type Out } from "./stmt.js";
import { isBoxed, isCopy, isKnown, isNumeric, isString, renderType, resolveType, type Ty } from "./types.js";
import { isLiteralArithmetic } from "./numbers.js";
import { regexConstant } from "./regex.js";
import { readAtCompileTime } from "./constantText.js";
import { callsConst, isConstInit } from "./constFunctions.js";
import { holdsStored } from "./storedFunctions.js";
import { constantPlace, namesConstant, type ConstantKey } from "./constantPlaces.js";

export interface ModuleConstant {
  /** Its name in the source of this module (the local name of an import). */
  name: string;
  /** The Rust path of its static: POOL, or crate::db::POOL for an import. */
  path: string;
  staticName: string;
  ty: Ty;
  /** Declared in this module. */
  decl?: LetDecl;
  /** A number or a boolean written in place: a Rust const, read without LazyLock. */
  literal?: boolean;
  /** A fixed array that rustc computes: a static without LazyLock (constFunctions.ts). */
  computed?: boolean;
  /** The comments of its declaration, on the static. */
  comments?: Comment[];
  /** The same constant in every module, for the analysis of the copies (staleCopies.ts). */
  place?: ConstantKey;
  /** The static of a variable that the route handlers share (express.ts emits it). */
  shared?: boolean;
}

const registries = new WeakMap<Ctx, Map<string, ModuleConstant>>();
/** The contexts of the imported modules (modules.ts marks them before their first pass). */
const libraries = new WeakSet<Ctx>();
/** The declarations that the top-level statements after them read: they get a reference. */
const readAfter = new WeakSet<LetDecl>();

export function markLibrary(ctx: Ctx): void {
  libraries.add(ctx);
}

export const isLibrary = (ctx: Ctx): boolean => libraries.has(ctx);

function registry(ctx: Ctx): Map<string, ModuleConstant> {
  let found = registries.get(ctx);
  if (!found) registries.set(ctx, found = new Map());
  return found;
}

/** The constants of the module and those it imports. */
export function moduleConstants(ctx: Ctx): ReadonlyMap<string, ModuleConstant> {
  return registry(ctx);
}

/** The constants declared in this module: its initializer forces them. */
export function declaresConstants(ctx: Ctx): boolean {
  return [...registry(ctx).values()].some(c => c.decl);
}

/** The names that the functions and methods of the program read from outside them, with the initializers of the class fields. */
export function freeReads(program: Program, skip = new Set<object>()): Set<string> {
  const read = new Set<string>();
  const add = (params: { name: string }[], stmts: Stmt[]) => {
    const own = declared(stmts);
    for (const p of params) own.add(p.name);
    for (const name of names(stmts)) if (!own.has(name)) read.add(name);
  };
  const expr = (e: Expr, pos: number): Stmt[] => [{ kind: "ExprStmt", expr: e, pos }];
  for (const s of program.body) {
    if (s.kind === "FnDecl" && !skip.has(s)) add(s.params, s.body.body);
    if (s.kind === "ClassDecl") {
      for (const m of s.methods) if (m.body) add(m.params, m.body.body);
      if (s.ctor?.body) add(s.ctor.params, s.ctor.body.body);
      for (const f of s.fields) if (f.init) add([], expr(f.init, f.pos));
    }
  }
  return read;
}

/** The names that a body declares: its variables, loop variables, caught errors and the parameters of its arrows. */
function declared(stmts: Stmt[]): Set<string> {
  const own = new Set<string>();
  const pattern = (p: unknown) => JSON.stringify(p, (key, value) => {
    if (key === "name" && typeof value === "string") own.add(value);
    return key === "pos" || key === "key" ? undefined : value;
  });
  const walk = (s: Stmt | undefined): void => {
    if (!s) return;
    switch (s.kind) {
      case "LetDecl": own.add(s.name); if (s.pattern) pattern(s.pattern); break;
      case "ForOfStmt": own.add(s.name); if (s.pattern) pattern(s.pattern); walk(s.body); break;
      case "Block": s.body.forEach(walk); break;
      case "IfStmt": walk(s.then); walk(s.else); break;
      case "LoopStmt": walk(s.init); walk(s.body); break;
      case "SwitchStmt": for (const c of s.cases) c.body.forEach(walk); break;
      case "TryStmt": if (s.param) own.add(s.param); walk(s.block); walk(s.handler); walk(s.finalizer); break;
      default: break;
    }
  };
  stmts.forEach(walk);
  forEachExpr(stmts, e => { if (e.kind === "ArrowExpr") for (const p of e.params) own.add(p.name); });
  return own;
}

function names(stmts: Stmt[]): Set<string> {
  const found = new Set<string>();
  forEachExpr(stmts, e => { if (e.kind === "Identifier") found.add(e.name); });
  return found;
}

/** `export default new BookModel()` → BOOK_MODEL; otherwise the name of the constant. */
function staticNameOf(decl: LetDecl, taken: Set<string>, literal = false): string {
  const init = decl.init;
  const base = decl.name !== "default" ? decl.name
    : init?.kind === "NewExpr" && !init.className.includes(".") ? init.className : "default";
  let name = rustName(base).replace(/^r#/, "").toUpperCase();
  // const MAX_SIZE = compute(): the static cannot share the name of the reference that reads it.
  // A local pattern constant can shadow a module const in TS. Rust would parse let K as a pattern.
  if ((!literal || decl.patternConstant) && name === rustName(decl.name)) name += "_STATIC";
  while (taken.has(name)) name += "_";
  taken.add(name);
  return name;
}

/**
 * Before the ownership pass: the module constants of the program. `library`: an imported
 * module, whose top-level constants are all statics.
 */
export function collectModuleConstants(program: Program, ctx: Ctx): void {
  const library = libraries.has(ctx);
  const shared = ctx.express?.shared ?? new Map();
  // An Express application written at the top level: express.ts moves it into main.
  const main = ctx.express ? program.body.find((s): s is FnDecl => s.kind === "FnDecl" && s.name === "main") : undefined;
  const isTop = (s: Stmt): s is LetDecl => s.kind === "LetDecl" && !s.pattern && s !== ctx.express?.decl && !shared.has(s.name);
  const tops = [...program.body.filter(isTop), ...main?.body.body.filter(isTop) ?? []];
  if (!tops.length && !shared.size) return;
  // The handlers, the layers and the connection handler read the variables they share through their parameters (express.ts).
  const handlers = new Set<object>([...ctx.express?.handlers.keys() ?? [], ...ctx.express?.layers?.keys() ?? [], ...ctx.express?.ws ? [ctx.express.ws.fn] : []]);
  const read = freeReads(program, handlers);
  // A variable shared by the handlers, read by another function: the static of the handlers.
  for (const v of shared.values()) {
    if (!read.has(v.name)) continue;
    if (v.decl.mutable)
      fail(`\`${v.name}\` is a module variable that functions read: modified module state is not supported yet`, v.decl.pos,
        `declare it with const: const ${v.name} = ...;`);
    registry(ctx).set(v.name, { name: v.name, path: v.staticName, staticName: v.staticName, ty: resolveType(v.type, ctx.types), shared: true });
  }
  // The constants that the initializers of the shared variables read.
  for (const v of shared.values()) if (v.decl.init) for (const name of names([{ kind: "ExprStmt", expr: v.decl.init, pos: v.decl.pos }])) read.add(name);
  // The constants read by the initializers of other constants, from the last one up.
  const chosen = new Set<LetDecl>();
  for (const decl of [...tops].reverse()) {
    // const TABLE = crcTable(): rustc computes it, also when only main reads it.
    if (!library && !decl.exported && !decl.staticField && !decl.patternConstant && !read.has(decl.name) && !(decl.init && !decl.mutable && !decl.using && callsConst(decl.init, ctx))) continue;
    chosen.add(decl);
    if (decl.init) for (const name of names([{ kind: "ExprStmt", expr: decl.init, pos: decl.pos }])) read.add(name);
  }
  const taken = new Set<string>();
  const constants = registry(ctx);
  for (const decl of tops) {
    if (!chosen.has(decl)) continue;
    if (decl.using) fail("a using binding cannot be shared as a module constant", decl.pos);
    if (decl.mutable)
      fail(`\`${decl.name}\` is a module variable${library ? "" : " that functions read"}: modified module state is not supported yet`, decl.pos,
        `declare it with const, or keep the state in an object: const ${decl.name} = ...;`);
    if (!decl.init) fail(`initialize \`${decl.name}\`: it is a module constant`, decl.pos);
    const t = decl.type ? resolveType(decl.type, ctx.types) : withConstants(ctx, () => inferType(decl.init!, ctx));
    const complete = (x: Ty): boolean => isKnown(x) && x.args.every(complete);
    if (!complete(t)) fail(`annotate the type of \`${decl.name}\`: it is a module constant`, decl.pos, `const ${decl.name}: Type = ...;`);
    const init = decl.init.kind === "UnaryExpr" && decl.init.op === "-" ? decl.init.operand : decl.init;
    const literal = init.kind === "Literal" && (isCopy(t) && (init.litKind === "number" || init.litKind === "boolean") ||
      init === decl.init && init.litKind === "string" && isString(t)) ||
      // const DAY_MS = 24 * 3600 * 1000: a Rust const too (numbers.ts).
      (isNumeric(t) && isLiteralArithmetic(decl.init)) || ((isCopy(t) || isString(t)) && !t.size && isConstInit(decl.init, t, ctx));
    const computed = !literal && isConstInit(decl.init, t, ctx);
    const staticName = staticNameOf(decl, taken, literal);
    if (holdsStored(t, ctx)) ctx.constantFunctions ??= { name: decl.name, pos: decl.pos };
    constants.set(decl.name, { name: decl.name, path: staticName, staticName, ty: t, decl, place: constantPlace(decl), ...(literal && { literal }), ...(computed && { computed }) });
    // The importers call the methods of its class.
    if (decl.exported) {
      const cls = program.body.find((s): s is ClassDecl => s.kind === "ClassDecl" && s.name === t.name);
      if (cls) cls.exported = true;
    }
  }
  // The main of a top-level application is emitted with the functions.
  if (main) noteTopLevel(main.body.body, ctx);
}

/** Runs `emit` with the constants declared as their references, for the types and the initializers. */
function withConstants<T>(ctx: Ctx, emit: () => T, only?: Set<string>, inPlace = false): T {
  ctx.pushScope();
  try {
    for (const c of registry(ctx).values()) {
      if (only && !only.has(c.name)) continue;
      // A Rust const reads the other one by its path: no reference comes before it.
      ctx.declare(c.name, { rustName: inPlace ? c.path : rustName(c.name), ty: c.ty, mutable: false, ...(!isCopy(c.ty) && { mode: "ref" as const }), ...(isBoxed(c.ty) && { boxRef: true }) });
    }
    return emit();
  } finally {
    ctx.popScope();
  }
}

/** `let pool = &*POOL;`: the reference to a constant, as a statement. */
function alias(c: ModuleConstant, ctx?: Ctx): string {
  if (c.shared && ctx?.express?.shared.get(c.name)?.readOnly === false)
    fail(`\`${c.name}\` is modified by the route handlers: modified module state is not supported yet in the other functions`, ctx.express.shared.get(c.name)!.decl.pos);
  // const MAX = 3: the body reads the Rust const MAX itself.
  if (c.literal && rustName(c.name) === c.path) return "";
  // The reference keeps the name of the source (NAMES), which is not snake case.
  const allow = /[A-Z]/.test(rustName(c.name)) ? "#[allow(non_snake_case)]\n" : "";
  if (c.literal) return `${allow}let ${rustName(c.name)} = ${c.path};`;
  if (c.computed) return `${allow}let ${rustName(c.name)} = &${c.path};`;
  return isCopy(c.ty) ? `${allow}let ${rustName(c.name)} = *${c.path};` : `${allow}let ${rustName(c.name)} = &*${c.path};`;
}

function declareAlias(c: ModuleConstant, ctx: Ctx): void {
  const alias = { rustName: rustName(c.name), ty: c.ty, mutable: false, ...(!isCopy(c.ty) && { mode: "ref" as const }), ...(isBoxed(c.ty) && { boxRef: true }) };
  if (c.place) namesConstant(alias, c.place);
  ctx.declare(c.name, alias);
}

/**
 * At the start of a body: the references to the constants that it reads, unless a
 * parameter or a declaration of the body takes the name. The constants declared in the
 * body itself (the top level of the entry file) get theirs at their declaration.
 */
export function emitConstantAliases(block: Block | Stmt[], out: Out, ctx: Ctx): void {
  const constants = registry(ctx);
  if (!constants.size) return;
  const stmts = Array.isArray(block) ? block : block.body;
  const own = declared(stmts);
  const read = names(stmts.filter(s => !isConstantDecl(s, ctx)));
  // main starts with the constants declared beside it, in their order, as Node.js creates them before calling it.
  if (ctx.currentFn === "main") {
    for (const c of constants.values()) {
      if (!c.decl || stmts.includes(c.decl) || own.has(c.name)) continue;
      if (read.has(c.name)) {
        if (alias(c, ctx)) out.line(alias(c, ctx));
        declareAlias(c, ctx);
      } else if (!c.literal && !c.computed) {
        out.line(`${imported("LazyLock", "std::sync::LazyLock", ctx)}::force(&${c.path});`);
      }
    }
  }
  for (const name of read) {
    const c = constants.get(name);
    if (!c || own.has(name) || ctx.lookup(name)) continue;
    if (alias(c, ctx)) out.line(alias(c, ctx));
    declareAlias(c, ctx);
  }
}

/** The constants as names of a function, for the analysis of its body: `service.find(1)` is a call of its class. */
export function declareConstants(ctx: Ctx, topLevel: boolean): void {
  for (const c of registry(ctx).values()) if (!(topLevel && c.decl) && !c.shared) declareAlias(c, ctx);
}

/** The top-level statements of the module, before they are emitted: which declarations the rest reads. */
export function noteTopLevel(list: Stmt[], ctx: Ctx): void {
  list.forEach((s, i) => {
    const c = s.kind === "LetDecl" ? registry(ctx).get(s.name) : undefined;
    if (s.kind !== "LetDecl" || c?.decl !== s || c.comments) return;
    // Other statics read their dependencies in their own initializers, outside main.
    if (names(list.slice(i + 1).filter(next => !isConstantDecl(next, ctx))).has(s.name)) readAfter.add(s);
    // Its comments go with its static.
    c.comments = [...s.comments ?? [], ...s.after ?? []];
    s.comments = s.after = undefined;
  });
}


/**
 * The declaration of a constant among the top-level statements: its reference when the
 * statements after it read it, otherwise `LazyLock::force(&POOL);`. False for another declaration.
 */
export function emitConstantDecl(s: LetDecl, out: Out, ctx: Ctx): boolean {
  const c = registry(ctx).get(s.name);
  if (!c || c.decl !== s) return false;
  if (readAfter.has(s)) {
    if (alias(c, ctx)) out.line(alias(c, ctx));
    declareAlias(c, ctx);
  } else if (!c.literal && !c.computed) {
    out.line(`${imported("LazyLock", "std::sync::LazyLock", ctx)}::force(&${c.path});`);
  }
  return true;
}

/** The statics of the constants declared in the module, in their order. */
export function emitConstantStatics(ctx: Ctx): string[] {
  const constants = [...registry(ctx).values()].filter(c => c.decl);
  if (!constants.length) return [];
  const lazy = () => imported("LazyLock", "std::sync::LazyLock", ctx);
  const lines: string[] = [];
  for (const c of constants) {
    const decl = c.decl!;
    applyComments(lines, c.comments);
    const reads = names([{ kind: "ExprStmt", expr: decl.init!, pos: decl.pos }]);
    const others = [...registry(ctx).values()].filter(o => o !== c && reads.has(o.name));
    // const SLUG = /[^a-z0-9]+/g: the static compiles the pattern itself (regex.ts).
    ctx.inConst = !!(c.literal || c.computed) && callsConst(decl.init!, ctx);
    const init = regexConstant(decl.init!, ctx) ?? withConstants(ctx, () => emitOwned(decl.init!, ctx, c.ty), new Set(others.map(o => o.name)), c.literal || c.computed);
    ctx.inConst = false;
    const vis = decl.exported ? "pub(crate) " : "";
    const type = renderType(c.ty, ctx.uses);
    if (decl.patternConstant || (decl.staticField && !decl.staticField.read && (c.literal || c.computed))) lines.push("#[allow(dead_code)]");
    if (c.literal && isString(c.ty) && decl.init!.kind === "Literal") {
      // new RegExp(`^(${UUID})$`) compiled once: only the compiler read UUID (constantText.ts).
      if (readAtCompileTime(decl)) lines.push("#[allow(dead_code)]");
      lines.push(`${vis}const ${c.staticName}: &str = ${rustStringLiteral(String(decl.init!.value))};`);
      continue;
    }
    if (c.literal) {
      lines.push(`${vis}const ${c.staticName}: ${isString(c.ty) ? "&str" : type} = ${init};`);
      continue;
    }
    if (c.computed) {
      lines.push(`${vis}static ${c.staticName}: ${type} = ${init};`);
      continue;
    }
    if (!others.length) {
      lines.push(`${vis}static ${c.staticName}: ${lazy()}<${type}> = ${lazy()}::new(|| ${init});`);
      continue;
    }
    lines.push(`${vis}static ${c.staticName}: ${lazy()}<${type}> = ${lazy()}::new(|| {`);
    for (const o of others) if (alias(o)) lines.push(...alias(o).split("\n").map(l => "    " + l));
    for (const l of init.split("\n")) lines.push("    " + l);
    lines.push("});");
  }
  return lines;
}

/** `import books from "./models/books"`: a constant exported by the module `dep`. */
export function bindConstant(ctx: Ctx, dep: { name: string; ctx: Ctx; program: Program }, b: ImportBinding, http: boolean): void {
  const c = registry(dep.ctx).get(b.name);
  if (!c?.decl?.exported) fail(`\`${b.local}\` is an exported value that rust-ts cannot share yet`, b.pos);
  if (b.typeOnly) fail("a value cannot be imported as a type", b.pos);
  if (ctx.unbound(b.local) === false) fail("duplicate import " + b.local, b.pos);
  registry(ctx).set(b.local, { ...c, name: b.local, path: `crate::${dep.name}::${c.staticName}`, decl: undefined, comments: undefined });
  // Its class, for the calls of its methods, and the types of their parameters and results.
  const seen = new Set<string>();
  const share = (t: Ty): void => {
    for (const a of t.args) share(a);
    if (seen.has(t.name)) return;
    seen.add(t.name);
    const info = dep.ctx.types.get(t.name);
    if (!info) return;
    const own = dep.program.body.find(s => (s.kind === "ClassDecl" || s.kind === "InterfaceDecl" || s.kind === "EnumDecl" || s.kind === "UnionDecl") && s.name === t.name);
    if (!own) return;
    if ("exported" in own) own.exported = true;
    if (http) shareForJson(info);
    if (ctx.types.get(t.name) === info) return;
    if (ctx.types.has(t.name)) fail(`\`${b.local}\` uses the type \`${t.name}\` of ${dep.name}, and this module declares another ${t.name}`, b.pos, "rename one of them");
    ctx.types.set(t.name, info);
    ctx.importedTypes.add(t.name);
    ctx.typeOnly.add(t.name);
    ctx.lazyUses.set(t.name, `use crate::${dep.name}::${t.name};`);
    for (const field of info.fields.values()) share(field.ty);
    for (const m of info.methods.values()) {
      share(m.ret);
      for (const p of m.params) share(p.ty);
    }
  };
  share(c.ty);
}


/** The data interfaces that a module shares with an Express application: they derive Serialize. */
const jsonShared = new WeakSet<TypeInfo>();

/** A data interface of a module, seen by an Express application: res.json can send it. */
export function shareForJson(info: TypeInfo | undefined): void {
  if (info && !info.isClass && !info.isTrait && info.fields.size && !info.tags?.size) jsonShared.add(info);
}

export function sharedForJson(info: TypeInfo | undefined): boolean {
  return !!info && jsonShared.has(info);
}

/** The initializer of a static of the handlers, with the references to the constants it reads. */
export function withConstantReads(init: Expr, ctx: Ctx, emit: () => string): string {
  const reads = names([{ kind: "ExprStmt", expr: init, pos: 0 }]);
  const used = [...registry(ctx).values()].filter(c => reads.has(c.name));
  if (!used.length) return emit();
  const code = withConstants(ctx, emit, new Set(used.map(c => c.name)));
  return ["{", ...used.filter(c => alias(c)).flatMap(c => alias(c).split("\n").map(l => "    " + l)), ...code.split("\n").map(l => "    " + l), "}"].join("\n");
}

/** A declaration of a module constant: allowed beside main. */
export function isConstantDecl(s: Stmt, ctx: Ctx): boolean {
  return s.kind === "LetDecl" && registry(ctx).get(s.name)?.decl === s;
}
