// P8-1a: local views. `xs.subarray(a, b)` is a slice of a local array (`&[T]`, or `&mut [T]`
// when it is written to), and `const part = s.slice(a, b)` borrows its text at the last use
// of `s` (a `Cow<str>` that owns a copy only when a bound splits a surrogate pair).
import type { CallExpr, LetDecl, MemberExpr } from "../ast.js";
import { fail, mutators, rustName, type Ctx } from "./context.js";
import { emitSlice, emitStringOperation } from "./expr.js";
import { isString, renderType, type Ty } from "./types.js";
import { varOf } from "./unions.js";

/** The text between two UTF-16 indices, borrowed when both fall on character boundaries. */
export function textView(recv: string, start: string, end: string): string {
  return `{
    let (text, start, end): (&str, _, _) = (&${recv}, ${start}, ${end});
    let len = text.encode_utf16().count() as i128;
    let bound = |i: i128| if i < 0 { (len + i).max(0) as usize } else { i.min(len) as usize };
    let from = bound(start);
    let to = bound(end).max(from);
    let offset = |index: usize| {
        let mut units = 0;
        for (byte, ch) in text.char_indices() {
            if units == index { return Some(byte); }
            units += ch.len_utf16();
            if units > index { return None; }
        }
        Some(text.len())
    };
    match (offset(from), offset(to)) {
        (Some(a), Some(b)) => std::borrow::Cow::Borrowed(&text[a..b]),
        _ => std::borrow::Cow::Owned(char::decode_utf16(text.encode_utf16().skip(from).take(to - from))
            .map(|ch| ch.unwrap_or(char::REPLACEMENT_CHARACTER)).collect::<String>()),
    }
}`;
}

/** A writable view of an array, between two indices (negative ones count from the end). */
export function mutableSlice(recv: string, bounds: string[]): string {
  return `{
    let (start, end, values) = (${bounds[0] ?? "0i64"}, ${bounds[1] ?? "i64::MAX"}, &mut ${recv}[..]);
    let len = values.len();
    let bound = |i: i64| if i < 0 { len.saturating_sub(i.unsigned_abs() as usize) } else { len.min(i as usize) };
    let from = bound(start);
    &mut values[from..bound(end).max(from)]
}`;
}

/** `xs.subarray(a, b)` as a value (a copy), and the fixed length of a view; undefined otherwise. */
export function emitSubarrayCall(e: CallExpr, c: MemberExpr, recv: string, item: Ty, ctx: Ctx): string | undefined {
  if (c.property === "subarray") return emitSlice(e, recv, item, ctx);
  if (varOf(c.object, ctx)?.sliceView && mutators.has(c.property) && !["sort", "reverse", "fill", "copyWithin"].includes(c.property))
    fail("a subarray has a fixed length", c.pos);
  return undefined;
}

/** `const part = s.slice(a, b)` at the last use of `s`, and `let view = xs.subarray(a, b)`. */
export function emitViewLet(s: LetDecl, declared: Ty | undefined, ctx: Ctx): string | undefined {
  const init = s.init;
  if (init?.kind !== "CallExpr" || init.callee.kind !== "MemberExpr" || init.callee.object.kind !== "Identifier") return undefined;
  const object = init.callee.object;
  if (!s.mutable && (!declared || isString(declared)) && init.callee.property === "slice" && !ctx.reused.has(object)) {
    const source = ctx.lookup(object.name);
    if (source && isString(source.ty)) {
      const code = emitStringOperation(init, "slice", source.rustName, ctx, true);
      const rn = rustName(s.name);
      ctx.declare(s.name, { rustName: rn, ty: source.ty, mutable: false, decl: s, mode: "ref" });
      return `let ${rn}: &str = &${code};`;
    }
  }
  if (init.callee.property === "subarray") {
    const source = ctx.lookup(object.name);
    if (source?.ty.name === "Vec") {
      if (declared && renderType(declared) !== renderType(source.ty))
        fail("incompatible subarray type", s.pos);
      const mutable = ctx.mutated.has(s);
      if (mutable && (!s.mutable || !source.mutable || source.mode === "ref"))
        fail("a writable subarray needs a mutable source and binding", s.pos);
      const item = source.ty.args[0]!;
      const code = emitSlice(init, source.rustName, item, ctx, mutable ? "mut" : true);
      const rn = rustName(s.name);
      ctx.declare(s.name, { rustName: rn, ty: source.ty, mutable, decl: s, mode: mutable ? "mut" : "ref", sliceView: true });
      return `let ${rn}: &${mutable ? "mut " : ""}[${renderType(item, ctx.uses)}] = ${code};`;
    }
  }
  return undefined;
}
