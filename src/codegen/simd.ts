import type { CallExpr, MemberExpr } from "../ast.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { emitExpr, inferType } from "./expr.js";
import { isNumeric, STRING, ty, type Ty } from "./types.js";

const vector = ty("wide::f32x4"), float = ty("f32"), word = ty("u32");
const operators = new Map([["add", "Add::add"], ["sub", "Sub::sub"], ["mul", "Mul::mul"]]);
const intrinsics = new Map([["addPs", "_mm_add_ps"], ["subPs", "_mm_sub_ps"], ["mulPs", "_mm_mul_ps"]]);
const instructions = new Map([["add", "add"], ["sub", "sub"], ["xor", "xor"]]);
function signature(ret: Ty, ...args: Ty[]): FnSig {
  return { ret, params: args.map((t, i) => ({ name: "arg" + i, ty: t })) };
}

export function simdCall(e: CallExpr, ctx: Ctx): FnSig | undefined {
  const c = e.callee;
  if (c.kind === "Identifier" && c.name === "asmU32" && ctx.unbound(c.name))
    return signature(word, STRING, word, word);
  if (c.kind !== "MemberExpr" || c.object.kind !== "Identifier") return;
  const name = c.object.name;
  if (name === "f32x4" && ctx.unbound(name)) {
    if (c.property === "of") return signature(vector, float, float, float, float);
    if (c.property === "splat") return signature(vector, float);
    fail("expected f32x4.of or f32x4.splat", e.pos);
  }
  if (!ctx.lookup(name) && ctx.types.get(name)?.nativeType?.name === "$X86_64") {
    if (ctx.typeOnly.has(name)) fail("import X86_64 as a value", c.pos);
    if (!intrinsics.has(c.property)) fail("unsupported x86_64 intrinsic", c.pos);
    return signature(vector, vector, vector);
  }
}

function check(e: CallExpr, sig: FnSig, ctx: Ctx): void {
  if (!ctx.unsafeBlock) fail("SIMD and asmU32 require an explicit unsafe block", e.pos);
  if (e.typeArgs || e.awaited || e.args.length !== sig.params.length)
    fail("expected " + sig.params.length + " arguments to SIMD or asmU32 operation", e.pos);
}

function x86(code: string): string {
  return `{ #[cfg(not(target_arch = "x86_64"))] compile_error!("operation requires x86_64"); #[cfg(target_arch = "x86_64")] { ${code} } }`;
}

export function emitSimd(e: CallExpr, sig: FnSig, ctx: Ctx): string {
  check(e, sig, ctx);
  const c = e.callee;
  if (c.kind === "Identifier") {
    const op = e.args[0]!;
    const instruction = op.kind === "Literal" && op.litKind === "string" && instructions.get(String(op.value));
    if (!instruction) fail('asmU32 expects "add", "sub" or "xor"', op.pos);
    const values = e.args.slice(1).map(a => {
      if (a.kind === "Literal" && typeof a.value === "number" && Number.isInteger(a.value) && a.value >= 0 && a.value <= 4294967295)
        return String(a.value) + "u32";
      if (inferType(a, ctx).name !== "u32") fail("asmU32 operands must be u32", a.pos);
      return emitExpr(a, ctx);
    });
    // Evaluate both arguments before introducing any local register bindings.
    return x86(`let (mut lhs, rhs) = (${values.join(", ")});
        std::arch::asm!("${instruction} {0:e}, {1:e}", inout(reg) lhs, in(reg) rhs, options(nomem, nostack, pure));
        lhs`);
  }
  if (c.kind !== "MemberExpr") fail("invalid SIMD operation", e.pos);
  ctx.features.add("wide");
  const intrinsic = intrinsics.get(c.property);
  if (intrinsic) {
    const inputs = e.args.map(a => {
      if (inferType(a, ctx).name !== vector.name) fail("intrinsic requires f32x4 inputs", a.pos);
      return emitExpr(a, ctx);
    });
    return x86(`let (lhs, rhs) = (${inputs.join(", ")});
        use std::arch::x86_64::{_mm_loadu_ps, _mm_storeu_ps, ${intrinsic}};
        let mut out = [0.0f32; 4];
        // SAFETY: SSE is baseline on x86_64. Each unaligned access covers exactly four live floats.
        let a = _mm_loadu_ps(lhs.to_array().as_ptr());
        let b = _mm_loadu_ps(rhs.to_array().as_ptr());
        _mm_storeu_ps(out.as_mut_ptr(), ${intrinsic}(a, b));
        wide::f32x4::new(out)`);
  }
  const lanes = e.args.map(a => {
    if (!isNumeric(inferType(a, ctx))) fail("expected a numeric SIMD lane", a.pos);
    return "(" + emitExpr(a, ctx) + ") as f32";
  });
  return c.property === "splat" ? `wide::f32x4::splat(${lanes[0]})` : `wide::f32x4::new([${lanes.join(", ")}])`;
}

export function vectorMethod(name: string, pos: number): FnSig {
  if (name === "lane") return signature(float, word);
  if (operators.has(name)) return signature(vector, vector);
  fail("unknown f32x4 method " + name, pos);
}

export function emitVectorMethod(e: CallExpr, c: MemberExpr, ctx: Ctx): string {
  check(e, vectorMethod(c.property, c.pos), ctx);
  const a = e.args[0]!;
  const obj = emitExpr(c.object, ctx);
  if (c.property === "lane") {
    if (a.kind !== "Literal" || typeof a.value !== "number" || ![0, 1, 2, 3].includes(a.value))
      fail("lane index must be a literal from 0 to 3", a.pos);
    return `(${obj}).to_array()[${a.value}]`;
  }
  if (inferType(a, ctx).name !== vector.name) fail("expected f32x4 operand", a.pos);
  return `std::ops::${operators.get(c.property)}(${obj}, ${emitExpr(a, ctx)})`;
}
