// P8-5c2: type constructors as arguments (`Kind` / `Apply` of the prelude), Rust's generic
// associated types over a type.
//
//   interface ListOf extends Kind { readonly type: this["T"][]; }      →  type ListOf<T> = Vec<T>;
//   interface Family<F extends Kind> { make<T>(value: T): Apply<F, T>; }
//     →  trait Family { type F<T>; fn make<T>(&self, value: T) -> Self::F<T>; }
//   class Lists implements Family<ListOf> { ... }  →  type F<T> = ListOf<T>;
//
// `Apply<ListOf, int>` is `int[]` everywhere. `Apply<F, int>`, where F is a parameter, is a
// projection of the only parameter that knows F: `function pair<F extends Kind, M extends
// Family<F>>(m: M)` gives `fn pair<M: Family>(m: &M)` and `M::F<i32>`. Such a value is opaque:
// only the methods of M can read it.
import type { Comment, KindDecl, Program, TypeNode, TypeParam } from "../ast.js";
import { CompileError } from "../diagnostics.js";
import { KIND_ARGUMENT } from "../parser.js";
import { fail, type Ctx } from "./context.js";
import { substitute } from "./generics.js";
import { forEachNode } from "./lending.js";
import { renderType, resolveType, ty, UNKNOWN, type Ty } from "./types.js";
import { Out } from "./stmt.js";

/** A kind, or a parameter that stands for one. */
export const isKindTy = (t: Ty) => !!t.path || !!t.kindBody;

/** `M::F<T>` somewhere in the type: Rust must know that M implements the interface. */
export const appliesKind = (t: Ty): boolean => !!t.path || t.args.some(appliesKind);

type KindTypes = ReadonlyMap<string, { typeParams?: TypeParam[]; parameter?: TypeParam; kindBody?: Ty; kindPath?: string }>;

/** `Apply<F, T>`, a kind and `this["T"]`; undefined for every other type. */
export function resolveKind(node: TypeNode & { kind: "TypeRef" }, types: KindTypes): Ty | undefined {
  const { name, args, pos } = node;
  if (name === KIND_ARGUMENT) return ty(name);
  const info = types.get(name);
  if (info?.parameter?.kind) {
    if (args.length) throw new CompileError(`${name} is a kind parameter: it takes no type arguments`, pos, `Apply<${name}, int>`);
    return info.kindPath ? { ...ty(name), path: info.kindPath } : ty(name);
  }
  if (info?.kindBody) {
    const params = info.typeParams ?? [];
    if (args.length !== params.length) throw new CompileError(`type ${name} expects ${params.length} type argument(s), ${args.length} given`, pos);
    const resolved = args.map(a => resolveType(a, types as Parameters<typeof resolveType>[1]));
    return { ...ty(name, ...resolved), kindBody: substitute(info.kindBody, new Map(params.map((p, i) => [p.name, resolved[i]!]))) };
  }
  if (name !== "Apply" || info) return undefined;
  if (args.length !== 2) throw new CompileError("Apply takes a kind and its argument", pos, "Apply<F, int>");
  const kind = resolveType(args[0]!, types as Parameters<typeof resolveType>[1]);
  if (!isKindTy(kind)) {
    if (types.get(kind.name)?.parameter?.kind)
      throw new CompileError(`nothing tells what ${kind.name} is here`, pos, `add a parameter that implements it: M extends Family<${kind.name}>`);
    throw new CompileError(`${renderType(kind)} is not a kind`, args[0]!.pos, 'interface ListOf extends Kind { readonly type: this["T"][]; }');
  }
  return applyKind(kind, resolveType(args[1]!, types as Parameters<typeof resolveType>[1]));
}

/** `Apply<kind, argument>`: the type itself, once the kind is known. */
export function applyKind(kind: Ty, argument: Ty): Ty {
  if (kind.kindBody) return substitute(kind.kindBody, new Map([[KIND_ARGUMENT, argument]]));
  return kind.path ? ty("Apply", kind, argument) : UNKNOWN;
}

/** `Self::F<T>`, `M::F<i32>`. */
export function renderApply(t: Ty, uses?: Set<string>): string | undefined {
  const path = t.name === "Apply" ? t.args[0]?.path : undefined;
  return path && `${path}<${renderType(t.args[1]!, uses)}>`;
}

/** The Rust path of each kind parameter of a list: `Self::F` in a trait, `M::F` beside `M extends Family<F>`. */
export function kindPaths(params: TypeParam[] | undefined, ctx: Ctx): void {
  for (const p of params ?? []) {
    if (!p.kind) continue;
    const info = ctx.types.get(p.name)!;
    if (p.associated) {
      info.kindPath = "Self::" + p.name;
      continue;
    }
    const owners = params!.flatMap(q => (q.boundTypes ?? []).flatMap(node => {
      if (node?.kind !== "TypeRef") return [];
      return (ctx.types.get(node.name)?.typeParams ?? []).flatMap((formal, i) => {
        const arg = node.args[i];
        return formal.kind && arg?.kind === "TypeRef" && arg.name === p.name ? [{ param: q.name, trait: node.name, name: formal.name, q }] : [];
      });
    }));
    // Rust compares the applied types, never the kinds: two owners would have unrelated types.
    if (owners.length > 1)
      fail(`${p.name} must be known from a single bound, not from ${owners.map(o => `${o.param} extends ${o.trait}`).join(" and ")}`, p.pos,
        "put the methods in one interface");
    const owner = owners[0];
    if (!owner) continue;
    const shared = owner.q.bounds!.filter(b => ctx.types.get(b)?.typeParams?.some(t => t.associated && t.name === owner.name)).length > 1;
    info.kindPath = shared ? `<${owner.param} as ${owner.trait}>::${owner.name}` : `${owner.param}::${owner.name}`;
  }
}

/** Values of type Apply<F, T> are opaque: Rust cannot copy, compare or print them. */
export class OpaqueBounds extends Set<string> {
  constructor(private readonly param: TypeParam) {
    super();
  }
  override add(bound: string): this {
    const use = bound === "Clone" ? "copied" : bound.endsWith("Debug") ? "printed" : bound.startsWith("Partial") ? "compared" : "used";
    return fail(`a value of type Apply<${this.param.name}, ...> is ${use} here, but nothing is known of it`, this.param.pos,
      bound === "Clone" ? "give it away once, or read it through the methods of the interface" : "read it through the methods of the interface");
  }
}

// ---------- declarations ----------

/** Registers the kinds of the file, then resolves their types: a kind may apply another one. */
export function declareKinds(program: Program, ctx: Ctx): void {
  const pending = new Map<string, KindDecl>();
  for (const s of program.body) {
    if (s.kind !== "KindDecl") continue;
    if (ctx.types.has(s.name)) fail(`type \`${s.name}\` is declared twice`, s.pos);
    ctx.types.set(s.name, { name: s.name, isClass: false, isTrait: false, traits: new Set(), privateMembers: new Set(),
      fields: new Map(), methods: new Map(), ctor: undefined, typeParams: s.typeParams });
    pending.set(s.name, s);
  }
  const open = new Set<string>();
  const resolve = (s: KindDecl): void => {
    if (open.has(s.name)) fail(`the kind ${s.name} applies itself`, s.pos);
    open.add(s.name);
    const names = new Set<string>();
    forEachNode(s.type, n => { if (n.kind === "TypeRef") names.add((n as { name?: string }).name!); });
    for (const name of names) if (pending.has(name)) resolve(pending.get(name)!);
    for (const name of [KIND_ARGUMENT, ...(s.typeParams ?? []).map(p => p.name)])
      if (!names.has(name)) fail(`the kind ${s.name} does not use ${name}`, s.pos, 'readonly type: this["T"][];');
    for (const p of s.typeParams ?? []) {
      if (ctx.types.has(p.name)) fail("type parameter conflicts with another type: " + p.name, p.pos);
      ctx.types.set(p.name, { name: p.name, parameter: p, isClass: false, isTrait: false, traits: new Set(), privateMembers: new Set(),
        fields: new Map(), methods: new Map(), ctor: undefined });
    }
    ctx.types.get(s.name)!.kindBody = resolveType(s.type, ctx.types);
    for (const p of s.typeParams ?? []) ctx.types.delete(p.name);
    open.delete(s.name);
    pending.delete(s.name);
  };
  for (const s of [...pending.values()]) if (pending.has(s.name)) resolve(s);
}

/** A name for the argument of the associated type, free in the list of its declaration. */
export function kindArgument(params: TypeParam[] | undefined): string {
  return ["T", "U", "V", "W", "KindT"].find(name => !params?.some(p => p.name === name))!;
}

/** `type ListOf<T> = Vec<T>;`: the implementations name it. */
export function emitKind(s: KindDecl, program: Program, ctx: Ctx, comments?: Comment[]): string[] {
  const out = new Out();
  out.comments(comments, { doc: true });
  const used = program.body.some(c => c.kind === "ClassDecl" && c.implements.some(t => t.args.some(a => a.kind === "TypeRef" && a.name === s.name)));
  if (!used) out.line("#[allow(dead_code)]");
  const arg = kindArgument(s.typeParams);
  const body = substitute(ctx.types.get(s.name)!.kindBody!, new Map([[KIND_ARGUMENT, ty(arg)]]));
  out.line(`${s.exported ? "pub " : ""}type ${s.name}<${[arg, ...(s.typeParams ?? []).map(p => p.name)].join(", ")}> = ${renderType(body, ctx.uses)};`);
  out.comments(s.after);
  return out.lines;
}

/** `type F<T> = ListOf<T>;` in an implementation. */
export function kindBinding(name: string, kind: Ty, params: TypeParam[] | undefined, ctx: Ctx): string {
  const arg = kindArgument(params);
  return `type ${name}<${arg}> = ${kind.name}<${[arg, ...kind.args.map(a => renderType(a, ctx.uses))].join(", ")}>;`;
}

/** A kind is only an argument: of Apply, or where a kind parameter is declared. */
export function checkKinds(program: Program, ctx: Ctx): void {
  const declared = (name: string) => !!ctx.types.get(name)?.kindBody;
  if (!program.body.some(s => s.kind === "KindDecl") && ![...ctx.types.values()].some(t => t.kindBody || t.typeParams?.some(p => p.kind)) &&
      ![...ctx.fns.values()].some(f => f.typeParams?.some(p => p.kind))) return;
  const scope: string[] = [];
  const visit = (node: unknown, kindExpected = false): void => {
    if (Array.isArray(node)) return node.forEach(n => visit(n));
    if (!node || typeof node !== "object") return;
    const n = node as { kind?: string; typeParams?: TypeParam[]; typeArgs?: TypeNode[] };
    if (n.kind === "TypeRef") {
      const t = n as TypeNode & { kind: "TypeRef" };
      const isKind = scope.includes(t.name) || declared(t.name);
      if (isKind && !kindExpected) fail(`${t.name} is a kind, not the type of a value`, t.pos, `Apply<${t.name}, int>`);
      if (!isKind && kindExpected) fail(`${t.name} is not a kind`, t.pos, 'interface ListOf extends Kind { readonly type: this["T"][]; }');
      const formals = ctx.types.get(t.name)?.typeParams;
      t.args.forEach((a, i) => visit(a, formals ? !!formals[i]?.kind : t.name === "Apply" && i === 0));
      return;
    }
    if (kindExpected) fail("a kind is expected here", (node as { pos: number }).pos, 'interface ListOf extends Kind { readonly type: this["T"][]; }');
    const own = (n.typeParams ?? []).filter(p => p.kind).map(p => p.name);
    scope.push(...own);
    for (const p of n.typeParams ?? []) for (const bound of p.boundTypes ?? []) {
      visit(bound);
      if (bound?.kind !== "TypeRef") continue;
      ctx.types.get(bound.name)?.typeParams?.forEach((formal, i) => {
        const arg = bound.args[i];
        if (formal.kind && arg?.kind === "TypeRef" && !scope.includes(arg.name))
          fail(`Rust cannot fix the kind of a bound: ${bound.name}<${arg.name}>`, arg.pos,
            `use a kind parameter: <F extends Kind, ${p.name} extends ${bound.name}<F>>, or the class itself`);
      });
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === "typeParams" || key === "boundTypes") continue;
      // The arguments of a call are checked against its parameters (generics.ts).
      if (key === "typeArgs") (value as TypeNode[] | undefined)?.forEach(a => visit(a, a.kind === "TypeRef" && (scope.includes(a.name) || declared(a.name))));
      else visit(value);
    }
    scope.length -= own.length;
  };
  visit(program.body);
}
