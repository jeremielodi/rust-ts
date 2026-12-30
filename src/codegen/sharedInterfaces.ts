// A module constant whose value is, or holds, any class of an interface.
//
//   const SHAPE = open();                      static SHAPE: LazyLock<Box<dyn Shape>> = ...;
//   function area() { return SHAPE.area(); }   pub trait Shape: Send + Sync { ... }
//
// A Rust static is visible to every thread: the interface asks its classes for Send + Sync,
// and so do the interfaces that these classes hold. The other interfaces do not change.
import type { ClassDecl, Program } from "../ast.js";
import { fail, type Ctx, type TypeInfo } from "./context.js";
import { moduleConstants } from "./moduleConstants.js";
import type { Ty } from "./types.js";

interface Unit { program: Program; ctx: Ctx }
const shared = new WeakSet<TypeInfo>();

export const isSharedInterface = (info: TypeInfo): boolean => shared.has(info);

/** Once every module is analyzed, and before any is written. */
export function shareInterfaces(units: Unit[]): void {
  const classes = units.flatMap(unit => unit.program.body.filter((s): s is ClassDecl => s.kind === "ClassDecl")
    .map(decl => ({ decl, unit, info: unit.ctx.types.get(decl.name)! })));
  const home = new Map<TypeInfo, Unit>();
  for (const unit of units) for (const s of unit.program.body)
    if ("name" in s && unit.ctx.types.has(s.name as string)) home.set(unit.ctx.types.get(s.name as string)!, unit);
  const seen = new Set<TypeInfo>();
  const visit = (t: Ty, ctx: Ctx, pos: number): void => {
    t.args.forEach(a => visit(a, ctx, pos));
    const info = ctx.types.get(t.name);
    if (!info || seen.has(info)) return;
    seen.add(info);
    const inside = home.get(info)?.ctx ?? ctx;
    if (t.trait && !t.closed) {
      shared.add(info);
      for (const { decl, unit, info: cls } of classes) {
        if (!cls.traits.has(t.name) || unit.ctx.types.get(t.name) !== info) continue;
        if (decl.typeParams) fail(`a module constant holds a value of ${t.name}, which the generic class ${decl.name} implements`, pos,
          "give the constant the type of its class, or create the value in a function");
        visit({ name: decl.name, args: [] }, unit.ctx, pos);
      }
    }
    for (const f of info.fields.values()) visit(f.ty, inside, pos);
    for (const v of info.unionInfo?.variants.values() ?? []) for (const f of v.fields.values()) visit(f.ty, inside, pos);
  };
  for (const { ctx } of units) for (const c of moduleConstants(ctx).values())
    if (c.decl && !c.literal && !c.computed) visit(c.ty, ctx, c.decl.pos);
}
