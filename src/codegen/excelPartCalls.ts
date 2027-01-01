// The notes, the images and the protection of a worksheet, with the API of exceljs (excelParts.ts):
//
//   cell.note = "To check";                                      →  cell.set_note("To check")
//   const logo = book.addImage({ filename, extension: "png" });  →  book.add_image("png", crate::rust_ts_fs_bytes(&filename)...)
//   sheet.addImage(logo, "B2:D6");                               →  sheet.add_image(logo, "B2:D6")
//   await sheet.protect("secret", { sort: true });               →  sheet.protect(Some("secret"), ...)
import type { CallExpr, Expr } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { catches, propagate } from "./errors.js";
import { emitOwned, inferType } from "./expr.js";
import { isBytes, isString, renderType } from "./types.js";

/** What excel.ts gives for the arguments. */
export interface PartArgs {
  text(e: Expr, what: string): string;
  integer(e: Expr, what: string): string;
  /** An option object of the sheet: "image" or "protection". */
  options(e: Expr, of: "image" | "protection"): string;
  /** The method, or its try_ form in a try of the program. */
  fallible(method: string): string;
  isRange(text: string): boolean;
  receiver: string;
}

const IMAGE = 'book.addImage({ filename: "logo.png", extension: "png" })', PLACE = '"B2:D6", { tl: { col: 1, row: 1 }, br: { col: 4, row: 6 } } or { tl: { col: 1, row: 1 }, ext: { width: 120, height: 60 } }';
const PROTECT = 'await sheet.protect("secret", { formatCells: true });';
const literal = (e: Expr | undefined): string | undefined => e?.kind === "Literal" && typeof e.value === "string" ? e.value : undefined;

/** Undefined: the call is not one of a part. */
export function emitExcelPart(e: CallExpr, kind: string, name: string, args: PartArgs, ctx: Ctx): string | undefined {
  const [a, b] = e.args, count = e.args.length;
  const takes = (least: number, most: number, usage: string): void => { if (count < least || count > most) fail(`wrong number of arguments for ${name}`, e.pos, usage); };
  ctx.features.add("excelParts");
  switch (name) {
    case "addImage":
      if (kind === "book") return bookImage(e, args, ctx);
      takes(2, 2, `sheet.addImage(logo, ${PLACE})`);
      checkPlace(b!, args);
      return args.fallible(`add_image(${args.integer(a!, "an image of the workbook")}, ${args.options(b!, "image")})`);
    case "addBackgroundImage":
      takes(1, 1, "sheet.addBackgroundImage(logo)");
      return args.fallible(`add_background_image(${args.integer(a!, "an image of the workbook")})`);
    case "protect": {
      takes(0, 2, PROTECT);
      if (!(e as { ready?: boolean }).ready) fail("await sheet.protect(...)", e.pos, PROTECT);
      ctx.features.add("excelProtect").add("base64");
      const none = !a || a.kind === "Identifier" && a.name === "None", missing = !none && inferType(a, ctx).name === "Option";
      if (missing) fail("the password can be undefined", a.pos, 'password ?? "", which gives no password');
      return `${args.receiver}.protect(${none ? "None" : `Some(${args.text(a, "the password")})`}, ${b ? args.options(b, "protection") : "serde_json::Value::Null"})`;
    }
    case "unprotect": takes(0, 0, "sheet.unprotect()"); return `${args.receiver}.unprotect()`;
  }
  return undefined;
}

/** { buffer }, { filename } or { base64 }, with the extension. */
function bookImage(e: CallExpr, args: PartArgs, ctx: Ctx): string {
  const [image] = e.args;
  if (image?.kind !== "ObjectExpr" || e.args.length !== 1) return fail("the image is written in the call", image?.pos ?? e.pos, IMAGE);
  const fields = new Map(image.fields.map(f => [f.name, f.value]));
  for (const f of image.fields) if (!["extension", "buffer", "filename", "base64"].includes(f.name)) fail(`the option ${f.name} of addImage is not supported`, f.pos, "supported: extension, buffer, filename, base64");
  const extension = fields.get("extension"), sources = ["buffer", "filename", "base64"].filter(n => fields.has(n));
  if (!extension) return fail("an image has an extension", image.pos, IMAGE);
  if (literal(extension) !== undefined && !["png", "jpeg", "gif"].includes(literal(extension)!)) fail(`an image is a png, a jpeg or a gif, not ${literal(extension)}`, extension.pos, 'extension: "png"');
  if (sources.length !== 1) fail("an image comes from one of buffer, filename and base64", image.pos, IMAGE);
  const source = fields.get(sources[0]!)!, kind = args.text(extension, "the extension of an image");
  if (sources[0] === "buffer") {
    const t = inferType(source, ctx);
    if (!isBytes(t)) fail(`the buffer of an image is a Buffer, not \`${renderType(t)}\``, source.pos, "req.file.buffer, or readFileSync(path)");
    return `${args.receiver}.add_image(${kind}, ${emitOwned(source, ctx)})`;
  }
  if (sources[0] === "base64") {
    ctx.features.add("base64");
    return `${args.receiver}.add_image(${kind}, crate::rust_ts_from_base64(crate::rust_ts_image_text(${args.text(source, "base64")})))`;
  }
  const file = `crate::rust_ts_fs_bytes(${args.text(source, "filename")})`;
  return `${args.receiver}.add_image(${kind}, ${catches(e, ctx) ? propagate(file, e, ctx) : file + ".unwrap_or_else(|error| error.uncaught())"})`;
}

function checkPlace(place: Expr, args: PartArgs): void {
  const range = literal(place);
  if (range !== undefined && !args.isRange(range)) fail(`\`${range}\` is not a range of cells`, place.pos, PLACE);
  if (place.kind !== "ObjectExpr") return;
  const names = place.fields.map(f => f.name);
  if (!names.includes("tl") || names.includes("br") === names.includes("ext")) fail("an image has its first corner, and its second one or its size", place.pos, PLACE);
  for (const f of place.fields) if (["tl", "br"].includes(f.name) && f.value.kind === "ObjectExpr" && !["col", "nativeCol"].some(n => (f.value as typeof place).fields.some(x => x.name === n)))
    fail(`${f.name} has a column and a row, from 0`, f.pos, PLACE);
}

/** Can the call throw? */
export const excelPartFails = (e: CallExpr, kind: string): boolean =>
  kind === "sheet" || e.args[0]?.kind === "ObjectExpr" && e.args[0].fields.some(f => f.name === "filename");

/** `cell.note = ...`: a text, the note of another cell, or { texts, margins, protection, editAs }. */
export function emitNote(value: Expr, options: (e: Expr) => string, cell: (e: Expr) => string, ctx: Ctx): string {
  ctx.features.add("excelParts");
  if (value.kind === "ObjectExpr" || value.kind === "ObjectSpreadExpr") return `set_comment(${options(value)})`;
  const t = inferType(value, ctx);
  if (t.name === "serde_json::Value") return `set_comment(${options(value)})`;
  if (value.kind === "Identifier" && value.name === "None" || !isString(t) && t.name !== "crate::RustTsCellValue") fail(`a note is a text, not \`${renderType(t)}\``, value.pos, 'cell.note = "To check", or { texts: [{ text, font }] }');
  return `set_note(${cell(value)})`;
}
