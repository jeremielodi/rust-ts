// A class, an interface, an enum or a type of the program named like a type of Rust that the
// generated code uses:
//
//   class Box { ... }   beside   Box<dyn Fn(i32) -> i32>
//     →  struct Box_ { ... }
//
// The name only changes when the generated code needs the one of Rust: a program with a class
// `Box` and no stored function keeps `struct Box`. The renaming runs on the Oxc tree of each
// module, before the lowering, like the namespace imports.
import type * as O from "oxc-parser";
import { CompileError } from "./diagnostics.js";
import { isName, isNode, rewrite, type Node } from "./namespaceImports.js";

const RUST_NAMES = new Set(["Box", "Vec", "Option", "Some", "None", "Result", "Ok", "Err", "String", "Rc", "Weak", "Arc", "RefCell", "Mutex", "RwLock",
  "LazyLock", "HashMap", "HashSet", "BTreeMap", "Cow", "Ordering", "Fn", "FnMut", "FnOnce", "Send", "Sync"]);

/** The names met by the compilation that runs, and whether it renames them. */
let current: { met: Set<string>; rename: boolean } | undefined;

const isRelative = (source: unknown): boolean => isNode(source) && String(source.value).startsWith(".");

/** The names of Rust that the module declares, or imports from a module of the program. */
function ownNames(program: O.Program): Set<string> {
  const found = new Set<string>();
  const add = (id: unknown): void => {
    if (isNode(id) && id.type === "Identifier" && RUST_NAMES.has(id.name as string)) found.add(id.name as string);
  };
  for (const s of program.body as unknown as Node[]) {
    if (s.type === "ImportDeclaration") {
      if (isRelative(s.source)) for (const b of s.specifiers as Node[]) { add(b.imported); add(b.local); }
      continue;
    }
    const d = (s.type === "ExportNamedDeclaration" || s.type === "ExportDefaultDeclaration") && isNode(s.declaration) ? s.declaration : s;
    add(d.id);
  }
  return found;
}

/** Called for each module, once parsed. */
export function renameRustNames(program: O.Program): void {
  if (!current) return;
  const names = ownNames(program);
  for (const name of names) current.met.add(name);
  const exports = (program.body as unknown as Node[]).filter(s => s.type === "ExportNamedDeclaration" && isRelative(s.source));
  for (const s of exports) for (const b of s.specifiers as Node[])
    for (const id of [b.local, b.exported]) if (isNode(id) && RUST_NAMES.has(id.name as string)) current.met.add(id.name as string);
  if (!current.rename) return;
  for (const s of program.body as unknown as Node[]) {
    // Another crate keeps its names.
    if (s.type === "ImportDeclaration" && !isRelative(s.source)) continue;
    const from = s.type === "ExportNamedDeclaration" && isRelative(s.source) ? RUST_NAMES : names;
    if (!from.size) continue;
    rewrite(s, (n, parent, key) => {
      const exported = parent?.type === "ExportSpecifier" && key === "exported";
      if (n.type === "Identifier" && from.has(n.name as string) && (exported || !isName(parent, key))) n.name = `${n.name as string}_`;
      return undefined;
    });
  }
}

/** Does the Rust code use one of these names, without a path before it? */
function uses(code: string, names: Set<string>): boolean {
  const text = code.replace(/"(?:\\.|[^"\\])*"|\/\/.*/g, "");
  return [...names].some(n => new RegExp(`(?<![:\\w])${n}\\b|\\buse [^;]*\\b${n}\\b`).test(text));
}

/** The message of an error, with the names that the program wrote. */
function withOwnNames(error: unknown, names: Set<string>): unknown {
  if (!(error instanceof CompileError)) return error;
  const own = (text: string): string => [...names].reduce((t, n) => t.replace(new RegExp(`\\b${n}_(?!\\w)`, "g"), n), text);
  const again = new CompileError(own(error.message), error.pos, error.hint && own(error.hint));
  if (error.location) again.location = error.location;
  return again;
}

/** Runs `compile`, and again with other names when the program declares a name that its Rust code needs. */
export function withRustNames<T>(compile: () => T, codeOf: (result: T) => string): T {
  const run = (rename: boolean): { value?: T; error?: unknown; met: Set<string> } => {
    const outer = current, state = current = { met: new Set<string>(), rename };
    try {
      return { value: compile(), met: state.met };
    } catch (error) {
      return { error, met: state.met };
    } finally {
      current = outer;
    }
  };
  const first = run(false);
  const renamed = first.met.size ? run(true) : undefined;
  if (renamed?.value !== undefined && (first.value === undefined || uses(codeOf(renamed.value), first.met))) return renamed.value;
  if (first.value === undefined) throw renamed ? withOwnNames(renamed.error, renamed.met) : first.error;
  return first.value;
}
