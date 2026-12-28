// A trait implemented in several modules has a single Rust signature. The module that is
// analyzed last may ask for a stronger one (`&mut self`, an owned argument): the modules
// analyzed before it are then analyzed again, with their callers.
import type { Program } from "../ast.js";
import { inferBorrows } from "./borrows.js";
import type { Ctx, FnSig } from "./context.js";
import { analyzeOwnership } from "./ownership.js";

interface Analyzed {
  program: Program;
  ctx: Ctx;
}

function mismatch({ ctx }: Analyzed): boolean {
  for (const cls of ctx.types.values()) for (const trait of cls.traits) {
    if (!cls.isClass) continue;
    for (const [name, spec] of ctx.types.get(trait)?.methods ?? []) {
      const own = cls.methods.get(name);
      if (own && (own.receiver !== spec.receiver || own.params.some((p, i) => p.mode !== spec.params[i]?.mode))) return true;
    }
  }
  return false;
}

/** How each function and method takes its arguments. */
function modes({ ctx }: Analyzed): string {
  const text = (sig: FnSig | undefined) => (sig?.params.map(p => p.mode ?? "").join(",") ?? "") + ((sig as { receiver?: string } | undefined)?.receiver ?? "");
  return [...ctx.fns.values()].map(text).join(";") + [...ctx.types.values()].map(t => text(t.ctor) + [...t.methods.values()].map(text).join(";")).join("|");
}

export function reconcileTraits(units: Analyzed[]): void {
  if (!units.some(mismatch)) return;
  let before: string;
  do {
    before = units.map(modes).join("\n");
    for (const { program, ctx } of units) analyzeOwnership(program, ctx);
  } while (units.map(modes).join("\n") !== before);
  for (const { program, ctx } of units) {
    ctx.borrowedReturns.clear();
    ctx.borrowedFields.clear();
    ctx.borrowedCalls = new WeakMap();
    inferBorrows(program, ctx);
  }
}
