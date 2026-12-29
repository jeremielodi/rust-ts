// P8-5g: values of an interface that Rust cannot use as `dyn` (a generic method, a callback).
//
//   interface Store { read<T>(key: string, parse: (text: string) => T): T; }
//   const stores: Store[] = [new Memory(), new Fixed()];
//     → enum AnyStore { Memory(Memory), Fixed(Fixed) }     impl Store for AnyStore { match ... }
//       let stores: Vec<AnyStore> = vec![AnyStore::Memory(Memory::new()), AnyStore::Fixed(Fixed::new())];
//
// The enum lists the classes that the program converts to the interface, and lives in the
// module of the interface. A borrowed parameter needs no enum: `s: Store` is `s: &impl Store`.
import { operatorOf } from "./operatorBounds.js";
import type { Expr, InterfaceDecl, MethodDecl, Program, TypeNode } from "../ast.js";
import { asyncPrefix } from "./asyncMethods.js";
import { fail, rustName, type Ctx, type MethodInfo, type TypeInfo } from "./context.js";
import { genericList } from "./generics.js";
import { declareParam, methodHeader, Out } from "./stmt.js";
import { containsTrait, renderType, type Ty } from "./types.js";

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
}

/** A type that holds the enum of an interface. */
export const holdsClosed = (t: Ty): boolean => !!t.closed || t.args.some(holdsClosed);

/** The traits asked of the enum; its classes need them too. */
export function closedBounds(t: Ty, ctx: Ctx): Set<string> | undefined {
  return t.closed ? ctx.closedTraits?.get(t.closed)?.closed?.bounds : undefined;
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
      if (s.typeParams?.length || !ctx.closedTraits) continue;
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
  if (cls.parameter || cls.typeParams)
    fail(`a value of type ${renderType(actual)} cannot be stored as ${expected.name}: ${expected.name} ${trait.undynamic}, and its classes must be known`,
      pos, cls.parameter ? `take a ${expected.name} instead of a type parameter` : "use a class without type parameters");
  closed.classes.add(cls);
  const derived = ctx.derives.get(cls.name);
  if (derived) ctx.boundLinks.push({ source: closed.bounds, target: derived });
  return `${closed.name}::${cls.name}`;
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
  return !!types.get(t.name)?.traits?.has(bound) || !!operatorOf(types.get(t.name), bound) || (!!t.closed && t.name === bound);
}

/** Writes the header of a method of the enum: its bounds are known with those of the interface. */
export function closedMethod(m: MethodDecl, info: TypeInfo, mi: MethodInfo, ctx: Ctx): void {
  if (!info.closed) return;
  const out = new Out();
  out.indent();
  ctx.pushScope();
  const params = m.params.map((p, i) => declareParam(p.name, { ...mi.params[i]! }, ctx));
  ctx.popScope();
  const self = mi.receiver === "mut" ? "&mut self" : "&self";
  const ret = mi.ret.name === "()" ? "" : ` -> ${renderType(mi.ret, ctx.uses)}`;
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
export function nameClosedTraits(modules: { name: string; program: Program; ctx: Ctx }[]): void {
  const traits = modules.flatMap(unit => unit.program.body.flatMap(s => {
    const closed = s.kind === "InterfaceDecl" ? unit.ctx.types.get(s.name)?.closed : undefined;
    if (closed) closed.module = unit.name;
    return closed ? [{ unit, closed, info: unit.ctx.types.get((s as InterfaceDecl).name) }] : [];
  }));
  for (const { unit, closed, info } of traits) for (const other of modules) {
    if (other === unit) continue;
    if ([...other.ctx.types.values()].includes(info!) && other.ctx.types.has(closed.name))
      fail(`${closed.name} is the name of the generated type of ${info!.name}`, 0, `rename the type ${closed.name}`);
    other.ctx.lazyUses.set(closed.name, `use crate::${closed.module}::${closed.name};`);
  }
}

/** `modules`: the declared types of each module, with its name. */
export function writeClosedTraits(texts: string[], modules: { name: string; program: Program; ctx: Ctx }[]): string[] {
  const home = new Map<TypeInfo, string>();
  const traits: { info: TypeInfo; decl: InterfaceDecl }[] = [];
  for (const { name, program, ctx } of modules) for (const s of program.body) {
    if (s.kind !== "InterfaceDecl" && s.kind !== "ClassDecl") continue;
    const info = ctx.types.get(s.name)!;
    home.set(info, name);
    if (s.kind === "InterfaceDecl" && info.closed) traits.push({ info, decl: s });
  }
  for (const { info, decl } of traits) {
    const closed = info.closed!;
    // A conversion may have been generated twice, or in a branch that was dropped.
    const variants = [...closed.classes].filter(c => texts.some(t => t.includes(`${closed.name}::${c.name}(`)));
    const twice = variants.find((c, i) => variants.findIndex(d => d.name === c.name) !== i);
    if (twice) fail(`two classes named ${twice.name} are used as ${info.name}`, decl.pos, "rename one of them");
    const used = variants.length || texts.some(t => new RegExp(`\\b${closed.name}\\b(?!$)`, "m").test(t.replaceAll(marker(closed), "")));
    const code = used ? emitEnum(info, decl, variants, home) : [];
    texts = texts.map(text => text.replace(new RegExp(`\\n\\n( *)${marker(closed)}(?=\\n|$)`), (_, pad: string) =>
      code.length ? "\n\n" + code.map(l => l && pad + l).join("\n") : ""));
  }
  return texts;
}

function emitEnum(info: TypeInfo, decl: InterfaceDecl, variants: TypeInfo[], home: Map<TypeInfo, string>): string[] {
  const { name, methods } = info.closed!;
  const own = home.get(info)!;
  const path = (c: TypeInfo) => home.get(c) === own ? c.name : ["crate", home.get(c), c.name].filter(Boolean).join("::");
  const lines = [`/// Any class used as a \`${info.name}\`.`];
  if (decl.exported) lines.push("#[allow(private_interfaces)]");
  if (info.closed!.bounds.has("Clone")) {
    const fixed = variants.find(c => c.methods.has("[Symbol.dispose]") || [...c.fields.values()].some(f => containsTrait(f.ty)));
    if (fixed) fail(`a value of type ${info.name} is copied, but a ${fixed.name} cannot be`, decl.pos, "borrow the value, or move it at its last use");
    lines.push("#[derive(Clone)]");
  }
  lines.push(`${decl.exported ? "pub " : ""}enum ${name} {`, ...variants.map(c => `    ${c.name}(${path(c)}),`), "}", "",
    `impl ${info.name} for ${name} {`);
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
