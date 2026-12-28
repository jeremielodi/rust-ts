import type { CallExpr, Expr, MemberExpr } from "../ast.js";
import { fail, snakeCase, type Ctx } from "./context.js";
import { checkFieldValue, emitExpr, emitOwned, inferType } from "./expr.js";
import { BOOL, I32, isInt, ty, type Ty } from "./types.js";

const u32 = ty("u32");
const counts = new Set(["countOnes", "countZeros", "leadingZeros", "trailingZeros", "leadingOnes", "trailingOnes"]);
const unary = new Set(["reverseBits", "swapBytes", "toLe", "toBe"]);
const conversions = new Set(["fromLeBytes", "fromBeBytes", "fromNeBytes"]);
const bytes = new Set(["toLeBytes", "toBeBytes", "toNeBytes"]);
const arithmetic = /^(wrapping|checked|saturating|overflowing)(Add|Sub|Mul|Div|Rem|DivEuclid|RemEuclid|Pow|Shl|Shr|Neg|Abs)$/;

function owner(c: MemberExpr, ctx: Ctx): Ty | undefined {
  if (c.object.kind !== "Identifier" || !ctx.unbound(c.object.name)) return;
  const name = c.object.name;
  const t = name === "int" ? I32 : name === "long" ? ty("i64") : name === "short" ? ty("i16") : name === "byte" ? ty("u8") : ty(name);
  return isInt(t) ? t : undefined;
}

export function integerConstant(c: MemberExpr, ctx: Ctx) {
  if (!["MIN", "MAX", "BITS"].includes(c.property)) return;
  const t = owner(c, ctx);
  if (t) return { type: c.property === "BITS" ? u32 : t, code: t.name + "::" + c.property };
}

function byteArray(t: Ty): Ty {
  const size = t.name.endsWith("size") ? "std::mem::size_of::<usize>()" : String(Number(t.name.slice(1)) / 8);
  return { ...ty("Vec", ty("u8")), size: ty(size) };
}

export function integerMethod(c: MemberExpr, t: Ty, ctx: Ctx) {
  const name = c.property;
  if (conversions.has(name)) {
    const target = owner(c, ctx);
    if (target) return { ret: target, arg: byteArray(target), static: true };
  }
  if (!isInt(t)) return;
  if (counts.has(name)) return { ret: u32 };
  if (unary.has(name)) return { ret: t };
  if (bytes.has(name)) return { ret: byteArray(t) };
  if (name === "rotateLeft" || name === "rotateRight" || name === "pow") return { ret: t, arg: u32 };
  if (["isPowerOfTwo", "nextPowerOfTwo", "checkedNextPowerOfTwo"].includes(name)) {
    if (!t.name.startsWith("u")) fail(name + " requires an unsigned integer", c.pos);
    return { ret: name === "isPowerOfTwo" ? BOOL : name === "nextPowerOfTwo" ? t : ty("Option", t) };
  }
  const match = arithmetic.exec(name);
  if (!match) return;
  const [, mode, op] = match;
  if (mode === "saturating" && ["Rem", "DivEuclid", "RemEuclid", "Shl", "Shr"].includes(op!))
    fail(name + " is not a Rust integer operation", c.pos);
  if (t.name.startsWith("u") && (op === "Abs" || (op === "Neg" && mode === "saturating")))
    fail(name + " requires a signed integer", c.pos);
  const ret = mode === "checked" ? ty("Option", t) : mode === "overflowing" ? ty("Tuple", t, BOOL) : t;
  if (op === "Neg" || op === "Abs") return { ret };
  return { ret, arg: op === "Pow" || op === "Shl" || op === "Shr" ? u32 : t };
}

export function emitIntegerMethod(e: CallExpr, c: MemberExpr, t: Ty, ctx: Ctx): string | undefined {
  const spec = integerMethod(c, t, ctx);
  if (!spec) return;
  const name = c.property;
  if (e.typeArgs || e.awaited || e.args.length !== (spec.arg ? 1 : 0))
    fail(name + (spec.arg ? " expects one argument" : " expects no arguments"), e.pos);
  const method = snakeCase(name);
  const arg = e.args[0];
  if (spec.static && arg) {
    const expected = byteArray(spec.ret);
    // For pointer-sized integers rustc checks the length against the build target.
    if (arg.kind === "ArrayExpr" && spec.ret.name.endsWith("size")) expected.size = ty(String(arg.items.length));
    checkFieldValue(arg, expected, name, ctx);
    return `${spec.ret.name}::${method}(${emitOwned(arg, ctx, expected)})`;
  }
  let value = "";
  if (spec.arg && arg) {
    if (/Sh[lr]$|^rotate|[pP]ow$/.test(name)) {
      const count = inferType(arg, ctx);
      if (!isInt(count)) fail(name + " requires an integer count", arg.pos);
      value = count.name === "u32" ? emitExpr(arg, ctx) : `(${emitExpr(arg, ctx)}) as u32`;
    } else {
      checkFieldValue(arg, spec.arg, name, ctx);
      value = emitExpr(arg, ctx, spec.arg);
    }
  }
  // The qualified form also resolves an unannotated binding like const n = 1.
  const recv = emitExpr(c.object, ctx, t);
  return `${t.name}::${method}(${recv}${arg ? ", " + value : ""})`;
}

export const shifts = new Set(["<<", ">>", ">>>"]);

export function shiftCode(left: string, t: Ty, op: string, right: string): string {
  // Rust's wrapping shifts mask the distance by the width of the left operand.
  const logical = op === ">>>" && t.name.startsWith("i");
  const width = logical ? "u" + t.name.slice(1) : t.name;
  const base = logical ? `(${left}) as ${width}` : left;
  const shifted = `${width}::wrapping_${op === "<<" ? "shl" : "shr"}(${base}, (${right}) as u32)`;
  return logical ? `${shifted} as ${t.name}` : shifted;
}

export function emitShift(left: Expr, op: string, right: Expr, t: Ty, ctx: Ctx): string {
  return shiftCode(emitExpr(left, ctx, t), t, op, emitExpr(right, ctx));
}
