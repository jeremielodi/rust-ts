import type { CallExpr, Expr, LetDecl, MemberExpr, NewExpr } from "../ast.js";
import { fail, rustName, type Ctx, type ParamInfo } from "./context.js";
import { integer } from "../patternInteger.js";
import { ATOM, emitExpr, emitOwned, inferType, wrap } from "./expr.js";
import { bigIntBits, fromBits } from "./bigInts.js";
import { catches, propagate } from "./errors.js";
import { BIGINT, isBytes, isFloat, isInt, ty, UNIT, type Ty } from "./types.js";

export const DATA_VIEW = ty("DataView");

/** `checked`: the bounds are tested afterwards, with the number as it is written. */
function index(e: Expr, ctx: Ctx, checked = false): string {
  if (!isInt(inferType(e, ctx))) fail("expected an integer byte offset or length", e.pos);
  if (e.kind === "UnaryExpr" && e.op === "-" && e.operand.kind === "Literal" && Number(e.operand.value) > 0)
    fail("negative byte offset or length", e.pos);
  const code = emitExpr(e, ctx);
  if (checked) return e.kind === "Literal" ? code + "usize" : code;
  return e.kind === "Literal" ? code + "usize"
    : `<usize as std::convert::TryFrom<_>>::try_from(${code}).expect("invalid byte offset or length")`;
}

/** Typed integer stores discard the high bits. Rust's float-to-int cast
 * saturates, so reduce floating inputs before converting them. */
export function binaryValue(arg: Expr, name: string, ctx: Ctx): string {
  const t = inferType(arg, ctx);
  if (!isInt(t) && !isFloat(t)) fail("binary write requires a number", arg.pos);
  const value = emitExpr(arg, ctx);
  if (isFloat(t) && !name.startsWith("f"))
    return `(((${value}) as f64 % ${2 ** Number(name.slice(1))}.0) as i64) as ${name}`;
  const negative = arg.kind === "UnaryExpr" && arg.op === "-";
  const literal = negative ? arg.operand : arg;
  if (literal.kind === "Literal" && isInt(t) && !name.startsWith("f")) {
    const n = integer(literal) * (negative ? -1n : 1n);
    const bits = Number(name.slice(1));
    return String(name.startsWith("u") ? BigInt.asUintN(bits, n) : BigInt.asIntN(bits, n)) + name;
  }
  return t.name === name ? value : `(${value}) as ${name}`;
}

export function emitUint8Array(e: NewExpr, ctx: Ctx): string {
  if (e.className === "ArrayBuffer" && (e.args.length !== 1 || !isInt(inferType(e.args[0]!, ctx)))) fail("expected new ArrayBuffer(length)", e.pos);
  if (e.typeArgs || e.args.length > 1) fail("expected new Uint8Array(length or values)", e.pos);
  const arg = e.args[0];
  if (!arg || (arg.kind === "ArrayExpr" && !arg.items.length)) return "Vec::<u8>::new()";
  if (arg.kind === "ArrayExpr" && !arg.items.some(i => i.value.kind === "SpreadExpr"))
    return "vec![" + arg.items.map(i => binaryValue(i.value, "u8", ctx)).join(", ") + "]";
  const t = inferType(arg, ctx);
  if (isInt(t)) return `vec![0u8; ${index(arg, ctx)}]`;
  // new Uint8Array(buffer) shares the bytes in JavaScript: here the array takes them.
  if (t.buffer) {
    if (arg.kind !== "Identifier" || ctx.reused.has(arg)) fail("the Uint8Array and its ArrayBuffer share their bytes: only one of them can be used", arg.pos, "create the Uint8Array first, and read the buffer through bytes.buffer");
    return emitOwned(arg, ctx, t);
  }
  if (isBytes(t)) return wrap(arg, ctx, ATOM) + ".to_vec()";
  if (t.name === "Vec" && t.args[0] && isInt(t.args[0]))
    return wrap(arg, ctx, ATOM) + ".iter().map(|&n| n as u8).collect::<Vec<u8>>()";
  return fail("Uint8Array expects an integer length or an integer array", arg.pos);
}

export function dataViewSource(e: Expr | undefined, ctx: Ctx) {
  if (e?.kind !== "NewExpr" || e.className !== "DataView" || !ctx.unbound("DataView")) return;
  const buffer = e.args[0];
  // new DataView(buffer), with const buffer = new ArrayBuffer(16).
  if (buffer?.kind === "Identifier" && ctx.lookup(buffer.name)?.ty.buffer) return buffer;
  if (buffer?.kind !== "MemberExpr" || buffer.property !== "buffer" || buffer.object.kind !== "Identifier")
    return fail("expected new DataView(bytes.buffer, offset?, length?)", e.pos);
  return buffer.object;
}

/** `new DataView(part.buffer, part.byteOffset, part.byteLength)`: the view of the subarray itself. */
function partOffset(args: Expr[], name: string): { start: string } | undefined {
  const reads = (e: Expr | undefined, property: string) => e?.kind === "MemberExpr" && e.property === property && e.object.kind === "Identifier" && e.object.name === name;
  return args.length === 3 && reads(args[1], "byteOffset") && reads(args[2], "byteLength") ? { start: "0usize" } : undefined;
}

/** The parameter `view: DataView` → `view: &[u8]`, or `&mut [u8]` when the function writes. */
export function viewParam(name: string, param: ParamInfo, ctx: Ctx): string {
  const mode = param.mode === "mut" ? "mut" : "ref";
  ctx.declare(name, { rustName: rustName(name), ty: DATA_VIEW, mutable: false, mode, decl: param });
  return `${rustName(name)}: ${mode === "mut" ? "&mut " : "&"}[u8]`;
}

export function emitDataViewLet(s: LetDecl, declared: Ty | undefined, ctx: Ctx): string | undefined {
  const e = s.init;
  const root = dataViewSource(e, ctx);
  if (!root || e?.kind !== "NewExpr") return;
  const source = ctx.lookup(root.name);
  const part = source?.sliceView ? partOffset(e.args, root.name) : undefined;
  if (!source?.ty.typedBytes || (source.sliceView && !part))
    return fail("DataView needs the buffer of a Uint8Array, before subarray slicing", root.pos);
  if (e.typeArgs || e.args.length > 3 || (declared && declared.name !== DATA_VIEW.name))
    fail("expected new DataView(bytes.buffer, offset?, length?)", e.pos);
  const writable = ctx.mutated.has(s);
  if (writable && source.mode === "ref") fail("a writable DataView requires a mutable buffer", root.pos);
  const [, offset, length] = e.args;
  const tested = !part && catches(e, ctx);
  const start = part ? part.start : offset ? index(offset, ctx, tested) : "0usize";
  const size = !part && length ? index(length, ctx, tested) : undefined;
  const name = rustName(s.name);
  const off = ctx.freshName("_byte_offset", [name]);
  const borrow = writable ? "&mut " : "&";
  const bytes = source.rustName;
  ctx.declare(s.name, { rustName: name, ty: DATA_VIEW, mutable: false, mode: writable ? "mut" : "ref", decl: s, byteOffset: part ? undefined : off });
  // Evaluate arguments before borrowing. Two slices avoid overflow in offset + length.
  if (part) return `let ${name}: ${borrow}[u8] = ${borrow}${bytes}[..];`;
  if (tested) return `let (${name}, ${off}): (${borrow}[u8], usize) = {
    let (start, end) = ${propagate(`crate::rust_ts_try_view(${bytes}.len(), ${start}, ${size ? `Some(${size})` : "None::<usize>"})`, e, ctx)};
    (${borrow}${bytes}[start..end], start)
};`;
  return `let (${name}, ${off}): (${borrow}[u8], usize) = {
    let (start, ${size ? "size, " : ""}bytes) = (${start}, ${size ? size + ", " : ""}${borrow}${bytes}[..]);
    (${borrow}bytes[start..]${size ? "[..size]" : ""}, start)
};`;
}

const formats = new Map([
  ["Int8", "i8"], ["Uint8", "u8"], ["Int16", "i16"], ["Uint16", "u16"],
  ["Int32", "i32"], ["Uint32", "u32"], ["Float32", "f32"], ["Float64", "f64"],
  ["BigInt64", "i64"], ["BigUint64", "u64"],
]);

export function dataViewMethod(c: MemberExpr) {
  const write = c.property.startsWith("set");
  const name = formats.get(c.property.slice(3));
  if (!name || (!write && !c.property.startsWith("get"))) return fail("unsupported DataView method " + c.property, c.pos);
  return { name, write, width: Number(name.slice(1)) / 8, big: c.property.slice(3).startsWith("Big"), ret: write ? UNIT : c.property.slice(3).startsWith("Big") ? BIGINT : ty(name) };
}

export function emitDataViewCall(e: CallExpr, c: MemberExpr, ctx: Ctx): string {
  const { name, write, width, big } = dataViewMethod(c);
  const view = c.object.kind === "Identifier" && ctx.lookup(c.object.name);
  if (!view || view.ty !== DATA_VIEW) return fail("DataView methods need a local view", c.pos);
  const min = write ? 2 : 1;
  if (e.args.length < min || e.args.length > min + (width === 1 ? 0 : 1))
    fail("invalid arguments to DataView." + c.property, e.pos);
  const tested = catches(e, ctx), offset = index(e.args[0]!, ctx, tested);
  const flag = e.args[min];
  if (flag && inferType(flag, ctx).name !== "bool") fail("littleEndian must be a boolean", flag.pos);
  const endian = (little: string, big: string) => !flag || flag.kind === "Literal"
    ? flag?.value ? little : big : `if ${emitExpr(flag, ctx)} { ${little} } else { ${big} }`;
  const at = ctx.freshName("_at");
  const val = ctx.freshName("_value", [at]);
  const bytes = `${view.rustName}[${at}..][..${width}]`;
  const test = tested ? ` let ${at} = ${propagate(`crate::rust_ts_try_offset(${view.rustName}.len(), ${at}, ${width})`, e, ctx)};` : "";
  if (write) {
    const cast = big ? bigIntBits(e.args[1]!, name, ctx) : binaryValue(e.args[1]!, name, ctx);
    const raw = endian(val + ".to_le_bytes()", val + ".to_be_bytes()");
    return `{ let ${at} = ${offset}; let ${val}: ${name} = ${cast}; let ${val} = ${raw};${test} ${bytes}.copy_from_slice(&${val}); }`;
  }
  const raw = `<[u8; ${width}] as std::convert::TryFrom<&[u8]>>::try_from(&${bytes}).unwrap()`;
  const read = endian(name + "::from_le_bytes(" + raw + ")", name + "::from_be_bytes(" + raw + ")");
  if (tested) return `{ let ${at} = ${propagate(`crate::rust_ts_try_offset(${view.rustName}.len(), ${offset}, ${width})`, e, ctx)}; ${big ? fromBits(read) : read} }`;
  return `{ let ${at} = ${offset}; ${big ? fromBits(read) : read} }`;
}
