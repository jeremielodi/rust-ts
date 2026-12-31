// Stored functions in a server, or in a program with timers.
//
//   interface Step { check: (n: int) => int; run: (n: int) => Promise<int>; }
//   app.get("/", async (req, res) => { const s: Step = ...; const v = await s.run(2); res.json({ v: s.check(v) }); });
//     →  check: Box<dyn Fn(i32) -> i32 + Send + Sync>
//
// A request may continue on another thread after an `await`, with the objects that it uses. A program
// whose stored functions read an `Rc` keeps the plain box: such a function never leaves its thread.
import type { Ctx } from "./context.js";
import { isThreadLocal } from "./sharedTypes.js";
import type { Ty } from "./types.js";

/** The value, or one of its fields, cannot go to another thread: `Rc`, `RefCell`, `Box<dyn Shape>`. */
export function staysOnThread(t: Ty, ctx: Ctx): boolean {
  const seen = new Set<string>();
  const stays = (x: Ty): boolean => {
    if (isThreadLocal(x) || (x.trait && !x.closed) || x.args.some(stays)) return true;
    const info = ctx.types.get(x.name);
    // The `T` of a generic class may be one of them.
    if (info?.parameter) return true;
    if (!info || seen.has(x.name)) return false;
    seen.add(x.name);
    return [...info.fields.values()].some(f => stays(f.ty));
  };
  return stays(t);
}
