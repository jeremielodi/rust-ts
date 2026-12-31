// P8-5g: values of an interface that Rust cannot use as `dyn` (a generic method, a callback).
//
//   interface Store { read<T>(key: string, parse: (text: string) => T): T; }
//   const stores: Store[] = [new Memory(), new Fixed()];
//     → enum AnyStore { Memory(Memory), Fixed(Fixed) }     impl Store for AnyStore { match ... }
//       let stores: Vec<AnyStore> = vec![AnyStore::Memory(Memory::new()), AnyStore::Fixed(Fixed::new())];
//
// The enum lists the classes that the program converts to the interface, and lives in the
// module of the interface. A borrowed parameter needs no enum: `s: Store` is `s: &impl Store`.
import { declaresOperator, operatorClauses } from "./operatorBounds.js";
import type { Expr, InterfaceDecl, MethodDecl, Program, TypeNode } from "../ast.js";
import { asyncPrefix } from "./asyncMethods.js";
import { fail, rustName, snakeCase, type Ctx, type MethodInfo, type TypeInfo } from "./context.js";
import { closedName, instancesIn, nameOf } from "./closedNames.js";
import { fallible } from "./errors.js";
import { enterGenerics, genericList, leaveGenerics, linkBounds, methodSig } from "./generics.js";
import { declareParam, methodHeader, Out } from "./stmt.js";
import { containsTrait, isCopy, isString, renderType, traitPath, type Ty } from "./types.js";

export interface ClosedTrait {
  /** The enum: `AnyStore`. */
  name: string;
  /** The Rust module of the interface, "" for the entry file. */
  module: string;
  /** The classes converted to the interface. */
  classes: Set<TypeInfo>;
  /** The headers of the methods of `impl Store for AnyStore`, and the call given to each class. */
  methods: { header: string[]; call: string; names: string[] }[];
  /** What the program asks of the enum: Clone, for a copy. */
  bounds: Set<string>;
  /** The enum has a module of its own in the program: the module of the interface is shared (folders.ts). */
  apart?: boolean;
}

/** The enum of one instance of a generic interface, or of the interface itself. */
interface Variant { name: string; cls: TypeInfo; path: string }
interface Instance { type: Ty; variants: Map<string, { cls: TypeInfo; type: Ty }>; bounds: Set<string> }
const instances = new WeakMap<ClosedTrait, Map<string, Instance>>();

function instanceOf(closed: ClosedTrait, t: Ty): Instance {
  let all = instances.get(closed);
  if (!all) instances.set(closed, all = new Map());
  const name = closedName(t);
  let found = all.get(name);
  if (!found) all.set(name, found = { type: t, variants: new Map(), bounds: t.args.length ? new Set() : closed.bounds });
  return found;
}

/** The type names a parameter of the current declaration. */
const isOpen = (t: Ty, ctx: Ctx): boolean => !!ctx.types.get(t.name)?.parameter || t.args.some(a => isOpen(a, ctx));

/** A type that holds the enum of an interface. */
export const holdsClosed = (t: Ty): boolean => !!t.closed || t.args.some(holdsClosed);

/** The traits asked of the enum; its classes need them too. */
export function closedBounds(t: Ty, ctx: Ctx): Set<string> | undefined {
  const closed = t.closed ? ctx.closedTraits?.get(t.closed)?.closed : undefined;
  return closed && instanceOf(closed, t).bounds;
}

const marker = (closed: ClosedTrait): string => "// rust-ts:closed " + closed.name;

/** Finds the interfaces without a dynamic version, before any type is resolved. */
export function discoverClosedTraits(program: Program, ctx: Ctx): void {
  const traits = program.body.filter((s): s is InterfaceDecl => s.kind === "InterfaceDecl" && !!ctx.types.get(s.name)?.isTrait);
  const reason = (m: MethodDecl): string | undefined => {
    if (m.typeParams?.length) return "has a generic method";
    const required = m.params.filter(p => !p.optional && !p.defaultValue).map(p => p.type);
    if (required.some(t => t?.kind === "FunctionType")) return "has a method with a callback";
    // `s: Store` is `&impl Store`: the method that takes it is generic too.
    const open = required.find((t): t is TypeNode & { kind: "TypeRef" } => t?.kind === "TypeRef" && !!ctx.types.get(t.name)?.undynamic);
    return open && `has a method that takes a ${open.name}`;
  };
  for (let changed = true; changed;) {
    changed = false;
    for (const s of traits) {
      const info = ctx.types.get(s.name)!;
      if (info.undynamic) continue;
      info.undynamic = s.methods.map(reason).find(Boolean);
      if (!info.undynamic) continue;
      changed = true;
      // A kind or a lent item has no fixed type: `S extends Lending<T>` only.
      if (s.typeParams?.some(p => p.kind || p.lends || p.const) || !ctx.closedTraits) continue;
      let name = "Any" + s.name;
      for (let i = 2; ctx.types.has(name) || ctx.closedTraits.has(name); i++) name = `Any${s.name}${i}`;
      info.closed = { name, module: "", classes: new Set(), methods: [], bounds: new Set() };
      ctx.closedTraits.set(name, info);
    }
  }
}

/** A class where the interface is expected: `AnyStore::Memory(...)` around its value. */
export function closedVariant(actual: Ty, expected: Ty, pos: number, ctx: Ctx): string {
  // A module can convert a class for a function that takes a Store without importing Store.
  const trait = ctx.closedTraits!.get(expected.closed!)!;
  const cls = ctx.types.get(actual.name)!, closed = trait.closed!;
  if (isOpen(expected, ctx))
    fail(`a ${renderType({ ...expected, closed: undefined, trait: false })} cannot be stored where its type parameter is unknown: ${expected.name} ${trait.undynamic}`, pos,
      `give the type, such as ${expected.name}<int>, or take a type parameter: S extends ${expected.name}<T>`);
  if (cls.parameter || isOpen(actual, ctx))
    fail(`a value of type ${renderType(actual)} cannot be stored as ${expected.name}: ${expected.name} ${trait.undynamic}, and its classes must be known`,
      pos, cls.parameter ? `take a ${expected.name} instead of a type parameter` : "use a class without type parameters");
  closed.classes.add(cls);
  const instance = instanceOf(closed, expected);
  const variant = cls.name + actual.args.map(nameOf).join("");
  instance.variants.set(variant + " " + [...closed.classes].indexOf(cls), { cls, type: actual });
  // A copy of the enum copies its classes, and the values that a generic class holds.
  const link = (t: Ty): void => {
    const derived = ctx.derives.get(t.name);
    if (derived) ctx.boundLinks.push({ source: instance.bounds, target: derived });
    t.args.forEach(link);
  };
  link(actual);
  // What the methods of Memory<T> need of T.
  for (const name of trait.methods.keys()) {
    const sig = cls.methods.get(name);
    if (sig) linkBounds(sig, cls.typeParams, actual.args, ctx);
  }
  return `${closedName(expected)}::${variant}`;
}

/**
 * An argument of a callback `(s: Store) => ...`, which takes a `&AnyStore`: a class, or a
 * parameter `&impl Store`, must be converted, and is then given away.
 */
export function convertsForCallback(arg: Expr, type: Ty, exact: boolean | undefined, borrowedParam: boolean): boolean {
  return !!exact && (!type.closed || (arg.kind === "Identifier" && borrowedParam));
}

/** Whether a type satisfies a bound: a class that declares it, or the enum of the interface itself. */
export function satisfies(t: Ty, bound: string, types: ReadonlyMap<string, { traits?: ReadonlySet<string> }>): boolean {
  return !!types.get(t.name)?.traits?.has(bound) || declaresOperator(types.get(t.name), bound) || (!!t.closed && t.name === bound);
}

const later = new WeakMap<ClosedTrait, { m: MethodDecl; ctx: Ctx; lent: boolean }[]>();

/** Match the trait header after substitution. &T becomes &String, while a text getter returns &str. */
function closedReturn(mi: MethodInfo, uses: Set<string>, lent: boolean, fails: boolean): string {
  if (fails) return ` -> Result<${renderType(mi.ret, uses)}, crate::RustTsError>`;
  if (mi.ret.name === "()") return "";
  const type = lent && isString((mi.origin ?? mi).ret) ? "str" : renderType(mi.ret, uses);
  return " -> " + (lent ? "&" : "") + type;
}

/** The methods of `impl Repo<i32> for AnyRepoI32`. */
function instanceMethods(closed: ClosedTrait, t: Ty, uses: Set<string>): ClosedTrait["methods"] {
  return (later.get(closed) ?? []).map(({ m, ctx, lent }) => {
    enterGenerics(m.typeParams, ctx);
    ctx.pushScope();
    const mi = methodSig(t, m.name, ctx)!;
    const own = ctx.uses;
    const added = new Set(own);
    const params = m.params.map((p, i) => declareParam(p.name, { ...mi.params[i]!, ty: lentCallback(mi.params[i]!.ty, mi.params[i]!.genericFn) }, ctx));
    for (const use of ctx.uses) if (!added.has(use)) {
      uses.add(use);
      ctx.uses.delete(use);
    }
    const ret = closedReturn(mi, uses, lent, fallible(mi, ctx));
    const needed = ctx.inferredBounds.get(mi.origin ?? mi);
    const clauses = [...(m.typeParams ?? []).flatMap(p => needed?.get(p.name)?.size ? [`${p.name}: ${[...needed.get(p.name)!].join(" + ")}`] : []),
      ...operatorClauses(m.typeParams)];
    const names = m.params.map(p => rustName(p.name));
    const header = `    ${asyncPrefix(mi)}fn ${rustName(m.name)}${genericList(m.typeParams, true)}(${[mi.receiver === "mut" ? "&mut self" : "&self", ...params].join(", ")})${ret}` +
      `${clauses.length ? " where " + clauses.join(", ") : ""} {`;
    const shown = (x: Ty, name: string): boolean => x.name === name || x.args.some(a => shown(a, name));
    const hidden = m.typeParams?.some(p => ![mi.ret, ...mi.params.map(q => q.ty)].some(x => shown(x, p.name)));
    ctx.popScope();
    leaveGenerics(m.typeParams, ctx);
    return { header: [header], call: `${rustName(m.name)}${hidden ? "::" + genericList(m.typeParams) : ""}(${names.join(", ")})${mi.async ? ".await" : ""}`, names };
  });
}

/** `(item: T) => R` where T is int: the callback takes a `&i32`, as the interface says. */
export function lentCallback(t: Ty, declared: Ty | undefined): Ty {
  if (t.name !== "Fn" || !declared) return t;
  const last = t.args.length - 1;
  return { ...t, args: t.args.map((a, i) => {
    const d = declared.args[i];
    return i < last && d && ((isCopy(a) && !isCopy(d)) || (isString(a) && !isString(d)) || (a.trait && !a.closed && !d.trait)) ? { ...a, lentArg: true } : a;
  }) };
}

/** Writes the header of a method of the enum: its bounds are known with those of the interface. */
export function closedMethod(m: MethodDecl, info: TypeInfo, mi: MethodInfo, ctx: Ctx, lent: boolean): void {
  if (!info.closed) return;
  if (info.typeParams) {
    // Written for each instance, once the bounds are known.
    const list = later.get(info.closed) ?? [];
    list.push({ m, ctx, lent });
    later.set(info.closed, list);
    return;
  }
  const out = new Out();
  out.indent();
  ctx.pushScope();
  const params = m.params.map((p, i) => declareParam(p.name, { ...mi.params[i]! }, ctx));
  ctx.popScope();
  const self = mi.receiver === "mut" ? "&mut self" : "&self";
  const ret = closedReturn(mi, ctx.uses, lent, fallible(mi, ctx));
  methodHeader(`${asyncPrefix(mi)}fn ${rustName(m.name)}${genericList(m.typeParams, true)}(${[self, ...params].join(", ")})${ret}`, info, mi, out, ctx);
  const names = m.params.map(p => rustName(p.name));
  // A type parameter that no argument and no result shows is given to the class.
  const shown = (t: Ty, name: string): boolean => t.name === name || t.args.some(a => shown(a, name));
  const hidden = m.typeParams?.some(p => ![mi.ret, ...mi.params.map(q => q.ty)].some(t => shown(t, p.name)));
  const generics = hidden ? "::" + genericList(m.typeParams) : "";
  info.closed.methods.push({ header: out.lines, call: `${rustName(m.name)}${generics}(${names.join(", ")})${mi.async ? ".await" : ""}`, names });
}

/** Marks the place of the enum: its classes are known once every module is generated. */
export function markClosedTrait(lines: string[], info: TypeInfo): void {
  if (info.closed) lines.push("", marker(info.closed));
}

/** Gives each enum its module, and its import to the other modules that name it. */
export function nameClosedTraits(modules: { name: string; program: Program; ctx: Ctx }[], apart = false): void {
  const traits = modules.flatMap(unit => unit.program.body.flatMap(s => {
    const closed = s.kind === "InterfaceDecl" ? unit.ctx.types.get(s.name)?.closed : undefined;
    if (closed) closed.module = unit.name;
    return closed ? [{ unit, closed, info: unit.ctx.types.get((s as InterfaceDecl).name) }] : [];
  }));
  const taken = new Set(modules.map(m => m.name));
  if (apart) for (const { unit, closed, info } of traits) {
    const decl = unit.program.body.find((s): s is InterfaceDecl => s.kind === "InterfaceDecl" && s.name === info!.name)!;
    // Only the classes of its own module implement a private interface.
    if (!unit.name || !decl.exported) continue;
    const base = snakeCase(closed.name);
    let name = base;
    for (let i = 2; taken.has(name); i++) name = `${base}_${i}`;
    taken.add(name);
    closed.module = name;
    closed.apart = true;
  }
  for (const { unit, closed, info } of traits) for (const other of modules) {
    if (other === unit && !closed.apart) continue;
    if (other !== unit && [...other.ctx.types.values()].includes(info!) && other.ctx.types.has(closed.name))
      fail(`${closed.name} is the name of the generated type of ${info!.name}`, 0, `rename the type ${closed.name}`);
    if (info!.typeParams) other.ctx.closedImports.set(closed.name, closed.module);
    else other.ctx.lazyUses.set(closed.name, `use crate::${closed.module}::${closed.name};`);
  }
}

/** The imports of the instances that a module names. */
export function closedUses(text: string, ctx: Ctx): string[] {
  return [...ctx.closedImports].flatMap(([base, module]) => [...instancesIn(text, base).keys()].map(name => `use crate::${module}::${name};`));
}

/** The enums that the program needs: those of its texts, and those inside their type arguments (`Repo<Repo<int>>`). */
function neededEnums(text: string, traits: { info: TypeInfo }[]): Map<string, Map<string, Ty[]>> {
  const needed = new Map(traits.map(({ info }) => [info.closed!.name, new Map<string, Ty[]>()]));
  const add = (base: string, name: string, args: Ty[]): void => {
    const found = needed.get(base);
    if (!found || found.has(name)) return;
    found.set(name, args);
    args.forEach(visit);
  };
  const visit = (t: Ty): void => t.closed ? add(t.closed, closedName(t), t.args) : t.args.forEach(visit);
  for (const { info } of traits) if (info.typeParams)
    for (const [name, args] of instancesIn(text, info.closed!.name)) add(info.closed!.name, name, args);
  return needed;
}

/** `modules`: the declared types of each module, with its name; `names`: the module of each text. */
export function writeClosedTraits(texts: string[], modules: { name: string; program: Program; ctx: Ctx }[], names: string[] = [""]): string[] {
  const home = new Map<TypeInfo, string>();
  const traits: { info: TypeInfo; decl: InterfaceDecl }[] = [];
  for (const { name, program, ctx } of modules) for (const s of program.body) {
    if (s.kind !== "InterfaceDecl" && s.kind !== "ClassDecl" && s.kind !== "EnumDecl" && s.kind !== "UnionDecl") continue;
    const info = ctx.types.get(s.name);
    if (!info) continue;
    home.set(info, name);
    if (s.kind === "InterfaceDecl" && info.closed) traits.push({ info, decl: s });
  }
  const needed = neededEnums(texts.join("\n"), traits);
  /** The types that an enum of another module names: they cannot stay private to theirs. */
  const shared = new Map<string, Set<string>>();
  const apartCode = new Map<ClosedTrait, string[]>();
  for (const { info, decl } of traits) {
    const closed = info.closed!;
    if (info.typeParams) {
      texts = writeInstances(texts, info, decl, home, modules, needed.get(closed.name)!, shared, apartCode);
      continue;
    }
    const from = seenFrom(info, decl, home, modules, shared);
    const variants = variantsOf(info, decl, closed.name, instances.get(closed)?.get(closed.name), texts, t => renderType(from(t)));
    const used = variants.length || needed.get(closed.name)!.size || texts.some(t => new RegExp(`\\b${closed.name}\\b(?!$)`, "m").test(t.replaceAll(marker(closed), "")));
    const code = used ? enumLines(info, decl, closed.name, info.name, variants, closed.methods, closed.bounds) : [];
    if (closed.apart && code.length) apartCode.set(closed, code);
    texts = texts.map(text => text.replace(new RegExp(`\\n\\n( *)${marker(closed)}(?=\\n|$)`), (_, pad: string) =>
      code.length && !closed.apart ? "\n\n" + code.map(l => l && pad + l).join("\n") : ""));
  }
  // `mod any_store { ... }`, with the imports that its code names.
  for (const { info } of traits) {
    const closed = info.closed!, code = apartCode.get(closed);
    if (!code) continue;
    const owner = modules.find(m => m.name === home.get(info))!;
    const body = code.join("\n"), used = body.replace(/^ *\/\/.*$/gm, "");
    const imports = [...owner.ctx.uses, ...["OrderedMap", "OrderedSet"].map(name => `use crate::${name};`),
      ...[...home].filter(([, module]) => module === owner.name).map(([type]) => `use crate::${owner.name}::${type.name};`)];
    const needed = new Set(imports.filter(use => {
      const name = /(\w+)(?: as (\w+))?;$/.exec(use);
      const own = name?.[2] ?? name?.[1];
      return own && !use.startsWith(`use crate::${closed.module}::`) && new RegExp(`(?<![\\w:])${own}\\b(?!\\()`).test(used);
    }));
    for (const use of needed) {
      const type = new RegExp(`^use crate::${owner.name}::(\\w+);$`).exec(use)?.[1];
      if (type) shared.set(owner.name, (shared.get(owner.name) ?? new Set()).add(type));
    }
    const lines = [`/// The classes of this program used as a \`${info.name}\`.`, `mod ${closed.module} {`,
      ...[...needed].sort().map(use => "    " + use), "", ...code.map(l => l && "    " + l), "}"];
    texts = [...texts, lines.join("\n")];
  }
  return texts.map((text, i) => {
    for (const type of shared.get(names[i]!) ?? []) text = text.replace(new RegExp(`^( *)((?:struct|enum) ${type}\\b)`, "m"), "$1pub(crate) $2");
    return text;
  });
}

/** Names the types as the module of the interface sees them. */
function seenFrom(info: TypeInfo, decl: InterfaceDecl, home: Map<TypeInfo, string>, modules: { name: string; program: Program; ctx: Ctx }[],
  shared: Map<string, Set<string>>): (t: Ty) => Ty {
  const own = info.closed!.apart ? info.closed!.module : home.get(info)!;
  // A type parameter that is not the name of a type: Repo<T>, stored where T is unknown.
  const parameters = new Set<string>();
  const collect = (n: unknown): void => {
    if (!n || typeof n !== "object") return;
    for (const p of (n as { typeParams?: { name: string }[] }).typeParams ?? []) parameters.add(p.name);
    Object.values(n).forEach(collect);
  };
  modules.forEach(m => collect(m.program.body));
  /** A type seen from the module of the interface: `crate::users::User`. */
  const from = (t: Ty): Ty => {
    const homes = new Map<TypeInfo, string>();
    for (const m of modules) {
      const type = m.ctx.types.get(t.name);
      if (type && home.has(type)) homes.set(type, home.get(type)!);
    }
    if (homes.size > 1) fail(`two types named ${t.name} are used in ${info.name}<${t.name}>`, decl.pos, "rename one of them");
    if (!homes.size && parameters.has(t.name))
      fail(`${info.name}<${t.name}> is stored where ${t.name} is unknown: ${info.name} ${info.undynamic}`, decl.pos,
        `give the type, such as ${info.name}<int>, or take a type parameter: S extends ${info.name}<${t.name}>`);
    const module = t.closed ? [...homes.keys()][0]?.closed?.module : [...homes.values()][0];
    if (module !== undefined && module !== own && !t.closed) {
      if (!shared.has(module)) shared.set(module, new Set());
      shared.get(module)!.add(t.name);
    }
    const prefix = module === undefined || module === own ? "" : ["crate", module, ""].filter((p, i) => p || i === 2).join("::");
    if (t.closed) return { ...t, closed: prefix + closedName(t), args: [], name: prefix + t.name };
    return { ...t, name: prefix + t.name, args: t.args.map(from) };
  };
  return from;
}

/** The classes converted to the enum, in the code that is left. */
function variantsOf(info: TypeInfo, decl: InterfaceDecl, name: string, instance: Instance | undefined, texts: string[], path: (t: Ty) => string): Variant[] {
  const variants: Variant[] = [];
  // A conversion may have been generated twice, or in a branch that was dropped.
  for (const [key, v] of instance?.variants ?? []) {
    const variant = key.split(" ")[0]!;
    if (!texts.some(t => t.includes(`${name}::${variant}(`))) continue;
    if (variants.some(x => x.name === variant)) fail(`two classes named ${v.cls.name} are used as ${info.name}`, decl.pos, "rename one of them");
    variants.push({ name: variant, cls: v.cls, path: path(v.type) });
  }
  return variants;
}

/** The enums of `Repo<int>`, `Repo<User>`..., in the module of the interface. */
function writeInstances(texts: string[], info: TypeInfo, decl: InterfaceDecl, home: Map<TypeInfo, string>,
  modules: { name: string; program: Program; ctx: Ctx }[], written: Map<string, Ty[]>, shared: Map<string, Set<string>>,
  apartCode: Map<ClosedTrait, string[]>): string[] {
  const closed = info.closed!;
  const own = home.get(info)!;
  const ctx = modules.find(m => m.name === own)!.ctx;
  const from = seenFrom(info, decl, home, modules, shared);
  const code: string[] = [];
  for (const name of written.keys()) {
    if (modules.some(m => m.ctx.types.has(name))) fail(`${name} is the name of the generated type of ${info.name}`, decl.pos, `rename the type ${name}`);
    const instance = instances.get(closed)?.get(name);
    const type: Ty = { ...(instance?.type ?? { name: info.name, trait: true, closed: closed.name }), args: written.get(name)! };
    if (info.typeParams!.some(p => p.associated)) type.associated = info.typeParams!.map(p => p.associated ? p.name : undefined);
    const uses = new Set<string>();
    const local = { ...type, args: type.args.map(from) };
    let lines = enumLines(info, decl, name, traitPath(local, uses, true), variantsOf(info, decl, name, instance, texts, t => renderType(from(t), uses)),
      instanceMethods(closed, local, uses), instance?.bounds ?? new Set(),
      local.args.flatMap((a, i) => type.associated?.[i] ? [`    type ${type.associated[i]} = ${renderType(a, uses)};`] : []));
    // The imports of the module are already written.
    for (const use of uses) {
      const path = /^use ([\w:]+)::(\w+);$/.exec(use);
      if (path && !ctx.uses.has(use)) lines = lines.map(l => l.replace(new RegExp(`(?<![\\w:])${path[2]}\\b`, "g"), `${path[1]}::${path[2]}`));
    }
    code.push("", ...lines);
  }
  if (closed.apart && code.length) apartCode.set(closed, code.slice(1));
  return texts.map(text => text.replace(new RegExp(`\\n\\n( *)${marker(closed)}(?=\\n|$)`), (_, pad: string) =>
    code.length && !closed.apart ? "\n" + code.map(l => l && pad + l).join("\n") : ""));
}

function enumLines(info: TypeInfo, decl: InterfaceDecl, name: string, trait: string, variants: Variant[],
  methods: ClosedTrait["methods"], bounds: Set<string>, types: string[] = []): string[] {
  const lines = [`/// Any class used as a \`${info.name}\`.`];
  if (decl.exported) lines.push("#[allow(private_interfaces)]");
  if (bounds.has("Clone")) {
    const fixed = variants.map(v => v.cls).find(c => c.methods.has("[Symbol.dispose]") || [...c.fields.values()].some(f => containsTrait(f.ty)));
    if (fixed) fail(`a value of type ${info.name} is copied, but a ${fixed.name} cannot be`, decl.pos, "borrow the value, or move it at its last use");
    lines.push("#[derive(Clone)]");
  }
  lines.push(`${decl.exported ? "pub " : ""}enum ${name} {`, ...variants.map(c => `    ${c.name}(${c.path}),`), "}", "",
    `impl ${trait} for ${name} {`, ...types, ...(types.length ? [""] : []));
  methods.forEach(({ header, call, names }, i) => {
    let value = "x";
    while (names.includes(value)) value += "_";
    if (i) lines.push("");
    if (!variants.length) lines.push("    #[allow(unused_variables)]");
    lines.push(...header, variants.length ? "        match self {" : "        match *self {",
      ...variants.map(c => `            ${name}::${c.name}(${value}) => ${value}.${call},`), "        }", "    }");
  });
  return [...lines, "}"];
}
