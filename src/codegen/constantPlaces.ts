// The place of a module constant in the analysis of the copies (staleCopies.ts). Every
// function and every module that reads the constant names the same place, and the constant
// lives longer than any function:
//
//   const ps: P[] = [...];
//   function run(): void { let l = [ps[0]]; l[0].n = 9; }  // `ps` would keep the old object
//
// The constant itself never changes (moduleConstants.ts): only a change of a copy matters.

import type { LetDecl } from "../ast.js";

export interface ConstantKey { constant: string; root: string }

const places = new WeakMap<object, ConstantKey>();
const keys = new WeakSet<object>();
let count = 0;

/** The place of the constant that `decl` declares. */
export function constantPlace(decl: LetDecl): ConstantKey {
  const known = places.get(decl);
  if (known) return known;
  const key = { constant: decl.name, root: `const ${count++} ${decl.name}` };
  places.set(decl, key);
  keys.add(key);
  return key;
}

/** `alias`: the variable of a body that reads the constant at `key`. */
export function namesConstant(alias: object, key: ConstantKey): void {
  places.set(alias, key);
}

/** The place of a module constant, from its declaration (the top level reads it there) or from its name in a body. */
export const placeOfConstant = (decl: object): ConstantKey | undefined => places.get(decl);

export const isConstant = (key: object): key is ConstantKey => keys.has(key);
