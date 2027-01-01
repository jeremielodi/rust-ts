// A method of an interface that returns a function:
//
//   interface Made { build(k: int): (n: int) => int; }
//     →  trait Made { fn build(&self, k: i32) -> Box<dyn Fn(i32) -> i32>; }
//
// Each class returns its own function: the box gives them one type, and `Box<dyn Made>` stays
// possible (a trait whose methods return `impl Fn` cannot be a trait object). The methods of the
// classes return the same box. Without an interface, a method returns `impl Fn`.
import type { Ctx, FnSig } from "./context.js";
import { asStored } from "./types.js";

export function boxInterfaceReturns(ctx: Ctx): void {
  const box = (sig: FnSig | undefined): void => {
    if (sig?.ret.name === "Fn" && !sig.ret.stored && !sig.ret.asyncFn) sig.ret = asStored(sig.ret);
  };
  for (const info of ctx.types.values()) {
    if (info.isTrait && !info.parameter) for (const [name, m] of info.methods) {
      if (m.ret.name !== "Fn") continue;
      box(m);
      for (const other of ctx.types.values()) if (!other.parameter && other.traits.has(info.name)) box(other.methods.get(name));
    }
  }
}
