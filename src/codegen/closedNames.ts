// The names of the enums of generic interfaces (closedTraits.ts). A light module: types.ts imports it.
//
//   Repo<int>            →  AnyRepoI32
//   Repo<User[]>         →  AnyRepoVecOfUser
//   Pair<string, User>   →  AnyPairStringUser
//
// Each instance has its own enum: `impl Repo<i32> for AnyRepoI32` lists the classes that hold integers.
import { renderType, type Ty } from "./types.js";

/** The type arguments of each name that was written, for the enums added at the end. */
const instances = new Map<string, Ty[]>();

const capital = (text: string): string => text.replace(/[^A-Za-z0-9_]+/g, "").replace(/^./, c => c.toUpperCase());

/** A type as a part of a name. */
export function nameOf(t: Ty): string {
  if (t.closed) return t.closed + t.args.map(nameOf).join("");
  if (t.size) return `Array${t.size.name}Of${nameOf(t.args[0]!)}`;
  if (t.name === "Tuple") return "Tuple" + t.args.length + t.args.map(nameOf).join("");
  return capital(t.args.length ? t.name : renderType({ ...t, trait: false })) + (t.args.length ? "Of" + t.args.map(nameOf).join("And") : "");
}

/** The enum of an interface: `AnyStore`, or `AnyRepoI32` for `Repo<int>`. */
export function closedName(t: Ty): string {
  if (!t.args.length) return t.closed!;
  const name = t.closed! + t.args.map(nameOf).join("");
  instances.set(name, t.args);
  return name;
}

/** The instances of an enum that a Rust text names. */
export function instancesIn(text: string, base: string): Map<string, Ty[]> {
  const found = new Map<string, Ty[]>();
  for (const [name] of text.matchAll(new RegExp(`\\b${base}[A-Z]\\w*\\b`, "g"))) {
    const args = instances.get(name);
    if (args) found.set(name, args);
  }
  return found;
}
