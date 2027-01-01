// The tables of a worksheet, with the API of exceljs (excelTables.ts):
//
//   const table = sheet.addTable({ name: "Sales", ref: "A1", columns: [...], rows: [...] });
//       →  sheet.add_table(serde_json::json!({ "name": "Sales", ... }), vec![crate::RustTsRowData::of(&[...]), ...])
//   table.addRow(["Tea", 3]);   →  table.add_row(crate::RustTsRowData::of(&[...]), None)
//   table.commit();             →  table.commit()
import type { CallExpr, Expr } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { checkFieldValue, emitExpr } from "./expr.js";
import { rowList, type MoveArgs } from "./excelMoveCalls.js";
import { BOOL } from "./types.js";

export interface TableArgs extends MoveArgs {
  /** The options of addTable without its rows, as a JSON value. */
  options(e: Expr): string;
  isPlace(text: string): boolean;
}

const SHOWN = ["showFirstColumn", "showLastColumn", "showRowStripes", "showColumnStripes"];
const FUNCTIONS = ["none", "average", "countNums", "count", "max", "min", "stdDev", "var", "sum", "custom"];
const USAGE = 'sheet.addTable({ name: "Sales", ref: "A1", columns: [{ name: "Product" }, { name: "Price" }], rows: [["Tea", 2.5]] })';
const literal = (e: Expr | undefined): string | undefined => e?.kind === "Literal" && typeof e.value === "string" ? e.value : undefined;

/** Undefined: the call is not one of a table. */
export function emitExcelTable(e: CallExpr, kind: string, name: string, args: TableArgs, ctx: Ctx): string | undefined {
  const [a, b] = e.args, count = e.args.length, { receiver } = args;
  const takes = (least: number, most: number, usage: string): void => { if (count < least || count > most) fail(`wrong number of arguments for ${name}`, e.pos, usage); };
  if (kind === "sheet" && !["addTable", "getTable", "removeTable"].includes(name) || kind !== "sheet" && kind !== "table") return undefined;
  ctx.features.add("excelParts").add("excelMoves").add("excelTables");
  switch (name) {
    case "addTable": return addTable(e, args, ctx);
    case "getTable": takes(1, 1, 'sheet.getTable("Sales")'); return `${receiver}.table(${args.text(a!, "the name of a table")})`;
    case "removeTable": takes(1, 1, 'sheet.removeTable("Sales")'); return `${receiver}.remove_table(${args.text(a!, "the name of a table")})`;
    case "addRow":
      takes(1, 2, 'table.addRow(["Tea", 2.5])');
      return `${receiver}.add_row(${args.row(a!, false)}, ${b ? `Some(${args.integer(b, "the place of a row")})` : "None"})`;
    case "removeRows":
      takes(1, 2, "table.removeRows(0, 2)");
      return `${receiver}.remove_rows(${args.integer(a!, "the place of a row")}, ${b ? args.integer(b, "a number of rows") : "1"})`;
    case "commit": takes(0, 0, "table.commit()"); return `${receiver}.commit()`;
  }
  const property = name.slice(4), shown = SHOWN.indexOf(property);
  if (name.startsWith("get:"))
    return shown >= 0 ? `${receiver}.shown(${shown})` : `${receiver}.${property === "ref" ? "place" : property === "headerRow" ? "header_row" : property === "totalsRow" ? "totals_row" : property}()`;
  if (property === "ref") return args.fallible(`set_place(${args.text(a!, "ref")})`);
  checkFieldValue(a!, BOOL, `\`${property}\``, ctx);
  const value = emitExpr(a!, ctx, BOOL);
  return shown >= 0 ? `${receiver}.set_shown(${shown}, ${value})` : `${receiver}.${property === "headerRow" ? "set_header_row" : "set_totals_row"}(${value})`;
}

function addTable(e: CallExpr, args: TableArgs, ctx: Ctx): string {
  const [table] = e.args;
  if (table?.kind !== "ObjectExpr" || e.args.length !== 1) return fail("the table is written in the call", table?.pos ?? e.pos, USAGE);
  const fields = new Map(table.fields.map(f => [f.name, f.value]));
  for (const name of ["name", "ref", "columns", "rows"]) if (!fields.has(name)) fail(`a table has the field ${name}`, table.pos, USAGE);
  for (const field of ["name", "displayName"]) {
    const name = literal(fields.get(field));
    if (name !== undefined && (!/^[\p{L}_\\][\p{L}\p{N}_.\\]{0,254}$/u.test(name) || /^([A-Za-z]{1,3}\d+|[RrCc]|[Rr]\d+[Cc]\d+)$/.test(name)))
      fail(`Excel refuses the name of table \`${name}\``, fields.get(field)!.pos, "letters, digits and _, without space, and not the address of a cell");
  }
  const ref = literal(fields.get("ref"));
  if (ref !== undefined && !args.isPlace(ref)) fail(`\`${ref}\` is not the address of a cell`, fields.get("ref")!.pos, 'ref: "A1", the first cell of the table');
  const columns = fields.get("columns")!;
  if (columns.kind === "ArrayExpr") for (const { value } of columns.items) if (value.kind === "ObjectExpr") {
    const given = value.fields.find(f => f.name === "totalsRowFunction"), kind = literal(given?.value);
    if (!value.fields.some(f => f.name === "name")) fail("a column of a table has a name", value.pos, '{ name: "Price" }');
    if (kind !== undefined && !FUNCTIONS.includes(kind)) fail(`\`${kind}\` is not a function of the totals row`, given!.pos, "functions: " + FUNCTIONS.join(", "));
  }
  const options = { ...table, fields: table.fields.filter(f => f.name !== "rows") };
  return args.fallible(`add_table(${args.options(options)}, ${rowList(fields.get("rows")!, args, ctx)})`);
}
