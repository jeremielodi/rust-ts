// static readonly MAX = 3 and static next = 1: the fields of the class itself.
//
// A static field that nothing changes is a module constant (moduleConstants.ts): a Rust const for a
// literal, a static created at startup for another value.
//   Config.MAX        →  CONFIG_MAX
//
// A number or a boolean that changes is an atomic, which every thread can use:
//   static next: int = 1     →  static COUNTER_NEXT: AtomicI32 = AtomicI32::new(1);
//   Counter.next             →  COUNTER_NEXT.load(Ordering::Relaxed)
//   Counter.next++           →  COUNTER_NEXT.fetch_add(1, Ordering::Relaxed)
//   Counter.next *= 2        →  COUNTER_NEXT.store(COUNTER_NEXT.load(Ordering::Relaxed) * 2, Ordering::Relaxed)
import type { AssignExpr, ClassDecl, Expr, FieldDecl, LetDecl, MemberExpr, Program, Stmt } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { forEachNode } from "./lending.js";
import { isLiteralArithmetic } from "./numbers.js";
import { applyComments } from "./comments.js";
import { renderType, resolveType, type Ty } from "./types.js";
import { emitExpr, emitOwned } from "./expr.js";
import { imported } from "./stmt.js";

interface StaticField {
  decl: FieldDecl;
  cls: string;
  exported: boolean;
  /** A module of the program reads it. */
  read: boolean;
  /** The module that declares it. */
  owner: Ctx;
  /** The name of its module constant, in this module. */
  constant?: string;
  /** The Rust static of a value that changes. */
  cell?: { name: string; ty: Ty };
}

/** The static fields of each class of the program, by module that declares it. */
export type Statics = Map<string, Map<string, StaticField>>;

/** Rust type of the value → its atomic. A float keeps its bits in an integer. */
const ATOMIC: Record<string, string> = { i8: "AtomicI8", i16: "AtomicI16", i32: "AtomicI32", i64: "AtomicI64", u8: "AtomicU8", u16: "AtomicU16", u32: "AtomicU32",
  u64: "AtomicU64", usize: "AtomicUsize", isize: "AtomicIsize", bool: "AtomicBool", f64: "AtomicU64", f32: "AtomicU32" };
const isFloat = (t: Ty): boolean => t.name === "f64" || t.name === "f32";

const upper = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toUpperCase();
const camel = (name: string): string => upper(name).toLowerCase().replace(/_+([a-z0-9])/g, (_, c: string) => c.toUpperCase());

/** Every name that the program writes: the new constants take none of them. */
function namesOf(program: Program): Set<string> {
  const found = new Set<string>();
  JSON.stringify(program, (key, value: unknown) => {
    if ((key === "name" || key === "local" || key === "param") && typeof value === "string") found.add(value);
    return value;
  });
  return found;
}

function free(name: string, taken: Set<string>): string {
  while (taken.has(name)) name += "_";
  taken.add(name);
  return name;
}

function typeOf(f: FieldDecl, ctx: Ctx): Ty | undefined {
  if (f.type) return f.type.kind === "TypeRef" && !f.type.args.length ? resolveType(f.type, ctx.types) : undefined;
  const v = f.init?.kind === "UnaryExpr" && f.init.op === "-" ? f.init.operand : f.init;
  if (v?.kind !== "Literal") return undefined;
  const name = v.litKind === "boolean" ? "bool" : v.litKind === "number" ? /[.eE]/.test(v.raw) && !/^0x/i.test(v.raw) ? "f64" : "i32" : "String";
  return { name, args: [] };
}

/** Before the declarations of the program are collected: the static fields leave their classes. */
export function liftStatics(program: Program, ctx: Ctx): void {
  const own = program.body.filter((s): s is ClassDecl => s.kind === "ClassDecl" && !!s.statics?.length);
  const inScope = new Map<string, Map<string, StaticField>>();
  for (const name of ctx.staticImports.keys()) inScope.set(name, ctx.statics.get(name)!);
  for (const s of own) {
    if (ctx.statics.has(s.name)) fail(`two classes named \`${s.name}\` have static fields`, s.pos, "rename one of them");
    const fields = new Map<string, StaticField>();
    for (const f of s.statics!) fields.set(f.name, { decl: f, cls: s.name, owner: ctx, exported: s.exported && !f.isPrivate, read: false });
    ctx.statics.set(s.name, fields);
    inScope.set(s.name, fields);
  }
  if (!inScope.size) return;

  // In a static method, `this` is the class.
  for (const s of own) for (const root of [...s.statics!.map(f => f.init), ...s.methods.filter(m => m.isStatic).map(m => m.body)])
    forEachNode(root, n => {
      const e = n as unknown as MemberExpr;
      if (e.kind === "MemberExpr" && e.object.kind === "ThisExpr" && (inScope.get(s.name)!.has(e.property) || s.methods.some(m => m.isStatic && m.name === e.property)))
        e.object = { kind: "Identifier", name: s.name, pos: e.object.pos };
    });

  const uses: { e: MemberExpr; field: StaticField }[] = [], changed = new Map<StaticField, Expr>();
  const fieldOf = (e: Expr): StaticField | undefined => e.kind === "MemberExpr" && e.object.kind === "Identifier" ? inScope.get(e.object.name)?.get(e.property) : undefined;
  const seen = new Set<object>();
  for (const s of program.body) forEachNode(s, n => {
    const e = n as unknown as Expr;
    const written = e.kind === "AssignExpr" ? fieldOf(e.target) : undefined;
    if (written) changed.set(written, e);
    const field = fieldOf(e);
    // An optional chain holds its value twice (optionalChain.ts).
    if (!field || seen.has(e)) return;
    seen.add(e);
    if (field.decl.isPrivate && !(s.kind === "ClassDecl" && s.name === field.cls)) fail(`access to a private member: ${field.cls}.${field.decl.name}`, (e as MemberExpr).pos);
    field.read = true;
    uses.push({ e: e as MemberExpr, field });
  });

  for (const [field, e] of changed) {
    const { decl, cls } = field, name = `${cls}.${decl.name}`;
    if (field.cell) continue;
    if (field.owner !== ctx) fail(`\`${name}\` only changes in another module: it is a constant in its own`, e.pos, `change it in a static method of ${cls}`);
    if (decl.readonly) fail(`\`${name}\` is readonly`, e.pos);
    const ty = typeOf(decl, ctx);
    if (!ty || !ATOMIC[ty.name]) fail(`the static field \`${name}\` cannot change yet: only a number or a boolean can`, e.pos, "declare it readonly, or keep the value in an object that you give to the functions");
    field.cell = { name: upper(cls) + "_" + upper(decl.name), ty };
  }

  const taken = namesOf(program);
  for (const s of own) {
    const lifted: LetDecl[] = [];
    for (const field of inScope.get(s.name)!.values()) {
      const f = field.decl;
      if (!f.init) fail(`initialize the static field \`${f.name}\``, f.pos, `static ${f.name}: int = 0;`);
      if (field.cell) {
        if (!isLiteralArithmetic(f.init) && !(f.init.kind === "Literal" && f.init.litKind === "boolean"))
          fail(`the static field \`${f.name}\` changes: it starts with a number or a boolean written in place`, f.pos, `static ${f.name}: int = 0;`);
        continue;
      }
      const simple = f.init.kind === "Literal" || isLiteralArithmetic(f.init);
      // Nothing reads it: Rust would warn.
      if (simple && !field.exported && !field.read) continue;
      field.constant = free(simple ? upper(s.name) + "_" + upper(f.name) : camel(s.name + "_" + f.name), taken);
      lifted.push({ kind: "LetDecl", name: field.constant, type: f.type, init: f.init, mutable: false, staticField: field, ...(field.exported && { exported: true }),
        comments: f.comments, after: f.after, pos: f.pos });
    }
    s.statics = undefined;
    program.body.splice(program.body.indexOf(s) + 1, 0, ...lifted as Stmt[]);
  }

  // The constants of the other modules are imported with their class (modules.ts).
  const locals = new Map<StaticField, string>();
  for (const { e, field } of uses) {
    if (field.cell) continue;
    let name = field.constant!;
    if (field.owner !== ctx) {
      name = locals.get(field) ?? free(name, taken);
      if (!locals.has(field)) ctx.staticImports.get(field.cls)!(field.constant!, name);
      locals.set(field, name);
    }
    const node = e as unknown as Record<string, unknown>, pos = e.pos;
    for (const key of Object.keys(node)) delete node[key];
    Object.assign(node, { kind: "Identifier", name, pos });
  }
}

/** `Counter.next`, a static field that changes. */
function cellOf(e: Expr, ctx: Ctx): { place: string; ty: Ty } | undefined {
  if (e.kind !== "MemberExpr" || e.object.kind !== "Identifier" || !ctx.statics.size || ctx.lookup(e.object.name) || !ctx.types.has(e.object.name)) return undefined;
  const field = ctx.statics.get(e.object.name)?.get(e.property);
  if (!field?.cell) return undefined;
  return { place: field.owner === ctx ? field.cell.name : `crate::${field.owner.moduleName}::${field.cell.name}`, ty: field.cell.ty };
}

export const staticCellType = (e: Expr, ctx: Ctx): Ty | undefined => cellOf(e, ctx)?.ty;

const relaxed = (ctx: Ctx): string => `${imported("Ordering", "std::sync::atomic::Ordering", ctx)}::Relaxed`;

/** The value of `Counter.next`. */
export function emitStaticRead(e: Expr, ctx: Ctx): string | undefined {
  const cell = cellOf(e, ctx);
  if (!cell) return undefined;
  const load = `${cell.place}.load(${relaxed(ctx)})`;
  return isFloat(cell.ty) ? `${cell.ty.name}::from_bits(${load})` : load;
}

/** `Counter.next = 3`, `Counter.next += 2`, and `Counter.next++` with its value. */
export function emitStaticWrite(e: AssignExpr, ctx: Ctx): string | undefined {
  const cell = cellOf(e.target, ctx);
  if (!cell) return undefined;
  const { place, ty } = cell, order = relaxed(ctx);
  const store = (value: string): string => `${place}.store(${isFloat(ty) ? `(${value}).to_bits()` : value}, ${order})`;
  if (e.op === "=") return store(emitOwned(e.value, ctx, ty));
  if (ty.name === "bool") fail(`\`${e.op}\` needs a number`, e.pos);
  if (!isFloat(ty) && (e.op === "+=" || e.op === "-=")) {
    const value = emitOwned(e.value, ctx, ty);
    const before = `${place}.fetch_${e.op === "+=" ? "add" : "sub"}(${value}, ${order})`;
    return e.gives === "after" ? `${before} ${e.op[0]} ${value}` : before;
  }
  const next = emitExpr({ kind: "BinaryExpr", op: e.op.slice(0, -1), left: e.target, right: e.value, pos: e.pos }, ctx, ty);
  if (!e.gives) return store(next);
  const name = ctx.freshName("value");
  return e.gives === "after" ? `{ let ${name} = ${next}; ${store(name)}; ${name} }` : `{ let ${name} = ${emitStaticRead(e.target, ctx)}; ${store(`${name} ${e.op[0]} 1.0`)}; ${name} }`;
}

/** The atomics of the classes that the module declares. */
export function emitStaticCells(ctx: Ctx): string[] {
  const lines: string[] = [];
  for (const fields of ctx.statics.values()) for (const f of fields.values()) {
    if (!f.cell || f.owner !== ctx) continue;
    const { name, ty } = f.cell, atomic = imported(ATOMIC[ty.name]!, `std::sync::atomic::${ATOMIC[ty.name]}`, ctx);
    const value = emitOwned(f.decl.init!, ctx, ty);
    applyComments(lines, f.decl.comments);
    lines.push(`${f.exported ? "pub(crate) " : ""}static ${name}: ${atomic} = ${atomic}::new(${isFloat(ty) ? `${value.startsWith("-") ? `(${value})` : value}_${renderType(ty)}`.replace(/^(\(.*)\)_(f\d\d)$/, "$1_$2)") + ".to_bits()" : value});`);
    applyComments(lines, f.decl.after);
  }
  return lines;
}
