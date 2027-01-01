/**
 * `import * as A from "./a"`: a namespace import is read through its members (`A.f()`,
 * `A.Point`, `A.Color.Red`). rust-ts turns it into the named imports of the members that
 * the module reads (`import { f, Point, Color } from "./a"`), so that the generated Rust
 * names them as the named imports do (`use crate::a::f;`).
 *
 * A member keeps its name unless the module already uses that name: it is then imported
 * under an alias (`A_f`). The rewriting runs on the Oxc tree, before the lowering.
 */
import type * as O from "oxc-parser";
import { CompileError } from "./diagnostics.js";

export type Node = { type: string; start: number; end: number; [key: string]: unknown };

/** The keys whose identifier is a name, not a reference to a binding (`x.name`, `{ name: v }`). */
export function isName(parent: Node | undefined, key: string): boolean {
  if (!parent) return false;
  switch (parent.type) {
    case "MemberExpression": return key === "property" && !parent.computed;
    case "Property": case "PropertyDefinition": case "MethodDefinition": case "AccessorProperty":
    case "TSPropertySignature": case "TSMethodSignature": case "TSAbstractPropertyDefinition":
    case "TSAbstractMethodDefinition": case "TSAbstractAccessorProperty":
      return key === "key" && !parent.computed;
    case "TSQualifiedName": return key === "right";
    case "LabeledStatement": case "BreakStatement": case "ContinueStatement": return key === "label";
    case "TSEnumMember": return key === "id";
    case "ExportSpecifier": return key === "exported";
    default: return false;
  }
}

export function isNode(value: unknown): value is Node {
  return !!value && typeof value === "object" && typeof (value as Node).type === "string";
}

/**
 * Visits the nodes of a tree with their parent and key; `visit` returns a node to put in
 * place of the one visited (its children are not visited then).
 */
export function rewrite(node: Node, visit: (node: Node, parent: Node | undefined, key: string) => Node | undefined,
  parent?: Node, key = ""): Node {
  const replaced = visit(node, parent, key);
  if (replaced) return replaced;
  for (const [k, value] of Object.entries(node)) {
    if (k === "parent") continue;
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++)
        if (isNode(value[i])) value[i] = rewrite(value[i], visit, node, k);
    } else if (isNode(value)) node[k] = rewrite(value, visit, node, k);
  }
  return node;
}

/** The names that the statements bind or reference (not the property names). */
export function referencedNames(nodes: readonly unknown[]): Set<string> {
  const names = new Set<string>();
  for (const node of nodes) {
    if (!isNode(node)) continue;
    rewrite(node, (n, parent, key) => {
      if (n.type === "Identifier" && !isName(parent, key)) names.add(n.name as string);
      return undefined;
    });
  }
  return names;
}

/** The namespace member that a generated named import reads (`A.f`), for the diagnostics. */
const members = new WeakMap<object, string>();
export function namespaceMember(specifier: object): string | undefined {
  return members.get(specifier);
}

function identifier(at: Node, name: string): Node {
  return { type: "Identifier", start: at.start, end: at.end, name, decorators: [], optional: false, typeAnnotation: null };
}

/** Rewrites the namespace imports of a program into named imports, in place. */
export function expandNamespaceImports(program: O.Program): void {
  const namespaces = new Map<string, { members: Map<string, string>; specifier: Node; named: Map<string, string> }>();
  for (const s of program.body) {
    if (s.type !== "ImportDeclaration") continue;
    for (const spec of s.specifiers) {
      if (spec.type !== "ImportNamespaceSpecifier") continue;
      // import { f } from "./a" beside import * as A from "./a": A.f is f.
      const named = new Map<string, string>();
      for (const other of program.body)
        if (other.type === "ImportDeclaration" && other.source.value === s.source.value && other.importKind !== "type")
          for (const b of other.specifiers)
            if (b.type === "ImportSpecifier" && b.importKind !== "type" && b.imported.type === "Identifier") named.set(b.imported.name, b.local.name);
      namespaces.set(spec.local.name, { members: new Map(), specifier: spec as unknown as Node, named });
    }
  }
  if (!namespaces.size) return;
  // `export { f } from "./a"` binds no name in the module.
  const others = program.body.filter(s => s.type !== "ImportDeclaration" && s.type !== "ExportAllDeclaration" &&
    (s.type !== "ExportNamedDeclaration" || !!s.declaration));
  // The names a member cannot take: the bindings and references of the module, the other imports.
  const taken = referencedNames(others);
  for (const s of program.body)
    if (s.type === "ImportDeclaration")
      for (const spec of s.specifiers) taken.add(spec.local.name);
  const local = (ns: string, member: string): string => {
    const { members, named } = namespaces.get(ns)!;
    const known = named.get(member);
    if (known) return known;
    let name = members.get(member);
    if (name) return name;
    name = member;
    if (taken.has(name)) {
      name = ns + "_" + member;
      for (let i = 2; taken.has(name); i++) name = `${ns}_${member}_${i}`;
    }
    taken.add(name);
    members.set(member, name);
    return name;
  };
  for (const s of others) {
    rewrite(s as unknown as Node, (n, parent, key) => {
      if (n.type === "MemberExpression" && isNode(n.object) && n.object.type === "Identifier" && namespaces.has(n.object.name as string)) {
        const ns = n.object.name as string;
        const property = n.property as Node;
        if (n.computed || property.type !== "Identifier")
          throw new CompileError("read a member of a namespace import by its name", n.start, `${ns}.member`);
        if (n.optional) throw new CompileError(`${ns} is a namespace import: it is never undefined`, n.start, `${ns}.${property.name}`);
        return identifier(n, local(ns, property.name as string));
      }
      if (n.type === "TSQualifiedName" && isNode(n.left) && n.left.type === "Identifier" && namespaces.has(n.left.name as string))
        return identifier(n, local(n.left.name as string, (n.right as Node).name as string));
      if (n.type === "Identifier" && namespaces.has(n.name as string) && !isName(parent, key))
        throw new CompileError(`${n.name} is a namespace import: rust-ts reads it through its members`, n.start,
          `${n.name}.member, or import the members by name: import { f } from "./module";`);
      return undefined;
    });
  }
  const expanded = new Set<O.Statement | O.Directive>();
  for (const s of program.body) {
    if (s.type !== "ImportDeclaration" || !s.specifiers.some(spec => spec.type === "ImportNamespaceSpecifier")) continue;
    expanded.add(s);
    const specifiers = s.specifiers.flatMap(spec => {
      if (spec.type !== "ImportNamespaceSpecifier") return [spec];
      const ns = namespaces.get(spec.local.name)!;
      return [...ns.members].map(([member, name]) => {
        const named = {
          type: "ImportSpecifier", start: spec.start, end: spec.end, importKind: "value",
          imported: identifier(ns.specifier, member), local: identifier(ns.specifier, name),
        } as unknown as O.ImportSpecifier;
        members.set(named, spec.local.name + "." + member);
        return named;
      });
    });
    s.specifiers = specifiers;
  }
  // `import type * as A` whose members are never read: nothing to import.
  program.body = program.body.filter(s => !expanded.has(s) || s.type !== "ImportDeclaration" || s.specifiers.length || s.importKind !== "type");
}
