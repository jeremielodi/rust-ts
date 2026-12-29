import { X86_64 as SSE } from "rust:std/arch/x86_64";

// SAFETY: x86-64 includes SSE. The assembly uses only initialized u32 registers.
unsafe(() => {
  const a: f32x4 = f32x4.of(1, 2, 3, 4);
  const b = f32x4.splat(2);
  const portable = a.mul(b).add(b);
  const native = SSE.addPs(SSE.mulPs(a, b), b);
  console.log(portable.lane(0), portable.lane(1), portable.lane(2), portable.lane(3));
  console.log(native.lane(0), native.lane(1), native.lane(2), native.lane(3));
  const delta = SSE.subPs(native, portable).sub(f32x4.splat(0.5));
  console.log(delta.lane(2));
  console.log(asmU32("add", 4294967295, 1));
});
