// Excel workbooks, with the API of exceljs:
//
//   import ExcelJS from "exceljs";
//   const book = new ExcelJS.Workbook();               →  crate::RustTsWorkbook::new()
//   const sheet = book.addWorksheet("Sales");          →  book.add_worksheet(Some("Sales"), None)
//   sheet.addRow([line.name, line.price]);             →  sheet.add_row(&[&line.name, &line.price])
//   sheet.getRow(1).font = { bold: true };             →  sheet.row(1).set_font(serde_json::json!({ "bold": true }))
//   await book.xlsx.writeFile("sales.xlsx");           →  crate::rust_ts_fs_write("sales.xlsx", book.write_buffer())
//
// A workbook, a sheet, a row, a column and a cell are handles on one model, as the objects of exceljs: a
// change through one of them is seen by the others, and a constant can be changed. Before the ownership of
// a node is known, a read or a write of their properties becomes a call ("get:number", "set:font"), and
// eachRow a loop. The runtime is in excelRuntime.ts.
import type { Stmt, ArrowExpr, AssignExpr, CallExpr, Expr, ExprStmt, ImportDecl, MemberExpr, NewExpr, ObjectExpr, Program } from "../ast.js";
import type { Features } from "../cargo.js";
import { EXCEL_FILE, fail, type Ctx, type FnSig, type ParamInfo } from "./context.js";
import { catches, propagate } from "./errors.js";
import { UNARY, ATOM, checkFieldValue, emitExpr, emitOwned, inferType, jsonReference, rustStringLiteral, wrap } from "./expr.js";
import { ROW_CALL, ROW_DATA, emitExcelMove, lowerRowLists, rowStyle, type MoveArgs } from "./excelMoveCalls.js";
import { emitExcelPart, emitNote, excelPartFails } from "./excelPartCalls.js";
import { emitExcelTable } from "./excelTableCalls.js";
import { emitExcelChart } from "./excelChartCalls.js";
import { emitExcelPivot } from "./excelPivotCalls.js";
import { excelText } from "./excelRuntime.js";
import { EXCEL_NULL, VALUE_CALLS, lowerCellValue, narrowCellIf, narrowCellLoop, refuseNull } from "./excelValues.js";
import { forEachNode } from "./lending.js";
import { BOOL, BYTES, CELL_VALUE, DATE, EXCEL_BOOK, EXCEL_CELL, EXCEL_COLUMN, EXCEL_ROW, EXCEL_SHEET, EXCEL_TABLE, F64, I32, RECORD, STRING, UNIT, isBigInt, isBytes, isInt, isKnown, isNumeric, isString, renderType, ty, type Ty } from "./types.js";

type Node = Record<string, unknown> & { kind: string; pos: number };
type Kind = "book" | "sheet" | "row" | "column" | "cell" | "value" | "table";
const KINDS = new Map<string, Kind>([[EXCEL_BOOK.name, "book"], [EXCEL_SHEET.name, "sheet"], [EXCEL_ROW.name, "row"], [EXCEL_COLUMN.name, "column"], [EXCEL_CELL.name, "cell"], [CELL_VALUE.name, "value"], [EXCEL_TABLE.name, "table"]]);
const NAMES: Record<Kind, string> = { book: "a workbook", sheet: "a worksheet", row: "a row", column: "a column", cell: "a cell", value: "the value of a cell", table: "a table" };

const HANDLE_TYPES: Record<string, string> = { Workbook: "xl:book", Table: "xl:table", Worksheet: "xl:sheet", Row: "xl:row", Column: "xl:column", Cell: "xl:cell", CellValue: "xl:value", CellFormulaValue: "xl:value", CellHyperlinkValue: "xl:value", CellRichTextValue: "xl:value", CellErrorValue: "xl:value", Buffer: "Buffer" };
/** The option objects of exceljs: JSON values. */
const OPTION_TYPES = new Set(["Font", "Fill", "FillPattern", "FillGradientAngle", "FillGradientPath", "Borders", "Border", "Alignment", "Protection", "Style", "Color", "Margins",
  "PageSetup", "HeaderFooter", "WorksheetView", "WorkbookView", "WorksheetProperties", "AddWorksheetOptions", "DataValidation", "ConditionalFormattingOptions", "ConditionalFormattingRule", "RichText", "Comment", "CommentMargins", "CommentProtection", "WorksheetProtection", "TableColumnProperties", "TableStyleProperties"]);

// ---------- the options of exceljs ----------

/** The fields of an option object; `true`: a value that is given as it is. */
interface Shape { [name: string]: Shape | [Shape] | true }
const all = (...names: string[]): Shape => Object.fromEntries(names.map(n => [n, true as const]));
const COLOR = all("argb", "theme", "tint", "indexed");
const FONT: Shape = { ...all("name", "size", "family", "scheme", "charset", "bold", "italic", "underline", "vertAlign", "strike", "outline"), color: COLOR };
const FILL: Shape = { ...all("type", "pattern", "gradient", "degree"), fgColor: COLOR, bgColor: COLOR, center: all("left", "right", "top", "bottom"), stops: [{ position: true, color: COLOR }] };
const EDGE: Shape = { style: true, color: COLOR };
const BORDER: Shape = { top: EDGE, left: EDGE, bottom: EDGE, right: EDGE, diagonal: { ...EDGE, up: true, down: true }, color: COLOR };
const ALIGNMENT = all("horizontal", "vertical", "wrapText", "shrinkToFit", "indent", "readingOrder", "textRotation");
const PROTECTION = all("locked", "hidden");
const STYLE: Shape = { numFmt: true, font: FONT, alignment: ALIGNMENT, border: BORDER, fill: FILL, protection: PROTECTION };
const COLUMN: Shape = { ...all("header", "key", "width", "hidden", "outlineLevel"), style: STYLE };
const PAGE: Shape = { ...all("orientation", "horizontalDpi", "verticalDpi", "fitToPage", "fitToWidth", "fitToHeight", "scale", "pageOrder", "blackAndWhite", "draft", "cellComments", "errors",
  "paperSize", "showRowColHeaders", "showGridLines", "firstPageNumber", "horizontalCentered", "verticalCentered", "printArea", "printTitlesRow", "printTitlesColumn"), margins: all("left", "right", "top", "bottom", "header", "footer") };
const HEADER_FOOTER = all("differentFirst", "differentOddEven", "oddHeader", "oddFooter", "evenHeader", "evenFooter", "firstHeader", "firstFooter");
const PROPERTIES: Shape = { ...all("outlineLevelCol", "outlineLevelRow", "defaultRowHeight", "defaultColWidth", "dyDescent"), tabColor: COLOR, outlineProperties: all("summaryBelow", "summaryRight") };
const SHEET_VIEW = all("state", "style", "rightToLeft", "activeCell", "showRuler", "showRowColHeaders", "showGridLines", "zoomScale", "zoomScaleNormal", "xSplit", "ySplit", "topLeftCell", "activePane", "tabSelected");
const BOOK_VIEW = all("x", "y", "width", "height", "firstSheet", "activeTab", "visibility");
const SHEET: Shape = { properties: PROPERTIES, pageSetup: PAGE, headerFooter: HEADER_FOOTER, views: [SHEET_VIEW], state: true };
const VALIDATION = all("type", "formulae", "allowBlank", "operator", "error", "errorTitle", "errorStyle", "prompt", "promptTitle", "showErrorMessage", "showInputMessage");
const RULE: Shape = { ...all("type", "priority", "operator", "formulae", "text", "timePeriod", "rank", "percent", "bottom", "aboveAverage", "iconSet", "reverse", "showValue"), cfvo: [all("type", "value")], color: COLOR, style: STYLE };
const FORMAT: Shape = { ref: true, rules: [RULE] };
const NOTE: Shape = { texts: [{ text: true, font: FONT }], margins: all("insetmode", "inset"), protection: all("locked", "lockText"), editAs: true };
const TABLE: Shape = { ...all("name", "displayName", "ref", "headerRow", "totalsRow"), style: all("theme", "showFirstColumn", "showLastColumn", "showRowStripes", "showColumnStripes"),
  columns: [{ ...all("name", "filterButton", "totalsRowLabel", "totalsRowFunction", "totalsRowFormula", "totalsRowResult"), style: STYLE }] };
const CHART: Shape = { ...all("type", "title", "categories", "range", "stacked", "legend", "labels", "categoryTitle", "valueTitle"), series: [{ ...all("name", "values", "categories"), color: COLOR }] };
const PIVOT: Shape = { ...all("name", "rows", "columns", "filters", "at"), values: [all("field", "metric", "name", "numFmt")] };
const ANCHOR = all("col", "row", "nativeCol", "nativeColOff", "nativeRow", "nativeRowOff");
const IMAGE_PLACE: Shape = { tl: ANCHOR, br: ANCHOR, ext: all("width", "height"), editAs: true, hyperlinks: all("hyperlink", "tooltip") };
const SHEET_PROTECTION = all("objects", "scenarios", "selectLockedCells", "selectUnlockedCells", "formatCells", "formatColumns", "formatRows", "insertColumns", "insertRows", "insertHyperlinks", "deleteColumns", "deleteRows", "sort", "autoFilter", "pivotTables", "spinCount");
const FILTER: Shape = { from: all("row", "column"), to: all("row", "column") };

/** An option that the runtime does not write is an error, not a silence. */
function checkShape(e: Expr, shape: Shape | [Shape] | true, what: string): void {
  if (shape === true) return;
  if (e.kind === "ArrayExpr") {
    const item = Array.isArray(shape) ? shape[0] : shape;
    for (const i of e.items) checkShape(i.value, item, what);
    return;
  }
  const parts = e.kind === "ObjectExpr" ? e.fields : e.kind === "ObjectSpreadExpr" ? e.parts.filter((p): p is ObjectExpr["fields"][number] => !("spread" in p)) : [];
  const fields = Array.isArray(shape) ? shape[0] : shape;
  for (const f of parts) {
    if (!Object.hasOwn(fields, f.name)) fail(`the option ${f.name} of ${what} is not supported`, f.pos, "supported: " + Object.keys(fields).join(", "));
    checkShape(f.value, fields[f.name]!, f.name);
  }
}

// ---------- the members of the handles ----------

const optional = (t: Ty): Ty => ty("Option", t);
const list = (t: Ty): Ty => ty("Vec", t);

/** A style is read as a JSON value, to be given to another cell. */
const JSON_VALUE = ty("serde_json::Value");
const STYLE_READS: Record<string, Ty> = { numFmt: optional(STRING), font: JSON_VALUE, alignment: JSON_VALUE, border: JSON_VALUE, fill: JSON_VALUE, protection: JSON_VALUE, style: JSON_VALUE };
/** The properties that need the reader (excelReader.ts). */
const READER = new Set([...Object.keys(STYLE_READS), "value", "text", "formula", "result", "hyperlink", "type", "effectiveType", "values", "note"]);

/** Undefined when there is none: the value of a cell is null. */
const MAYBE_VALUE: Ty = { ...CELL_VALUE, absent: true };

const TABLE_FLAGS: Record<string, Ty> = Object.fromEntries(["headerRow", "totalsRow", "showFirstColumn", "showLastColumn", "showRowStripes", "showColumnStripes"].map(n => [n, BOOL]));

/** The properties that are read: their type, and the method when its name is another one. */
const READS: Record<Kind, Record<string, Ty>> = {
  book: { worksheets: list(EXCEL_SHEET) },
  sheet: { id: I32, name: STRING, state: STRING, rowCount: I32, actualRowCount: I32, columnCount: I32, actualColumnCount: I32, hasMerges: BOOL, lastRow: optional(EXCEL_ROW), columns: list(EXCEL_COLUMN) },
  row: { number: I32, cellCount: I32, actualCellCount: I32, hasValues: BOOL, height: optional(F64), hidden: BOOL, outlineLevel: I32, values: list(CELL_VALUE), ...STYLE_READS },
  column: { number: I32, letter: STRING, key: optional(STRING), width: optional(F64), hidden: BOOL, outlineLevel: I32, values: list(CELL_VALUE), ...STYLE_READS },
  cell: { address: STRING, isMerged: BOOL, value: CELL_VALUE, text: STRING, formula: optional(STRING), result: MAYBE_VALUE, hyperlink: optional(STRING), type: I32, effectiveType: I32, names: list(STRING), note: MAYBE_VALUE, ...STYLE_READS },
  // (cell.value as ExcelJS.CellFormulaValue).formula
  value: { formula: STRING, result: MAYBE_VALUE, text: STRING, hyperlink: STRING, tooltip: optional(STRING), error: STRING },
  table: { name: STRING, ref: STRING, ...TABLE_FLAGS },
};
/** The texts of the book: its properties in the window of Excel. */
const BOOK_TEXTS = ["creator", "lastModifiedBy", "company", "manager", "title", "subject", "keywords", "category", "description", "language", "contentStatus"];
const BOOK_DATES = ["created", "modified", "lastPrinted"];
for (const name of BOOK_TEXTS) READS.book[name] = STRING;

type Write = "text" | "number" | "integer" | "flag" | "date" | "value" | "cells" | "list" | "note" | Shape | [Shape];
const STYLES: Record<string, Write> = { numFmt: "text", font: FONT, alignment: ALIGNMENT, border: BORDER, fill: FILL, protection: PROTECTION };
/** The properties that are written. A dot: an option of an object of the sheet. */
const WRITES: Record<Kind, Record<string, Write>> = {
  book: { views: [BOOK_VIEW], "properties.date1904": "flag", "calcProperties.fullCalcOnLoad": "flag",
    ...Object.fromEntries(BOOK_TEXTS.map(n => [n, "text" as const])), ...Object.fromEntries(BOOK_DATES.map(n => [n, "date" as const])) },
  sheet: { name: "text", state: "text", columns: [COLUMN], views: [SHEET_VIEW], autoFilter: FILTER, pageSetup: PAGE, headerFooter: HEADER_FOOTER,
    ...options("pageSetup", PAGE), ...options("headerFooter", HEADER_FOOTER), ...options("properties", PROPERTIES) },
  row: { height: "number", hidden: "flag", outlineLevel: "integer", values: "cells", ...STYLES },
  column: { key: "text", header: all(), width: "number", hidden: "flag", outlineLevel: "integer", values: "list", style: STYLE, ...STYLES },
  cell: { value: "value", dataValidation: VALIDATION, name: "text", note: "note", style: STYLE, ...STYLES },
  value: {},
  table: { ref: "text", ...Object.fromEntries(Object.keys(TABLE_FLAGS).map(n => [n, "flag" as const])) },
};

function options(owner: string, shape: Shape): Record<string, Write> {
  return Object.fromEntries(Object.entries(shape).map(([name, inner]) => [`${owner}.${name}`, inner === true ? all() : inner]));
}

const CALLS: Record<Kind, Record<string, Ty>> = {
  book: { addWorksheet: EXCEL_SHEET, getWorksheet: optional(EXCEL_SHEET), removeWorksheet: UNIT, writeBuffer: BYTES, writeFile: UNIT, load: EXCEL_BOOK, readFile: EXCEL_BOOK, addImage: I32, "names:add": UNIT, "names:remove": UNIT, "each:eachSheet": list(ty("Tuple", EXCEL_SHEET, I32)) },
  sheet: { getRow: EXCEL_ROW, getRows: optional(list(EXCEL_ROW)), findRow: optional(EXCEL_ROW), getColumn: EXCEL_COLUMN, getCell: EXCEL_CELL, addRow: EXCEL_ROW, mergeCells: UNIT, unMergeCells: UNIT,
    addConditionalFormatting: UNIT, addImage: UNIT, addBackgroundImage: UNIT, protect: UNIT, unprotect: UNIT, insertRow: EXCEL_ROW, insertRows: list(EXCEL_ROW), spliceRows: UNIT, spliceColumns: UNIT, duplicateRow: UNIT, addTable: EXCEL_TABLE, getTable: optional(EXCEL_TABLE), removeTable: UNIT, addChart: UNIT, addPivotTable: UNIT, [ROW_CALL]: ROW_DATA, "each:eachRow": list(ty("Tuple", EXCEL_ROW, I32)) },
  row: { getCell: EXCEL_CELL, commit: UNIT, addPageBreak: UNIT, "each:eachCell": list(ty("Tuple", EXCEL_CELL, I32)) },
  column: { "each:eachCell": list(ty("Tuple", EXCEL_CELL, I32)) },
  cell: { addName: UNIT, removeName: UNIT, removeAllNames: UNIT },
  table: { addRow: UNIT, removeRows: UNIT, commit: UNIT },
  value: Object.fromEntries(Object.entries(VALUE_CALLS).map(([name, { ret }]) => ["val:" + name, ret])),
};
const LOOPS = ["eachSheet", "eachRow", "eachCell"];
const FILE = ["writeBuffer", "writeFile", "load", "readFile"];

/** `sheet.rowCount` → row_count */
const snake = (name: string): string => name.replace(/[A-Z]/g, c => "_" + c.toLowerCase());

// ---------- before the analyses ----------

const VALUE_TYPES = ["Null", "Merge", "Number", "String", "Date", "Hyperlink", "Formula", "SharedString", "RichText", "Boolean", "Error"];

/** A module of the program imports exceljs: the modules that it imports come before it. */
const used = (ctx: Ctx): boolean => ctx.getters.has(EXCEL_FILE);

/** `import ExcelJS from "exceljs"`, and `import { Workbook, type Worksheet } from "exceljs"`. */
export function lowerExcel(program: Program, imp: ImportDecl, ctx: Ctx): void {
  ctx.getters.set(EXCEL_FILE, new Set());
  const named = new Map(imp.bindings.map(b => [b.local, b.name]));
  const member = (name: string): string | undefined => {
    const dot = name.indexOf("."), owner = named.get(dot < 0 ? name : name.slice(0, dot));
    return !owner ? undefined : owner !== "default" ? dot < 0 ? owner : undefined : dot < 0 ? undefined : name.slice(dot + 1);
  };
  for (const b of imp.bindings) if (b.name !== "default" && b.name !== "ValueType" && !Object.hasOwn(HANDLE_TYPES, b.name) && !OPTION_TYPES.has(b.name))
    fail(`${b.name} of exceljs is not supported yet`, b.pos, 'import ExcelJS from "exceljs";');
  /** ExcelJS.ValueType.Number, or ValueType.Number. */
  const valueType = (node: Node): boolean => {
    const of = node.object as Node;
    return of.kind === "MemberExpr" ? of.property === "ValueType" && (of.object as Node).kind === "Identifier" && named.get(String((of.object as Node).name)) === "default"
      : of.kind === "Identifier" && named.get(String(of.name)) === "ValueType";
  };
  const typeName = (node: Node): string | undefined => { const name = String((node.target as Node).name); return member(name) ?? name; };
  const lower = (n: { kind: string }): void => {
    const node = n as unknown as Node;
    if (node.kind === "TypeRef") {
      // Partial<ExcelJS.Font>
      const [arg] = node.args as Node[];
      if (node.name === "Partial" && arg?.kind === "TypeRef" && OPTION_TYPES.has(member(String(arg.name)) ?? "")) Object.assign(node, { name: "JsonValue", args: [] });
      const name = member(String(node.name));
      if (name) node.name = Object.hasOwn(HANDLE_TYPES, name) ? HANDLE_TYPES[name] : OPTION_TYPES.has(name) ? "JsonValue" : fail(`the type ${name} of exceljs is not supported yet`, node.pos);
    } else if (node.kind === "NewExpr" && member(String(node.className))) {
      if (member(String(node.className)) !== "Workbook") fail(`new ${node.className} is not supported`, node.pos, "new ExcelJS.Workbook()");
      node.className = "xl:book";
    } else if (node.kind === "MemberExpr" && valueType(node)) {
      const type = VALUE_TYPES.indexOf(String(node.property));
      if (type < 0) fail(`ExcelJS.ValueType.${node.property} is not supported`, node.pos, "supported: " + VALUE_TYPES.join(", "));
      replace(node as unknown as Expr, { kind: "Literal", litKind: "number", value: type, raw: String(type), pos: node.pos });
    } else if (node.kind === "Identifier" && named.has(String(node.name))) {
      fail("only new ExcelJS.Workbook() and the types of exceljs are supported", node.pos);
    } else if (node.kind === "ExprStmt" && writesReply(node.expr as unknown as Expr)) {
      // await book.xlsx.write(res);  →  res.end(await book.xlsx.writeBuffer());
      const write = node.expr as unknown as CallExpr, [res] = write.args, callee = write.callee as MemberExpr;
      node.expr = { kind: "CallExpr", callee: { kind: "MemberExpr", object: res, property: "end", pos: write.pos }, pos: write.pos,
        args: [{ ...write, callee: { ...callee, property: "writeBuffer" }, args: [] }] } as unknown as Node;
    } else if (node.kind === "CallExpr" && node.awaited && isFileCall(node as unknown as CallExpr)) {
      // The file is made in memory: the call does not wait.
      delete node.awaited;
      node.ready = true;
      // load(file as any), load(file as unknown as ExcelJS.Buffer)
      const args = node.args as Node[];
      while (args[0]?.kind === "CastExpr" && ["xl:any", "Buffer", "ArrayBuffer"].includes(typeName(args[0]) ?? "")) args[0] = args[0].value as Node;
    } else if (node.kind === "CallExpr" && (node.callee as Node).property === "addImage") {
      // { buffer: file as any, extension: "png" }, { tl: { col: 1, row: 1 } as ExcelJS.Anchor }
      const bare = (value: Node): Node => value.kind === "CastExpr" && ["xl:any", "Anchor", "Buffer", "ArrayBuffer"].includes(typeName(value) ?? "") ? bare(value.value as Node) : value;
      const args = (node.args as Node[]).map(bare);
      node.args = args;
      for (const arg of args) if (arg.kind === "ObjectExpr") for (const f of arg.fields as { value: Node }[]) f.value = bare(f.value);
    } else if (node.kind === "CallExpr" && node.awaited && (node.callee as Node).property === "protect") {
      // The hash of the password is made at once.
      delete node.awaited;
      node.ready = true;
    } else if (node.kind === "CastExpr" && (node.target as Node).name === "xl:any") {
      fail("`any` and `unknown` are only for the argument of book.xlsx.load", node.pos, "await book.xlsx.load(file as any)");
    } else if (node.kind === "CastExpr" && (node.target as Node).name === "Buffer" && ["Identifier", "CallExpr"].includes((node.value as Node).kind)) {
      // `file as Buffer`: the bytes of a file are those of a Buffer.
      replace(node as unknown as Expr, node.value as Node);
      lower(node);
    }
  };
  forEachNode(program.body, lower);
}

/** `await book.xlsx.write(res)`, which ends the reply */
const writesReply = (e: Expr): boolean => e.kind === "CallExpr" && !!e.awaited && isFileCall(e) && (e.callee as MemberExpr).property === "write" && e.args.length === 1 && e.args[0]!.kind === "Identifier";

/** `book.xlsx.writeBuffer()` */
const isFileCall = (e: CallExpr): boolean => e.callee.kind === "MemberExpr" && e.callee.object.kind === "MemberExpr" && e.callee.object.property === "xlsx" && !!e.callee.property;

/** An optional handle too: `if (row) row.height = 20;` is narrowed after the analyses. */
function handle(e: Expr, ctx: Ctx): Kind | undefined {
  const t = inferType(e, ctx);
  return KINDS.get((t.name === "Option" ? t.args[0]! : t).name);
}

function replace(e: Expr | ExprStmt, by: object): void {
  const node = e as unknown as Record<string, unknown>;
  for (const key of Object.keys(node)) delete node[key];
  Object.assign(node, by);
}

/** The value of a cell, in the forms of JavaScript (excelValues.ts). True: read the expression again. */
export function lowerCell(e: Expr, ctx: Ctx, emitted = false): boolean {
  if (emitted) refuseNull(e);
  return used(ctx) && lowerCellValue(e, ctx);
}

/** `if (typeof cell.value === "string")`: the type that the test proves, in the branches and in the statements after it. */
export function narrowCells(s: Stmt | undefined, rest: Stmt[], ctx: Ctx): void {
  if (!s || !used(ctx)) return;
  if (s.kind === "IfStmt") narrowCellIf(s, rest, ctx);
  else if (s.kind === "LoopStmt") narrowCellLoop(s, ctx);
}

/** `const v: ExcelJS.CellValue = "x"` */
export function emitCellValue(e: Expr, ctx: Ctx): string {
  need(ctx);
  ctx.features.add("excelRead");
  return `crate::RustTsCellValue::of(${cellArg(e, ctx)})`;
}

/** `row.number` becomes a call, in its place in the tree. */
export function resolveExcelRead(e: Expr, ctx: Ctx): boolean {
  if (!used(ctx) || e.kind !== "MemberExpr" || e.property.includes(":")) return false;
  const kind = handle(e.object, ctx);
  if (!kind || kind === "book" && (e.property === "xlsx" || e.property === "definedNames")) return false;
  if (!Object.hasOwn(READS[kind], e.property)) {
    if (kind === "value") fail(`the type of a cell is known when the program runs: \`${e.property}\` needs a test`, e.pos, 'const v = cell.value; if (typeof v === "string") { ... }, or cell.text');
    if (Object.hasOwn(CALLS[kind], e.property) || LOOPS.includes(e.property)) fail(`call ${e.property} directly`, e.pos);
    fail(`\`${e.property}\` of ${NAMES[kind]} cannot be read yet`, e.pos, "read: " + Object.keys(READS[kind]).join(", "));
  }
  replace(e, { kind: "CallExpr", callee: { ...e, property: "get:" + e.property }, args: [], pos: e.pos });
  return true;
}

/** `row.font = { bold: true }` becomes a call. */
export function lowerExcelWrite(e: AssignExpr, ctx: Ctx): boolean {
  const target = e.target;
  if (!used(ctx) || target.kind !== "MemberExpr") return false;
  let object = target.object, name = target.property;
  // sheet.pageSetup.orientation
  const owner = object.kind === "MemberExpr" && ["properties", "calcProperties", "pageSetup", "headerFooter"].includes(object.property) ? object : undefined;
  let kind = owner && handle(owner.object, ctx);
  if (owner && kind) [name, object] = [`${owner.property}.${name}`, owner.object];
  else kind = handle(object, ctx);
  if (!kind) return false;
  if (!Object.hasOwn(WRITES[kind], name)) fail(`\`${name}\` of ${NAMES[kind]} cannot be written${Object.hasOwn(READS[kind], name) ? "" : " yet"}`, e.pos,
    "written: " + Object.keys(WRITES[kind]).filter(n => !n.includes(".")).join(", "));
  if (e.op !== "=") fail(`write the whole value of \`${name}\``, e.pos, `${target.property} = ...`);
  replace(e, { kind: "CallExpr", callee: { ...target, object, property: "set:" + name }, args: [e.value], pos: e.pos });
  return true;
}

/** `sheet.eachRow((row, number) => { ... });` is a loop, and `sheet.addRows(list)` an addRow for each item. */
export function lowerExcelLoop(s: ExprStmt, ctx: Ctx): boolean {
  const e = s.expr;
  if (!used(ctx) || e.kind !== "CallExpr" || e.callee.kind !== "MemberExpr") return false;
  const { object, property } = e.callee;
  if (!LOOPS.includes(property) && property !== "addRows") return false;
  const kind = handle(object, ctx);
  if (!kind) return false;
  if (property === "addRows") return addRows(s, e, object, ctx);
  if (!Object.hasOwn(CALLS[kind], "each:" + property)) return false;
  const f = e.args.at(-1) as ArrowExpr | undefined, options = e.args.length === 2 ? e.args[0] : undefined;
  const usage = `${property}((${property.slice(4).toLowerCase()}, number) => { ... })`;
  if (!f || f.kind !== "ArrowExpr" || f.async || f.params.length > 2 || e.args.length > 2) return fail(`${property} takes an arrow function`, e.pos, usage);
  const empty = options?.kind === "ObjectExpr" && options.fields.length === 1 && options.fields[0]!.name === "includeEmpty" ? options.fields[0]!.value : undefined;
  if (options && (empty?.kind !== "Literal" || typeof empty.value !== "boolean")) fail(`the option of ${property} is written in the call`, options.pos, "{ includeEmpty: true }");
  const body = f.body.kind === "Block" ? f.body : { kind: "Block", body: [{ kind: "ExprStmt", expr: f.body, pos: f.pos }], pos: f.pos };
  continueAfter(body, 0);
  const read = new Set<unknown>();
  forEachNode(body, n => { if ((n as { kind?: string }).kind === "Identifier") read.add((n as unknown as { name: string }).name); });
  const [item, number] = f.params, pos = f.pos;
  const binding = (p: typeof item) => p && read.has(p.name) ? { name: p.name, pos: p.pos } : undefined;
  replace(s, { ...s, kind: "ForOfStmt", name: "", mutable: false, body, pos,
    iterable: { kind: "CallExpr", callee: { ...e.callee, property: "each:" + property }, args: empty ? [empty] : [], pos: e.pos },
    pattern: { kind: "ArrayPattern", elems: [binding(item), binding(number)], pos } });
  delete (s as unknown as Node).expr;
  return true;
}

/** `return;` in the function of eachRow goes to the next row. */
function continueAfter(node: unknown, loops: number): void {
  if (Array.isArray(node)) return node.forEach(n => continueAfter(n, loops));
  if (!node || typeof node !== "object") return;
  const n = node as Node;
  if (n.kind === "ArrowExpr" || n.kind === "FnDecl") return;
  if (n.kind === "ReturnStmt") {
    if (n.value) fail("the function of eachRow and eachCell returns nothing", n.pos, "return;");
    delete n.value;
    Object.assign(n, { kind: "LoopControl", op: "continue", ...(loops && { levels: loops }) });
    return;
  }
  const inner = loops + (n.kind === "LoopStmt" || n.kind === "ForOfStmt" ? 1 : 0);
  for (const child of Object.values(n)) continueAfter(child, inner);
}

function addRows(s: ExprStmt, e: CallExpr, sheet: Expr, ctx: Ctx): boolean {
  const [rows, style] = e.args, pos = e.pos;
  if (!rows || style) return fail("addRows takes the list of the rows", pos);
  const add = (row: Expr): ExprStmt => ({ kind: "ExprStmt", expr: { kind: "CallExpr", callee: { kind: "MemberExpr", object: structuredClone(sheet), property: "addRow", pos }, args: [row], pos }, pos } as ExprStmt);
  if (rows.kind === "ArrayExpr" && !rows.items.some(i => i.value.kind === "SpreadExpr")) {
    replace(s, { kind: "Block", body: rows.items.map(i => ({ ...add(i.value), ...(i.comments && { comments: i.comments }) })), pos });
    return true;
  }
  // sheet.addRows(lines.map(l => [l.name, l.price])): a loop over the lines.
  const arrow = rows.kind === "CallExpr" && rows.callee.kind === "MemberExpr" && rows.callee.property === "map" && rows.args.length === 1 ? rows.args[0] : undefined;
  const mapped = arrow?.kind === "ArrowExpr" && !arrow.async && arrow.params.length === 1 && arrow.params[0]!.name && !(arrow.params[0] as { pattern?: unknown }).pattern && arrow.body.kind !== "Block" ? arrow : undefined;
  const reads = mapped && readsName(mapped.body, sheet);
  if (mapped && !reads) {
    replace(s, { kind: "ForOfStmt", name: mapped.params[0]!.name, mutable: false, iterable: ((rows as CallExpr).callee as MemberExpr).object, body: { kind: "Block", body: [add(mapped.body as Expr)], pos }, pos });
    return true;
  }
  if (arrow?.kind === "ArrowExpr" && !isKnown(inferType(rows, ctx).args[0] ?? ty("_")))
    return fail("the rows of this map have no type", rows.pos, "for (const line of lines) sheet.addRow([line.name, line.price]);");
  const name = "row";
  replace(s, { kind: "ForOfStmt", name, mutable: false, iterable: rows, body: { kind: "Block", body: [add({ kind: "Identifier", name, pos })], pos }, pos });
  return true;
}

function readsName(body: unknown, sheet: Expr): boolean {
  let root = sheet, found = false;
  while (root.kind === "MemberExpr") root = root.object;
  const name = root.kind === "Identifier" ? root.name : undefined;
  forEachNode(body as never, n => { if ((n as unknown as Node).kind === "Identifier" && (n as unknown as Node).name === name) found = true; });
  return found;
}

// ---------- types ----------

export const excelNewType = (e: NewExpr): Ty | undefined => e.className === "xl:book" ? EXCEL_BOOK : undefined;

export function emitExcelNew(e: NewExpr, ctx: Ctx): string | undefined {
  if (e.className !== "xl:book") return undefined;
  if (e.args.length) fail("new ExcelJS.Workbook() takes no argument", e.pos);
  need(ctx);
  return "crate::RustTsWorkbook::new()";
}

function need(ctx: Ctx): void {
  ctx.features.add("json");
  ctx.features.add("zip");
}

interface Call { kind: Kind; receiver: Expr; name: string; ret: Ty }

function excelCall(e: Expr, ctx: Ctx): Call | undefined {
  if (!used(ctx) || e.kind !== "CallExpr" || e.callee.kind !== "MemberExpr") return undefined;
  let { object } = e.callee;
  const { property: name } = e.callee, file = isFileCall(e);
  if (file) object = (object as MemberExpr).object;
  // book.definedNames.add(place, name)
  if (object.kind === "MemberExpr" && object.property === "definedNames" && handle(object.object, ctx) === "book") {
    if (name !== "add" && name !== "remove") fail(`book.definedNames.${name} is not supported yet`, e.pos, "supported: add(place, name) and remove(place, name), and cell.names");
    e.callee.object = object.object;
    e.callee.property = "names:" + name;
    return excelCall(e, ctx);
  }
  const kind = handle(object, ctx);
  if (!kind) return undefined;
  if (kind === "value" && lowerCellValue(e, ctx)) return excelCall(e, ctx);
  if (file && kind === "book") {
    if (!FILE.includes(name)) fail(`book.xlsx.${name} is not supported yet`, e.pos, name === "write" ? "await book.xlsx.write(res); with the response of a route, or writeFile(path)" : "supported: readFile(path), load(buffer), writeFile(path) and writeBuffer()");
    if (!(e as { ready?: boolean }).ready) fail(`await book.xlsx.${name}(...)`, e.pos, name === "writeBuffer" ? "const file = await book.xlsx.writeBuffer();" : name === "load" ? "await book.xlsx.load(file);" : `await book.xlsx.${name}("sales.xlsx");`);
  } else if (FILE.includes(name)) fail(`\`${name}\` is a method of book.xlsx`, e.pos);
  if (kind === "sheet") lowerRowLists(e, object);
  if (name.startsWith("get:")) return { kind, receiver: object, name, ret: READS[kind][name.slice(4)]! };
  if (name.startsWith("set:")) return { kind, receiver: object, name, ret: UNIT };
  if (Object.hasOwn(CALLS[kind], name)) return { kind, receiver: object, name, ret: CALLS[kind][name]! };
  if (name === "addRows") return fail("the rows that addRows returns are not supported", e.pos, "call sheet.addRows(list) alone, or addRow for each item");
  if (LOOPS.includes(name) && Object.hasOwn(CALLS[kind], "each:" + name)) return fail(`call ${name} alone, in a statement`, e.pos);
  if (kind === "value") fail(`the type of a cell is known when the program runs: \`${name}\` needs a test`, e.pos, 'const v = cell.value; if (typeof v === "string") { ... }, or cell.text');
  return fail(`\`${name}\` of ${NAMES[kind]} is not supported yet`, e.pos, "supported: " + Object.keys(CALLS[kind]).filter(n => n !== ROW_CALL && !n.startsWith("names:")).map(n => n.replace("each:", "")).join(", "));
}

/** Everything is read in place: the handles change what they share. */
export function excelSig(e: CallExpr, ctx: Ctx): FnSig | undefined {
  const call = excelCall(e, ctx);
  if (!call) return undefined;
  const params = e.args.map((a): ParamInfo => ({ name: "value", ty: a.kind === "ObjectExpr" || a.kind === "ArrayExpr" || a.kind === "ObjectSpreadExpr" ? ty("_") : inferType(a, ctx), mode: "ref" }));
  return { params, ret: call.ret, receiver: "ref" } as FnSig;
}

const text = (e: Expr | undefined): string | undefined => e?.kind === "Literal" && typeof e.value === "string" ? e.value : undefined;
const isLiteral = (e: Expr): boolean => e.kind === "Literal" || e.kind === "UnaryExpr" && e.operand.kind === "Literal";
const COLUMN_LETTERS = /^[A-Z]{1,3}$/, PLACE = /^\$?[A-Z]{1,3}\$?[1-9]\d{0,6}$/;
const columnNumber = (letters: string): number => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
/** "B3", in the sheet of Excel. */
function isPlace(t: string): boolean {
  const plain = t.replaceAll("$", "");
  return PLACE.test(t) && columnNumber(/^[A-Z]+/.exec(plain)![0]) <= 16384 && Number(/\d+$/.exec(plain)![0]) <= 1048576;
}

/** "B3:C9", or one cell */
const isRange = (range: string): boolean => range.split(":").length <= 2 && range.split(":").every(isPlace);

/** Can this call throw the errors of exceljs, or those of the file system? */
export function excelFails(e: Expr, ctx: Ctx): boolean {
  const call = excelCall(e, ctx), args = (e as CallExpr).args;
  if (!call) return false;
  const near = (a: Expr | undefined, most: number): boolean => a?.kind === "Literal" && typeof a.value === "number" && a.value >= 1 && a.value <= most;
  switch (call.name) {
    case "addImage": case "addBackgroundImage": return excelPartFails(e as CallExpr, call.kind);
    case "addWorksheet": case "mergeCells": case "writeFile": case "load": case "readFile": return true;
    case "set:name": return call.kind === "sheet";
    case "get:formula": case "get:hyperlink": case "get:error": return call.kind === "value";
    case "names:add": case "names:remove": case "insertRow": case "insertRows": case "spliceRows": case "spliceColumns": case "duplicateRow": case "addTable": case "addChart": case "addPivotTable": case "set:ref": return true;
    case "getRow": return !near(args[0], 1048576);
    case "getRows": return !isLiteral(args[0]!) || !isLiteral(args[1]!);
    case "unMergeCells": return !text(args[0])?.split(":").every(isPlace);
    case "getColumn": return text(args[0]) !== undefined ? !COLUMN_LETTERS.test(text(args[0])!) : !near(args[0], 16384);
    case "getCell": return call.kind === "sheet" && args.length === 1 ? !isPlace(text(args[0]) ?? "") : text(args[0]) !== undefined ? !COLUMN_LETTERS.test(text(args[0])!)
      : !near(args.at(-1), 16384) || args.length > 1 && !near(args[0], 1048576);
    default: return !!(call.name.startsWith("val:") && VALUE_CALLS[call.name.slice(4)]!.fails);
  }
}

// ---------- calls ----------

function textArg(e: Expr, what: string, ctx: Ctx): string {
  checkFieldValue(e, STRING, what, ctx);
  return e.kind === "Literal" ? rustStringLiteral(String(e.value)) : "&" + wrap(e, ctx, UNARY);
}

function integerArg(e: Expr, what: string, ctx: Ctx, type = "i32"): string {
  const t = inferType(e, ctx);
  if (isKnown(t) && !isInt(t)) fail(`${what} is an int, not \`${renderType(t)}\``, e.pos);
  return isLiteral(e) || t.name === type ? emitExpr(e, ctx, ty(type)) : `${wrap(e, ctx, UNARY)} as ${type}`;
}

function numberArg(e: Expr, what: string, ctx: Ctx): string {
  const t = inferType(e, ctx);
  if (isKnown(t) && !isNumeric(t)) fail(`${what} is a number, not \`${renderType(t)}\``, e.pos);
  if (isLiteral(e) || !isInt(t)) return emitExpr(e, ctx, F64);
  return ["i32", "i16", "i8", "u32", "u16", "u8"].includes(t.name) ? `f64::from(${emitExpr(e, ctx)})` : `${wrap(e, ctx, UNARY)} as f64`;
}

/** An option object, as a JSON value. */
function jsonArg(e: Expr, shape: Shape | [Shape] | true, what: string, ctx: Ctx): string {
  checkShape(e, shape, what);
  if (text(e) !== undefined) return rustStringLiteral(text(e)!);
  // { ...cell.font, italic: true }: the last value of a field is kept.
  if (e.kind === "ObjectSpreadExpr" && e.parts.some(p => "spread" in p && inferType(p.spread, ctx).name === JSON_VALUE.name)) {
    ctx.features.add("excelRead");
    const parts: string[] = [];
    let run: ObjectExpr["fields"] = [];
    const end = (): void => { if (run.length) parts.push(jsonArg({ kind: "ObjectExpr", fields: run, pos: e.pos } as Expr, shape, what, ctx)); run = []; };
    for (const p of e.parts) {
      if (!("spread" in p)) { run.push(p); continue; }
      end();
      parts.push(inferType(p.spread, ctx).name === JSON_VALUE.name ? emitOwned(p.spread, ctx) : jsonArg(p.spread, true, what, ctx));
    }
    end();
    return `crate::rust_ts_options([${parts.join(", ")}])`;
  }
  return e.kind === "Identifier" && e.name === "None" ? "serde_json::Value::Null" : jsonReference(e, ctx, what).replace(/^&(?=serde_json::json!|\{)/, "");
}

const fieldsOf = (e: ObjectExpr): Map<string, Expr> => new Map(e.fields.map(f => [f.name, f.value]));

/** { formula }, { text, hyperlink }, { richText } or { error }. */
function specialCell(e: ObjectExpr, ctx: Ctx): string {
  const fields = fieldsOf(e), made = "crate::RustTsCellValue::";
  const only = (...names: string[]): void => { for (const f of e.fields) if (!names.includes(f.name)) fail(`the field ${f.name} of this cell is not supported`, f.pos, "fields: " + names.join(", ")); };
  const formula = fields.get("formula"), link = fields.get("hyperlink"), error = fields.get("error"), rich = fields.get("richText");
  if (formula) {
    only("formula", "result");
    const result = fields.get("result"), given = textArg(formula, "the formula", ctx);
    return result ? `${made}formula_with(${given}, ${cellArg(result, ctx)})` : `${made}formula(${given})`;
  }
  if (link) {
    only("text", "hyperlink", "tooltip");
    const shown = fields.get("text"), tooltip = fields.get("tooltip");
    if (!shown) fail("a link has a text", e.pos, '{ text: "Site", hyperlink: "https://example.org" }');
    return `${made}link(${textArg(shown, "the text of a link", ctx)}, ${textArg(link, "hyperlink", ctx)}, ${tooltip ? `Some(${textArg(tooltip, "tooltip", ctx)})` : "None"})`;
  }
  if (rich) {
    only("richText");
    return `${made}rich(${jsonArg(rich, [{ text: true, font: FONT }], "richText", ctx)})`;
  }
  if (error) {
    only("error");
    return `${made}error(${textArg(error, "the error", ctx)})`;
  }
  return fail("a cell holds a text, a number, a boolean or a date", e.pos, '{ formula: "SUM(A1:A3)" }, { text, hyperlink }, { richText } or { error }');
}

/** A value of a cell, borrowed: a `&dyn RustTsCellData`. */
function cellArg(e: Expr, ctx: Ctx): string {
  if (e.kind === "ObjectExpr") return "&" + specialCell(e, ctx);
  if (e.kind === "Identifier" && (e.name === "None" || e.name === EXCEL_NULL)) return "&None::<bool>";
  if (e.kind === "Literal" && e.litKind !== "bigint") return "&" + (typeof e.value === "string" ? rustStringLiteral(e.value) : emitExpr(e, ctx));
  const t = inferType(e, ctx), inner = t.name === "Option" ? t.args[0]! : t;
  // The text of a string enum, the number of the others.
  if (t.enum) return ctx.types.get(t.name)?.enumInfo?.kind === "number" ? `&(${wrap(e, ctx, UNARY)} as i32)`
    : "&" + wrap({ kind: "CallExpr", callee: { kind: "Identifier", name: "String", pos: e.pos }, args: [e], pos: e.pos }, ctx, UNARY);
  if (isBigInt(inner)) fail("a cell holds no bigint", e.pos, "Number(value), or String(value)");
  if (isKnown(inner) && !isNumeric(inner) && !isString(inner) && ![BOOL.name, DATE.name, CELL_VALUE.name].includes(inner.name))
    fail(`a cell cannot hold \`${renderType(inner)}\``, e.pos, "a text, a number, a boolean, a date, { formula }, { text, hyperlink }, { richText } or { error }");
  return "&" + wrap(e, ctx, UNARY);
}

/** The values of a row: [method, argument]. `names`: the methods for an array, for a list, and for the keys of the columns. */
function cellsArg(e: Expr, names: [string, string, string | undefined], ctx: Ctx): string {
  const [array, built, keyed] = names;
  const keys = (pairs: [string, string][]): string => {
    if (!keyed) fail("the values of a column are an array", e.pos);
    // The last value of a key is the one that JavaScript keeps.
    return `${keyed}(&[${[...new Map(pairs)].map(([name, value]) => `(${rustStringLiteral(name)}, ${value})`).join(", ")}])`;
  };
  const struct = (value: Expr): [string, string][] => {
    const t = inferType(value, ctx), info = ctx.types.get(t.name);
    if (!info || info.isClass || info.isTrait || info.unionInfo || info.enumInfo || !info.fields.size) return fail(`a row is an array or an object, not \`${renderType(t)}\``, value.pos, "sheet.addRow([line.name, line.price])");
    return [...info.fields.keys()].map(name => [name, cellArg({ kind: "MemberExpr", object: value, property: name, pos: value.pos }, ctx)]);
  };
  if (e.kind === "ArrayExpr") {
    if (!e.items.some(i => i.value.kind === "SpreadExpr")) return `${array}(&[${e.items.map(i => cellArg(i.value, ctx)).join(", ")}])`;
    // [a, ...list]: the parts, one after the other.
    const parts: string[] = [];
    let run: string[] = [];
    const end = (): void => { if (run.length) parts.push(`crate::rust_ts_cells(&[${run.join(", ")}])`); run = []; };
    for (const { value } of e.items) {
      if (value.kind !== "SpreadExpr") { run.push(cellArg(value, ctx)); continue; }
      end();
      parts.push(listCells(value.value, ctx));
    }
    end();
    return `${built}([${parts.join(", ")}].concat())`;
  }
  if (e.kind === "ObjectExpr") return keys(e.fields.map(f => [f.name, cellArg(f.value, ctx)]));
  if (e.kind === "ObjectSpreadExpr") return keys(e.parts.flatMap((p): [string, string][] => "spread" in p ? struct(p.spread) : [[p.name, cellArg(p.value, ctx)]]));
  const t = inferType(e, ctx);
  if (t.name === "Vec") return `${built}(${listCells(e, ctx)})`;
  if (t.name === "Tuple") return `${array}(&[${t.args.map((_, i) => cellArg({ kind: "IndexExpr", object: e, index: { kind: "Literal", litKind: "number", value: i, raw: String(i), pos: e.pos }, pos: e.pos }, ctx)).join(", ")}])`;
  if (t.name === RECORD) {
    if (!keyed) fail("the values of a column are an array", e.pos);
    return `${keyed}(&${wrap(e, ctx, ATOM)}.iter().collect::<Vec<_>>().iter().map(|(key, value)| (&**key, *value as &dyn crate::RustTsCellData)).collect::<Vec<_>>())`;
  }
  if (e.kind !== "Identifier" && e.kind !== "MemberExpr" && ctx.types.has(t.name)) fail("keep the row in a variable", e.pos, "const line = make(); sheet.addRow(line);");
  return keys(struct(e));
}

function listCells(e: Expr, ctx: Ctx): string {
  const item = inferType(e, ctx).args[0];
  if (inferType(e, ctx).name !== "Vec") fail("only an array is spread in a row", e.pos);
  const inner = item?.name === "Option" ? item.args[0]! : item;
  if (inner && isKnown(inner) && !isNumeric(inner) && !isString(inner) && ![BOOL.name, DATE.name, CELL_VALUE.name].includes(inner.name)) fail(`a cell cannot hold \`${renderType(inner)}\``, e.pos, "a row is an array of texts, numbers, booleans or dates");
  return `crate::rust_ts_cell_list(&${wrap(e, ctx, UNARY)})`;
}

/** The name of a column: its letters, or a key of sheet.columns. */
function rangeArg(args: Expr[], what: string, usage: string, ctx: Ctx): string {
  const [a, b] = args;
  if (args.length === 1 && a!.kind !== "ArrayExpr") {
    const range = text(a);
    if (range !== undefined && !(range.split(":").length <= 2 && range.split(":").every(isPlace))) fail(`\`${range}\` is not a range of cells`, a!.pos, usage);
    return textArg(a!, what, ctx);
  }
  if (args.length === 2) return textArg({ kind: "TemplateExpr", head: "", spans: [{ expr: a!, text: ":" }, { expr: b!, text: "" }], pos: a!.pos } as Expr, what, ctx);
  return fail(`${what} takes a range`, a?.pos ?? 0, usage);
}

function emitWrite(call: Call, value: Expr, ctx: Ctx): string {
  if (call.name === "set:name" && call.kind === "cell") ctx.features.add("excelParts");
  const { kind } = call, name = call.name.slice(4), write = WRITES[kind][name]!, what = `\`${name}\``;
  const dot = name.indexOf("."), owner = name.slice(0, Math.max(dot, 0)), option = name.slice(dot + 1);
  if (kind === "book") {
    if (write === "text") return `set_property("${name}", ${textArg(value, what, ctx)})`;
    if (write === "date") {
      checkFieldValue(value, DATE, what, ctx);
      return `set_property("${name}", &${wrap(value, ctx, ATOM)}.to_iso_string())`;
    }
  }
  if (kind === "sheet" && owner) return `${owner === "pageSetup" ? "set_page_option" : owner === "headerFooter" ? "set_header_footer_option" : "set_property"}("${option}", ${jsonArg(value, WRITES.sheet[name] as Shape, option, ctx)})`;
  const method = "set_" + snake(dot < 0 ? name : option);
  switch (write) {
    case "text": return `${method}(${textArg(value, what, ctx)})`;
    case "number": return `${method}(${numberArg(value, what, ctx)})`;
    case "integer": return `${method}(${integerArg(value, what, ctx)})`;
    case "flag": checkFieldValue(value, BOOL, what, ctx); return `${method}(${emitExpr(value, ctx, BOOL)})`;
    case "value": return `${method}(${cellArg(value, ctx).replace(/^&(?=crate::|None::|"|[\d-])/, "")})`;
    case "cells": return cellsArg(value, ["set_values", "set_cells", "set_keyed_values"], ctx);
    case "list": return cellsArg(value, ["set_values", "set_cells", undefined], ctx);
    case "note": return emitNote(value, v => jsonArg(v, NOTE, "a note", ctx), v => cellArg(v, ctx).replace(/^&(?="|crate::)/, ""), ctx);
    case "date": break;
    default: {
      return `${method}(${jsonArg(value, write, name, ctx)})`;
    }
  }
  return fail(`${what} cannot be written`, value.pos);
}

export function emitExcel(e: CallExpr, ctx: Ctx): string | undefined {
  const call = excelCall(e, ctx);
  if (!call) return undefined;
  need(ctx);
  if (inferType(call.receiver, ctx).name === "Option") fail(`${NAMES[call.kind]} can be undefined here`, e.pos, "test it first: if (row) { ... }, or row!");
  const { kind, name } = call, args = e.args, [a, b] = args, receiver = wrap(call.receiver, ctx, ATOM);
  const takes = (least: number, most: number, usage: string): void => { if (args.length < least || args.length > most) fail(`wrong number of arguments for ${name}`, e.pos, usage); };
  if (e.typeArgs) fail(`${name} takes no type arguments`, e.pos);
  /** A method that can throw has a try_ form, for a try of the program. */
  const fallible = (method: string): string => {
    if (!excelFails(e, ctx) || !catches(e, ctx)) return `${receiver}.${method}`;
    return propagate(`${receiver}.try_${method}`, e, ctx);
  };
  const common: MoveArgs = {
    receiver, fallible,
    text: (x, what) => textArg(x, what, ctx),
    integer: (x, what) => integerArg(x, what, ctx),
    row: (x, keys) => cellsArg(x, ["crate::RustTsRowData::of", "crate::RustTsRowData::cells", keys ? "crate::RustTsRowData::keys" : undefined], ctx),
  };
  if (name === "addChart") return emitExcelChart(e, { fallible, isRange, options: x => jsonArg(x, CHART, "addChart", ctx) }, ctx);
  if (name === "addPivotTable") return emitExcelPivot(e, { fallible, isPlace, options: x => jsonArg(x, PIVOT, "addPivotTable", ctx),
    sheet: x => inferType(x, ctx).name === EXCEL_SHEET.name ? `&${wrap(x, ctx, UNARY)}` : undefined }, ctx);
  const table = emitExcelTable(e, kind, name, { ...common, options: x => jsonArg(x, TABLE, "addTable", ctx), isPlace }, ctx);
  if (table) return table;
  const isText = (x: Expr | undefined): boolean => !!x && isString(inferType(x, ctx));
  if (name.startsWith("get:")) {
    const read = name.slice(4);
    if (kind === "value" || READER.has(read)) ctx.features.add("excelRead");
    if (kind === "value" && call.ret === STRING && read !== "text") return fallible(`as_${read}()`);
    if (read === "names") ctx.features.add("excelParts");
    if (read === "type") return `${receiver}.value_type()`;
    return kind === "book" && BOOK_TEXTS.includes(read) ? `${receiver}.property("${read}")` : `${receiver}.${snake(read)}()`;
  }
  if (name.startsWith("set:")) return name === "set:name" && kind === "sheet" ? fallible(emitWrite(call, a!, ctx)) : `${receiver}.${emitWrite(call, a!, ctx)}`;
  if (name.startsWith("each:")) return `${receiver}.${snake(name.slice(5))}(${kind === "book" ? "" : a ? emitExpr(a, ctx) : "false"})`;
  if (name.startsWith("val:")) {
    const { method } = VALUE_CALLS[name.slice(4)]!;
    ctx.features.add("excelRead");
    if (name === "val:typeof") return `${receiver}.is_type(${textArg(a!, "the name of a type", ctx)})`;
    return fallible(`${method}(${a ? cellArg(a, ctx) : ""})`);
  }
  switch (name) {
    case "load": takes(1, 1, "await book.xlsx.load(file)"); ctx.features.add("excelRead");
      if (!isBytes(inferType(a!, ctx))) fail("load takes the bytes of the file", a!.pos, "a Buffer: req.file.buffer, or await readFile(path)");
      return fallible(`load(&${wrap(a!, ctx, UNARY)})`);
    case "readFile": takes(1, 1, 'await book.xlsx.readFile("sales.xlsx")'); ctx.features.add("excelRead");
      return fallible(`read_file(${textArg(a!, "the path of the file", ctx)})`);
    case "addWorksheet": {
      takes(0, 2, 'book.addWorksheet("Sales", { views: [{ state: "frozen", ySplit: 1 }] })');
      const named = !a || a.kind === "Identifier" && a.name === "None" ? "None" : `Some(${textArg(a, "the name of a worksheet", ctx)})`;
      return fallible(`add_worksheet(${named}, ${b ? `Some(${jsonValue(b, SHEET, "addWorksheet", ctx)})` : "None"})`);
    }
    case "getWorksheet": case "removeWorksheet": {
      takes(1, 1, `book.${name}("Sales")`);
      const method = name === "getWorksheet" ? "worksheet" : "remove_worksheet";
      return isText(a) ? `${receiver}.${method}(${textArg(a!, "the name of a worksheet", ctx)})` : `${receiver}.${method}_at(${integerArg(a!, "the id of a worksheet", ctx, "i64")})`;
    }
    case "writeBuffer": takes(0, 0, "await book.xlsx.writeBuffer()"); return `${receiver}.write_buffer()`;
    case "writeFile": {
      takes(1, 1, 'await book.xlsx.writeFile("sales.xlsx")');
      const code = `crate::rust_ts_fs_write(${textArg(a!, "the path of the file", ctx)}, ${receiver}.write_buffer())`;
      return catches(e, ctx) ? propagate(code, e, ctx) : code + ".unwrap_or_else(|error| error.uncaught())";
    }
    case "getRow": takes(1, 1, "sheet.getRow(1)"); return fallible(`row(${integerArg(a!, "the number of a row", ctx)})`);
    case "findRow": takes(1, 1, "sheet.findRow(1)"); return `${receiver}.find_row(${integerArg(a!, "the number of a row", ctx)})`;
    case "getRows": takes(2, 2, "sheet.getRows(1, 10)"); return fallible(`rows(${args.map(x => integerArg(x, "a number of rows", ctx)).join(", ")})`);
    case "getColumn": takes(1, 1, 'sheet.getColumn("A"), sheet.getColumn("price") or sheet.getColumn(1)');
      return fallible(isText(a) ? `column(${textArg(a!, "a column", ctx)})` : `column_at(${integerArg(a!, "the number of a column", ctx)})`);
    case "getCell":
      if (kind === "row") {
        takes(1, 1, 'row.getCell(1), row.getCell("A") or row.getCell("price")');
        return fallible(isText(a) ? `cell(${textArg(a!, "a cell", ctx)})` : `cell_at(${integerArg(a!, "the number of a column", ctx)})`);
      }
      takes(1, 2, 'sheet.getCell("A1") or sheet.getCell(row, column)');
      if (args.length === 2) return fallible(`cell_at_place(${args.map(x => integerArg(x, "the place of a cell", ctx)).join(", ")})`);
      if (text(a) !== undefined && !isPlace(text(a)!)) fail(`\`${text(a)}\` is not the address of a cell`, a!.pos, 'sheet.getCell("B3")');
      return fallible(`cell(${textArg(a!, "the address of a cell", ctx)})`);
    case "addRow":
      takes(1, 2, "sheet.addRow([line.name, line.price])");
      return `${receiver}.${cellsArg(a!, ["add_row", "add_cells", "add_keyed_row"], ctx)}${b ? rowStyle(b, { text: (x, what) => textArg(x, what, ctx) }, ctx) : ""}`;
    case "mergeCells":
      if (args.length === 4) return fallible(`merge_area(${args.map(x => integerArg(x, "the place of a cell", ctx)).join(", ")})`);
      return fallible(`merge_cells(${rangeArg(args, "mergeCells", 'sheet.mergeCells("A1:C1")', ctx)})`);
    case "unMergeCells": return fallible(`unmerge_cells(${rangeArg(args, "unMergeCells", 'sheet.unMergeCells("A1:C1")', ctx)})`);
    case "addConditionalFormatting": takes(1, 1, 'sheet.addConditionalFormatting({ ref: "A1:A9", rules: [...] })');
      return `${receiver}.add_conditional_formatting(${jsonArg(a!, FORMAT, "addConditionalFormatting", ctx)})`;
    case "commit": takes(0, 0, "row.commit()"); return `${receiver}.commit()`;
    case "addPageBreak": takes(0, 2, "row.addPageBreak()"); return `${receiver}.add_page_break(${a ? integerArg(a, "a column", ctx) : 0}, ${b ? integerArg(b, "a column", ctx) : 0})`;
  }
  return emitExcelMove(e, name, common, ctx) ?? emitExcelPart(e, kind, name, {
    ...common,
    options: (x, of) => of === "image" ? jsonArg(x, IMAGE_PLACE, "addImage", ctx) : jsonArg(x, SHEET_PROTECTION, "protect", ctx),
    isRange,
  }, ctx);
}

/** A `serde_json::Value` of its own. */
function jsonValue(e: Expr, shape: Shape, what: string, ctx: Ctx): string {
  const code = jsonArg(e, shape, what, ctx);
  return code.startsWith("serde_json::") || code.startsWith("{") ? code : `serde_json::json!(${code.replace(/^&/, "")})`;
}

/** `console.log(sheet)` prints the whole model in Node.js. */
export function refuseExcelPrint(t: Ty, pos: number): void {
  const kind = KINDS.get((t.name === "Option" ? t.args[0]! : t).name);
  if (kind) fail(`${NAMES[kind]} of exceljs cannot be printed`, pos, kind === "cell" ? "print its address: cell.address" : "print one of its properties: " + Object.keys(READS[kind])[0]);
}

/** rust_ts/excel.rs */
export const excelRuntime = (rust: string, features: Features): string | undefined => /\bRustTs(?:Workbook|Worksheet|Row|Column|Cell|CellValue)\b/.test(rust) ? excelText(/\bRustTsDate\b|\bas_date\(/.test(rust), features.has("excelRead"), features.has("excelParts"), features.has("excelProtect"), features.has("excelMoves"), features.has("excelTables"), features.has("excelCharts"), features.has("excelPivots")) : undefined;
