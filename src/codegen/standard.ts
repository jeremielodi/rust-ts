import type { ClassDecl, Expr, MethodDecl } from "../ast.js";
import { fail, rustName, type Ctx, type TypeInfo } from "./context.js";
import { fallible } from "./errors.js";
import { genericList } from "./generics.js";
import { isHashable, renderType } from "./types.js";

export interface StandardTraits {
  display: boolean;
  equality: boolean;
  order: boolean;
  factory: boolean;
  hashCode: boolean;
  keyPos?: number;
}

// Discover the public hooks before resolving signatures, including forward references.
export function standardTraits(s: ClassDecl): StandardTraits {
  const has = (name: string, isStatic = false) =>
    s.methods.some(m => m.name === name && !m.typeParams && !m.isPrivate && m.isStatic === isStatic);
  const order = has("compareTo");
  return {
    display: has("toString"), equality: has("equals") || order, order,
    factory: has("default", true), hashCode: has("hashCode"),
  };
}

// Equal keys must have equal hashes. Only use fields whose equality is
// required by the actual comparison. Ignore unrelated fields such as labels.
function keyFields(m: MethodDecl, info: TypeInfo): string[] {
  const body = m.body?.body;
  const ret = body?.[0];
  if (body?.length !== 1 || ret?.kind !== "ReturnStmt" || !ret.value) return [];
  const keys = new Set<string>();
  function visit(e: Expr): void {
    if (e.kind !== "BinaryExpr") return;
    if (m.name === "equals" && e.op === "&&") {
      visit(e.left);
      visit(e.right);
      return;
    }
    if (m.name === "equals" ? !["==", "==="].includes(e.op) : e.op !== "-") return;
    const a = e.left, b = e.right;
    if (a.kind !== "MemberExpr" || b.kind !== "MemberExpr" || a.property !== b.property) return;
    const other = (v: Expr) => v.kind === "Identifier" && v.name === m.params[0]?.name;
    if (!(a.object.kind === "ThisExpr" && other(b.object)) && !(b.object.kind === "ThisExpr" && other(a.object))) return;
    const field = info.fields.get(a.property);
    if (field && isHashable(field.ty)) keys.add(rustName(a.property));
  }
  visit(ret.value);
  return [...keys];
}

export function emitStandardTraits(s: ClassDecl, info: TypeInfo, ctx: Ctx): string[] {
  const hooks = info.standard!;
  const target = s.name + genericList(s.typeParams);
  const generics = genericList(s.typeParams, true);
  const lines: string[] = [];
  function impl(trait: string, body: string): void {
    const deps = trait === "Default" ? [hooks.factory ? info.methods.get("default") : info.ctor]
      : trait === "std::fmt::Display" ? [info.methods.get("toString")]
      : ["equals", "compareTo", "hashCode"].map(name => info.methods.get(name));
    const clauses: string[] = [];
    for (const p of s.typeParams ?? []) {
      const bounds = new Set<string>();
      for (const sig of deps) {
        if (sig) for (const b of ctx.inferredBounds.get(sig)?.get(p.name) ?? []) bounds.add(b);
      }
      if (bounds.size) clauses.push(p.name + ": " + [...bounds].join(" + "));
    }
    const where = clauses.length ? " where " + clauses.join(", ") : "";
    const head = `impl${generics} ${trait} for ${target}${where}`;
    lines.push("", ...(body ? [head + " {", body, "}"] : [head + " {}"]));
  }
  function check(name: string, result: string, binary = false): MethodDecl {
    const m = s.methods.find(x => x.name === name)!;
    const sig = info.methods.get(name)!;
    const p = sig.params[0];
    if (sig.params.length !== (binary ? 1 : 0) || renderType(sig.ret) !== result ||
        (p && (renderType(p.ty) !== target || p.input)))
      fail("invalid signature for " + name, m.pos, `expected ${name}(${binary ? "other: " + target : ""}): ${result}`);
    if (sig.receiver === "mut" || (p && p.mode !== "ref"))
      fail(name + " must only borrow the compared values", m.pos);
    return m;
  }
  if (hooks.display) {
    check("toString", "String");
    const owner = [...info.traits].find(t => ctx.types.get(t)?.methods.has("toString"));
    const call = owner ? owner + "::to_string(self)" : "self.__rust_ts_display()";
    impl("std::fmt::Display", `    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&${call})
    }`);
  }
  if (hooks.equality) {
    const equals = info.methods.has("equals") && !info.privateMembers.has("equals") && info.methods.get("equals")!.receiver !== "none";
    const comparison = equals ? check("equals", "bool", true) : check("compareTo", "i32", true);
    impl("PartialEq", `    fn eq(&self, other: &Self) -> bool {
        ${equals ? "self.equals(other)" : "self.compare_to(other) == 0"}
    }`);
    impl("Eq", "");
    if (hooks.order) {
      if (equals) check("compareTo", "i32", true);
      impl("PartialOrd", `    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }`);
      impl("Ord", `    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        self.compare_to(other).cmp(&0)
    }`);
    }
    if (hooks.hashCode) check("hashCode", "i32");
    const keys = hooks.hashCode ? ["hash_code()"] : keyFields(comparison, info);
    if (keys.length) {
      impl("std::hash::Hash", `    fn hash<__H: std::hash::Hasher>(&self, state: &mut __H) {
${keys.map(k => "        std::hash::Hash::hash(&self." + k + ", state);").join("\n")}
    }`);
    } else if (hooks.keyPos !== undefined) {
      fail("cannot infer a consistent hash for " + s.name, hooks.keyPos,
        "define hashCode(): int so equal values return the same hash");
    }
  }
  if (hooks.factory) check("default", target);
  const canOmit = !s.ctor?.isPrivate && (info.ctor?.params ?? []).every(p => p.input);
  if (hooks.factory || canOmit) {
    const args = (info.ctor?.params ?? []).map(() => "None").join(", ");
    impl("Default", `    fn default() -> Self {
        ${hooks.factory ? "Self::__rust_ts_default()" : "Self::new(" + args + ")" + (info.ctor && fallible(info.ctor, ctx) ? ".unwrap_or_else(|error| error.uncaught())" : "")}
    }`);
  }
  return lines;
}
