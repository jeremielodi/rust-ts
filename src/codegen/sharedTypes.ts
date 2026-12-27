// Types of P7-5 (shared.ts): `Rc<T>`, `Arc<T>`, `Weak<T>` and `RefCell<T>`.
// Kept apart from shared.ts, so types.ts can load it without the code generator.

import { renderType, ty, type Ty } from "./types.js";

const NAMES = ["Rc", "Arc", "Weak", "RefCell"];

/** A pointer whose copies share one value: copying it is cheap. */
export const isSharedPointer = (t: Ty): boolean => t.name === "Rc" || t.name === "Arc";

/** The types of this module. */
export const isSharedType = (t: Ty): boolean => NAMES.includes(t.name);

/** Values that cannot leave their thread: Rc, Weak and RefCell, also inside other types. */
export function isThreadLocal(t: Ty): boolean {
  return t.name === "Rc" || t.name === "Weak" || t.name === "RefCell" || t.args.some(isThreadLocal);
}

export function isSharedName(name: string): boolean {
  return NAMES.includes(name);
}

export function resolveSharedType(name: string, args: Ty[], fail: (message: string) => never): Ty {
  if (args.length !== 1) fail(`\`${name}\` expects 1 type argument(s), ${args.length} given`);
  return ty(name, args[0]!);
}

export function renderSharedType(t: Ty, uses?: Set<string>): string | undefined {
  if (!isSharedType(t)) return undefined;
  const inner = renderType(t.args[0] ?? ty("_"), uses);
  uses?.add(t.name === "Rc" ? "use std::rc::Rc;" : t.name === "Arc" ? "use std::sync::Arc;"
    : t.name === "Weak" ? "use std::rc::Weak;" : "use std::cell::RefCell;");
  return `${t.name}<${inner}>`;
}
