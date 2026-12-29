import type { CallExpr } from "../ast.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { emitExpr, inferType } from "./expr.js";
import { isInt, isString, STRING, ty, type Ty } from "./types.js";

const file = ty("std::fs::File");
const mapping = ty("memmap2::Mmap");
export const openFileSig: FnSig = { params: [{ name: "path", ty: STRING, mode: "ref" }], ret: file };

export function emitOpenFile(e: CallExpr, ctx: Ctx): string {
  const path = e.args[0];
  if (e.typeArgs || e.args.length !== 1 || !path || !isString(inferType(path, ctx)))
    fail("expected openReadOnly(path: string)", e.pos);
  return `std::fs::File::open(&(${emitExpr(path, ctx)})).expect("cannot open file for reading")`;
}

export function fileMethod(t: Ty, name: string, pos: number): FnSig | undefined {
  if (t.name === file.name) {
    if (name === "descriptor") return { params: [], ret: ty("usize") };
    if (name === "size") return { params: [], ret: ty("u64") };
    if (name === "mapReadOnly") return { params: [], ret: mapping };
    fail("unknown ReadOnlyFile method " + name, pos);
  }
  if (t.name === mapping.name) {
    if (name === "byteLength") return { params: [], ret: ty("usize") };
    if (name === "byteAt") return { params: [{ name: "index", ty: ty("usize") }], ret: ty("u8") };
    fail("unknown MappedBytes method " + name, pos);
  }
}

export function emitFileMethod(e: CallExpr, t: Ty, ctx: Ctx): string | undefined {
  const c = e.callee;
  if (c.kind !== "MemberExpr") return;
  const sig = fileMethod(t, c.property, e.pos);
  if (!sig) return;
  if (e.args.length !== sig.params.length || e.typeArgs || e.awaited)
    fail("invalid arguments to " + c.property, e.pos);
  const obj = emitExpr(c.object, ctx);
  switch (c.property) {
    case "descriptor":
      if (c.object.kind !== "Identifier") fail("descriptor requires a named file that stays open", e.pos);
      ctx.uses.add(descriptor);
      return `rust_ts_descriptor(&${obj})`;
    case "size": return `(${obj}).metadata().expect("cannot read file metadata").len()`;
    case "mapReadOnly":
      if (!ctx.unsafeBlock) fail("mapReadOnly requires an explicit unsafe block", e.pos);
      ctx.features.add("mmap");
      return `memmap2::Mmap::map(&${obj} as &std::fs::File).expect("cannot map file")`;
    case "byteLength": return `(${obj}).len()`;
    case "byteAt": {
      const index = e.args[0]!;
      if (!isInt(inferType(index, ctx))) fail("byteAt requires an integer index", index.pos);
      return `(${obj})[<usize as std::convert::TryFrom<_>>::try_from(${emitExpr(index, ctx)}).expect("invalid byte index")]`;
    }
  }
}

// Borrow the OS identifier. Ownership and closing stay with File.
const descriptor = `
fn rust_ts_descriptor(file: &std::fs::File) -> usize {
    #[cfg(unix)]
    { std::os::unix::io::AsRawFd::as_raw_fd(file) as usize }
    #[cfg(windows)]
    { std::os::windows::io::AsRawHandle::as_raw_handle(file) as usize }
}`;
