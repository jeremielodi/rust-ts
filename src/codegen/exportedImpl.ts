// P8-5e: `impl Trait` in return position, for the functions that a module exports.
//
//   shapes.ts   export function unit(): Shape { return new Circle(1); }   →   pub fn unit() -> impl Shape
//   main.ts     console.log(unit().area());
//
// Every module is analyzed before any is written: the uses of the importers are known here.
// The rules are those of the private functions (implTrait.ts).
import type { LetDecl, Program } from "../ast.js";
import type { Ctx, FnSig } from "./context.js";
import { hideReturns, refusedUses, singleClassFunctions } from "./implTrait.js";

interface Unit { program: Program; ctx: Ctx; name: string }

/** The module that exports an interface, for a module that uses its values without naming it. */
function homeOf(name: string, from: Unit, units: Unit[]): Unit | undefined {
  const info = from.ctx.types.get(name);
  return units.find(u => u.ctx.types.get(name) === info && u.program.body.some(s => s.kind === "InterfaceDecl" && s.name === name && s.exported));
}

/** `const C = unit();` in a module that does not import Shape: the static is a `Box<dyn Shape>`. */
export function importReturnedInterfaces(units: Unit[]): void {
  for (const user of units) for (const [name, sig] of user.ctx.fns) {
    const trait = sig.ret.trait && !sig.ret.closed ? sig.ret.name : undefined;
    if (!trait || !user.ctx.importedFns.has(name) || user.ctx.types.has(trait)) continue;
    const from = units.find(u => u !== user && u.ctx.types.has(trait) && [...u.ctx.fns.values()].includes(sig));
    const home = from && homeOf(trait, from, units);
    if (home?.name) user.ctx.lazyUses.set(trait, `use crate::${home.name}::${trait};`);
  }
}

export function discoverExportedImplReturns(units: Unit[], root: Unit): void {
  for (const unit of units) {
    if (unit === root) continue;
    const found = singleClassFunctions(unit.program, unit.ctx, true);
    if (!found.size) continue;
    const refused = new Set<FnSig>();
    const imports: { user: Unit; trait: string; line: string; sigs: FnSig[] }[] = [];
    const annotated: { sig: FnSig; decl: LetDecl }[] = [];
    const sigs = new Map([...found.keys()].map(name => [unit.ctx.fns.get(name)!, name]));
    for (const user of units) {
      for (const ns of user.ctx.namespaces.values()) for (const sig of ns.functions.values()) if (sigs.has(sig)) refused.add(sig);
      const names = new Map([...user.ctx.fns].filter(([, sig]) => sigs.has(sig)));
      if (!names.size) continue;
      const uses = refusedUses(user.program, user.ctx, new Set(names.keys()), user !== root, name => unit.ctx.types.get(name));
      // The methods of a hidden type need the trait in scope, as those of `dyn Shape` do not.
      for (const trait of uses.called) {
        const known = user.ctx.types.get(trait), home = homeOf(trait, unit, units);
        const concerned = [...names.values()].filter(sig => sig.ret.name === trait);
        if (known ? known !== unit.ctx.types.get(trait) : !home?.name) concerned.forEach(sig => refused.add(sig));
        else if (!known) imports.push({ user, trait, line: `use crate::${home!.name}::${trait};`, sigs: concerned });
      }
      uses.boxed.forEach(name => refused.add(names.get(name)!));
      uses.annotated.forEach(({ fn, decl }) => annotated.push({ sig: names.get(fn)!, decl }));
    }
    hideReturns([...sigs.keys()].filter(sig => !refused.has(sig)));
    for (const { user, line, sigs } of imports) if (sigs.some(sig => !refused.has(sig))) user.ctx.uses.add(line);
    for (const { sig, decl } of annotated) if (!refused.has(sig)) decl.type = undefined;
  }
}
