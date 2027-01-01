// The rows and the columns of a worksheet that move, and the names of its cells, with the API of exceljs
// (excelMoves.ts):
//
//   sheet.insertRow(2, [line.name, line.price], "i");   →  sheet.insert_row(2, crate::RustTsRowData::of(&[...]), "i")
//   sheet.spliceRows(2, 1);                             →  sheet.splice_rows(2, 1, vec![])
//   sheet.insertRows(2, lines.map(l => [l.name]));      →  sheet.insert_rows(2, lines.iter().map(...).collect(), "n")
//   book.definedNames.add("Sales!$B$2:$B$9", "prices"); →  book.add_name("Sales!$B$2:$B$9", "prices")
import type { ArrowExpr, CallExpr, Expr } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { checkFieldValue, emitExpr } from "./expr.js";
import { BOOL, ty } from "./types.js";

/** The values of one row. It is the result of a call that only rust-ts writes: sheet["row:data"](values). */
export const ROW_DATA = ty("crate::RustTsRowData");
export const ROW_CALL = "row:data";

/** What excel.ts gives for the arguments. */
export interface MoveArgs {
  text(e: Expr, what: string): string;
  integer(e: Expr, what: string): string;
  /** The values of a row, as a RustTsRowData; `keys`: they can have the keys of the columns. */
  row(e: Expr, keys: boolean): string;
  fallible(method: string): string;
  receiver: string;
}

const STYLES = ["n", "i", "i+", "o", "o+"];

/** The list of the rows becomes a list of their values: `lines.map(l => [l.name])`, or `...rows`. */
export function lowerRowLists(e: CallExpr, sheet: Expr): void {
  const name = e.callee.kind === "MemberExpr" ? e.callee.property : "";
  const data = (value: Expr): Expr => ({ kind: "CallExpr", callee: { kind: "MemberExpr", object: structuredClone(sheet), property: ROW_CALL, pos: value.pos }, args: [value], pos: value.pos });
  const list = (rows: Expr): Expr => {
    const arrow = rows.kind === "CallExpr" && rows.callee.kind === "MemberExpr" && rows.callee.property === "map" && rows.args.length === 1 ? rows.args[0] : undefined;
    if (arrow?.kind === "ArrowExpr" && !arrow.async && arrow.body.kind !== "Block") {
      if (!isData(arrow.body)) arrow.body = data(arrow.body);
      return rows;
    }
    const pos = rows.pos, item: ArrowExpr = { kind: "ArrowExpr", params: [{ name: "values", pos }], body: data({ kind: "Identifier", name: "values", pos }), pos } as ArrowExpr;
    return { kind: "CallExpr", callee: { kind: "MemberExpr", object: rows, property: "map", pos }, args: [item], pos };
  };
  const table = name === "addTable" && e.args[0]?.kind === "ObjectExpr" ? e.args[0].fields.find(f => f.name === "rows") : undefined;
  if (table && table.value.kind !== "ArrayExpr" && !lowered.has(table.value)) lowered.add(table.value = list(table.value));
  if (name === "insertRows" && e.args[1] && e.args[1].kind !== "ArrayExpr" && !lowered.has(e.args[1])) lowered.add(e.args[1] = list(e.args[1]));
  if (name === "spliceRows" || name === "spliceColumns") e.args.forEach((a, i) => { if (a.kind === "SpreadExpr") lowered.add(e.args[i] = list(a.value)); });
}
const lowered = new WeakSet<object>();
const isData = (e: Expr): boolean => e.kind === "CallExpr" && e.callee.kind === "MemberExpr" && e.callee.property === ROW_CALL;

/** Undefined: the call is not one of these. */
export function emitExcelMove(e: CallExpr, name: string, args: MoveArgs, ctx: Ctx): string | undefined {
  const [a, b, c] = e.args, count = e.args.length;
  const takes = (least: number, most: number, usage: string): void => { if (count < least || count > most) fail(`wrong number of arguments for ${name.replace("names:", "definedNames.")}`, e.pos, usage); };
  const line = (x: Expr, what: string): string => args.integer(x, what);
  const style = (x: Expr | undefined): string => {
    if (x?.kind === "Literal" && !STYLES.includes(String(x.value))) fail(`\`${x.value}\` is not a style of a new row`, x.pos, '"i" copies the row above, "o" the row below, and "i+" or "o+" their empty cells too');
    return x ? args.text(x, "the style of a new row") : '"n"';
  };
  ctx.features.add("excelParts");
  if (name.startsWith("names:")) {
    takes(2, 2, `book.definedNames.${name.slice(6)}("Sales!$B$2:$B$9", "prices")`);
    return args.fallible(`${name.slice(6)}_name(${args.text(a!, "the place of a name")}, ${args.text(b!, "a name")})`);
  }
  switch (name) {
    case "addName": case "removeName":
      takes(1, 1, `cell.${name}("total")`);
      return `${args.receiver}.${name === "addName" ? "add_name" : "remove_name"}(${args.text(a!, "a name")})`;
    case "removeAllNames": takes(0, 0, "cell.removeAllNames()"); return `${args.receiver}.remove_all_names()`;
  }
  ctx.features.add("excelMoves");
  const rows = (list: Expr[], keys: boolean): string => rowsOf(list, keys, args, ctx);
  switch (name) {
    case ROW_CALL: return args.row(a!, true);
    case "insertRow":
      takes(2, 3, "sheet.insertRow(2, [line.name, line.price])");
      return args.fallible(`insert_row(${line(a!, "the number of a row")}, ${args.row(b!, true)}, ${style(c)})`);
    case "insertRows": {
      takes(2, 3, "sheet.insertRows(2, lines.map(l => [l.name, l.price]))");
      return args.fallible(`insert_rows(${line(a!, "the number of a row")}, ${rowList(b!, args, ctx, true)}, ${style(c)})`);
    }
    case "spliceRows": case "spliceColumns": {
      const row = name === "spliceRows", what = row ? "row" : "column";
      if (count < 2) fail(`${name} takes the first ${what} and the count to remove`, e.pos, `sheet.${name}(2, 1)`);
      return args.fallible(`${row ? "splice_rows" : "splice_columns"}(${line(a!, `the number of a ${what}`)}, ${line(b!, `a number of ${what}s`)}, ${rows(e.args.slice(2), row)})`);
    }
    case "duplicateRow":
      takes(2, 3, "sheet.duplicateRow(2, 3, true)");
      if (c) checkFieldValue(c, BOOL, "insert", ctx);
      return args.fallible(`duplicate_row(${line(a!, "the number of a row")}, ${line(b!, "the number of copies")}, ${c ? emitExpr(c, ctx, BOOL) : "false"})`);
  }
  return undefined;
}

/** Each row, or a list of them. */
function rowsOf(list: Expr[], keys: boolean, args: Pick<MoveArgs, "row">, ctx: Ctx): string {
  const parts: string[] = [];
  let run: string[] = [];
  const end = (): void => { if (run.length) parts.push(`vec![${run.join(", ")}]`); run = []; };
  for (const x of list) {
    if (!lowered.has(x)) { run.push(args.row(x, keys)); continue; }
    end();
    parts.push(emitExpr(x, ctx));
  }
  end();
  return parts.length === 0 ? "Vec::new()" : parts.length === 1 ? parts[0]! : `[${parts.join(", ")}].concat()`;
}

/** The rows that an array holds, or a list of rows. */
export const rowList = (rows: Expr, args: Pick<MoveArgs, "row">, ctx: Ctx, keys = false): string => rows.kind !== "ArrayExpr" ? emitExpr(rows, ctx)
  : rowsOf(rows.items.map(i => i.value.kind === "SpreadExpr" ? fail("give one list of rows", i.value.pos, "sheet.insertRows(2, rows)") : i.value), keys, args, ctx);

/** addRow(values, style): the style can only come from the row above. */
export function rowStyle(style: Expr, args: Pick<MoveArgs, "text">, ctx: Ctx): string {
  if (style.kind === "Literal" && !["n", "i", "i+"].includes(String(style.value))) fail(`\`${style.value}\` is not a style of addRow`, style.pos, '"i" copies the row above, and "i+" its empty cells too');
  ctx.features.add("excelParts").add("excelMoves");
  return `.inherit(${args.text(style, "the style of a new row")})`;
}
