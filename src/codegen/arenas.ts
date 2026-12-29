import type { CallExpr, MemberExpr, NewExpr } from "../ast.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { checkFieldValue, emitExpr, emitOwned, inferType } from "./expr.js";
import { isCopy, isInt, isKnown, renderType, resolveType, ty, UNIT, type Ty } from "./types.js";

const size = ty("usize");
export function arenaType(e: NewExpr, ctx: Ctx): Ty {
  if (e.typeArgs?.length !== 1 || e.args.length !== 1) fail("expected new Arena<T>(capacity)", e.pos);
  const item = resolveType(e.typeArgs[0]!, ctx.types);
  if (!isCopy(item)) fail("Arena requires Copy elements", e.pos);
  return ty("RustTsArena", item);
}

export function leakSig(e: CallExpr, ctx: Ctx): FnSig {
  const a = e.args[0];
  if (!a || e.args.length !== 1 || (e.typeArgs && e.typeArgs.length !== 1))
    fail("expected leakStatic<T>(value)", e.pos);
  const item = e.typeArgs ? resolveType(e.typeArgs[0]!, ctx.types) : inferType(a, ctx);
  if (!isKnown(item) || !isCopy(item)) fail("leakStatic requires a Copy value", a.pos);
  return { params: [{ name: "value", ty: item }], ret: ty("$StaticRef", item) };
}

function indexCode(e: NewExpr | CallExpr, ctx: Ctx): string {
  const a = e.args[0]!;
  if (!isInt(inferType(a, ctx)) || (a.kind === "UnaryExpr" && a.op === "-"))
    fail("arena capacity or index must be a non-negative integer", a.pos);
  return `<usize as core::convert::TryFrom<_>>::try_from(${emitExpr(a, ctx)}).expect("invalid arena index or capacity")`;
}

export function emitArena(e: NewExpr, ctx: Ctx): string {
  const t = arenaType(e, ctx);
  return `RustTsArena::<${renderType(t.args[0]!, ctx.uses)}>::new(${indexCode(e, ctx)})`;
}

export function arenaMethod(t: Ty, c: MemberExpr): FnSig | undefined {
  const item = t.args[0]!;
  if (t.name === "$StaticRef") {
    if (c.property === "read") return { params: [], ret: item };
    fail("StaticRef only supports read()", c.pos);
  }
  if (t.name !== "RustTsArena") return;
  switch (c.property) {
    case "alloc": return { params: [{ name: "value", ty: item, mode: "owned" }], ret: size };
    case "read": return { params: [{ name: "index", ty: size }], ret: item };
    case "len": return { params: [], ret: size };
    case "reset": return { params: [], ret: UNIT };
    default: fail("unknown Arena method " + c.property, c.pos);
  }
}

export function emitArenaMethod(e: CallExpr, c: MemberExpr, t: Ty, ctx: Ctx): string {
  const sig = arenaMethod(t, c)!;
  if (e.typeArgs || e.awaited || e.args.length !== sig.params.length) fail("invalid arguments to " + c.property, e.pos);
  const obj = emitExpr(c.object, ctx);
  if (t.name === "$StaticRef") return `(*(${obj}))`;
  if (c.property === "read") return `(${obj}).items[${indexCode(e, ctx)}]`;
  if (c.property === "len") return `(${obj}).items.len()`;
  if (c.property === "reset") return `(${obj}).items.clear()`;
  const a = e.args[0]!;
  checkFieldValue(a, t.args[0]!, "arena element", ctx);
  return `(${obj}).alloc(${emitOwned(a, ctx, t.args[0]!)})`;
}

export const arenaRuntime = `
pub struct RustTsArena<T> {
    items: Vec<T>,
    limit: usize,
}
#[allow(dead_code)]
impl<T> RustTsArena<T> {
    fn new(limit: usize) -> Self {
        Self { items: Vec::with_capacity(limit), limit }
    }
    fn alloc(&mut self, value: T) -> usize {
        let index = self.items.len();
        assert!(index < self.limit, "arena capacity exhausted");
        self.items.push(value);
        index
    }
}`;
