import { docOf, helperAttributes } from "../crateDerives.js";
import type { ClassDecl, Comment, EnumDecl, InterfaceDecl, UnionDecl } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { rustStringLiteral } from "./expr.js";
import { isCopy, isFloat } from "./types.js";

const builtin = new Set(["Clone", "Copy", "Debug", "Default", "PartialEq", "Eq", "Hash", "PartialOrd", "Ord"]);
export const macroBindings = new Map([
  ["rust:serde", ["Serialize", "Deserialize"]],
  ["rust:thiserror", ["Error"]],
  ["rust:clap", ["Parser"]],
]);

type Decl = ClassDecl | InterfaceDecl | EnumDecl | UnionDecl;
export function explicitDerives(s: Decl, ctx: Ctx) {
  const traits = new Set<string>();
  const attrs: string[] = [];
  const config = s.derive;
  if (!config) return { traits, attrs };
  const info = ctx.types.get(s.name)!;
  const struct = s.kind === "ClassDecl" || s.kind === "InterfaceDecl";
  const error = (message: string): never => fail(message, s.pos);
  for (const name of config.names) {
    const path = ctx.deriveImports.get(name) ?? name;
    if (!builtin.has(path) && !ctx.deriveImports.has(name)) error("unknown derive " + name);
    if (traits.has(path)) error("duplicate derive " + name);
    traits.add(path);
  }
  if (traits.has("Copy")) traits.add("Clone");
  if (traits.has("Ord")) { traits.add("PartialOrd"); traits.add("Eq"); }
  if (traits.has("PartialOrd") || traits.has("Eq")) traits.add("PartialEq");
  if (traits.has("Default") && !struct) error("Default requires a struct with no enum variants");
  if (traits.has("Default") && s.kind === "ClassDecl" && (info.standard?.factory ||
      (!s.ctor?.isPrivate && (info.ctor?.params ?? []).every(p => p.input)))) traits.delete("Default");
  if (info.standard?.equality && ["PartialEq", "Eq", "Hash", "Ord", "PartialOrd"].some(t => traits.has(t)))
    error("explicit equality or ordering derives conflict with class comparison methods");
  if (struct) for (const [name, field] of info.fields) {
    if (isFloat(field.ty) && ["Eq", "Hash", "Ord"].some(t => traits.has(t)))
      error("floating-point field cannot derive Eq, Hash or Ord: " + name);
    if (traits.has("Copy") && !isCopy(field.ty) && !ctx.types.get(field.ty.name)?.derive?.names.includes("Copy") &&
        !info.typeParams?.some(p => p.name === field.ty.name)) error("Copy requires Copy fields: " + name);
  }
  if (traits.has("thiserror::Error")) {
    if (!struct || config.error === undefined || info.standard?.display) error('thiserror requires a struct with @error("message") and no Display implementation');
    traits.add("Debug");
    ctx.features.add("thiserror");
  }
  if (config.error !== undefined) {
    if (!traits.has("thiserror::Error")) error("@error requires the thiserror Error derive");
    attrs.push(`#[error(${rustStringLiteral(config.error)})]`);
  }
  if (traits.has("clap::Parser")) {
    if (!struct) error("clap Parser requires a struct");
    ctx.features.add("clap");
  }
  if (config.command) {
    if (!traits.has("clap::Parser")) error("@command requires the clap Parser derive");
    attrs.push(`#[command(name = "${config.command}")]`);
  }
  const serde = traits.has("serde::Serialize") || traits.has("serde::Deserialize");
  if (serde) ctx.features.add("serde");
  if (config.rename) {
    if (!serde) error("@serde requires a Serialize or Deserialize derive");
    attrs.push(`#[serde(rename_all = "${config.rename}")]`);
  }
  // Only a macro reads attributes: without one, the tags are documentation.
  const macros = [...traits].filter(t => t.includes("::"));
  if (macros.length) attrs.push(...config.attributes ?? []);
  return { traits, attrs };
}

/** The attributes written above a field (`@builder(default = "3")`), when its type derives a macro. */
export function fieldAttributes(type: string, comments: Comment[] | undefined, pos: number, ctx: Ctx): string[] {
  const names = ctx.types.get(type)?.derive?.names ?? [];
  return names.some(n => ctx.deriveImports.has(n)) ? helperAttributes(docOf(comments), pos, true) : [];
}
